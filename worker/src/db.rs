//! Database access. The web app (web/, Drizzle migrations) owns the schema;
//! this module only reads problems / test cases and writes judge results.

use std::sync::Mutex;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use anyhow::{Context, Result};
use sqlx::PgPool;

/// No query may hang a judge slot (a half-dead connection would, otherwise).
const QUERY_TIMEOUT: Duration = Duration::from_secs(8);
/// Test data of one problem can be a few hundred MB.
const LOAD_TIMEOUT: Duration = Duration::from_secs(60);
/// A check can store tens of MB of output. Must stay below the lease.
const CHECK_SAVE_TIMEOUT: Duration = Duration::from_secs(30);

// The order of the queue: see claim().
const USAGE_WINDOW: Duration = Duration::from_secs(30 * 60);
const USAGE_WEIGHT: f64 = 5.0;
const AHEAD_PENALTY: Duration = Duration::from_secs(60);
const MAX_PENALTY: Duration = Duration::from_secs(600);
/// Seconds of judging in USAGE_WINDOW that make a student a heavy user.
const HEAVY_USE: f64 = 120.0;

/// One claim at a time in this process: two at the same moment wouldn't see each other's,
/// and both could take one of the same student. (Workers in other processes may still:
/// that student then has one more slot for a while.)
static CLAIMING: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());

#[derive(sqlx::FromRow, Debug)]
pub struct Job {
    pub id: i32,
    pub problem_id: i32,
    pub language: String,
    pub code: String,
    /// A run of the reference answer from the problem workbench (staff only).
    pub is_check: bool,
    /// Including this one.
    pub attempts: i16,
    /// Identifies this claim: every write about the job must present it.
    pub lease_token: String,
}

#[derive(sqlx::FromRow)]
pub struct Problem {
    /// Raised by a trigger with every change to what is judged, the test cases too.
    pub judge_revision: i32,
    pub time_limit_ms: i32,
    pub memory_limit_kb: i32,
    /// "program" | "function"
    pub mode: String,
    /// Function problems, in the job's language (problem_languages): None = the
    /// problem has no such language.
    pub starter_code: Option<String>,
    pub driver_code: Option<String>,
    /// The reference passed every case at the current revision: for a function
    /// problem, the reference in the job's language, whose driver is the one used.
    pub verified: bool,
}

#[derive(sqlx::FromRow)]
pub struct Testcase {
    pub id: i32,
    pub input: String,
    /// None (only loaded for checks): no answer yet.
    pub output: Option<String>,
}

/// Outcome of one test case.
pub struct CaseResult {
    pub testcase_id: i32,
    /// None: ran fine, but there was no answer to compare with.
    pub verdict: Option<&'static str>,
    pub time_ms: i32,
    pub memory_kb: i32,
    /// Checks only.
    pub actual_output: Option<String>,
    pub stderr: Option<String>,
}

/// Final outcome of a submission.
pub struct Outcome {
    pub verdict: &'static str,
    pub score: Option<i16>,
    pub time_ms: Option<i32>,
    pub memory_kb: Option<i32>,
    pub message: Option<String>,
    pub cases: Vec<CaseResult>,
}

/// When a query last failed or timed out, in this process (see `failed_within`).
static LAST_FAILURE: Mutex<Option<Instant>> = Mutex::new(None);

/// Did any query fail within `window`? The reaper asks: while the database was
/// failing, a live worker may have been unable to renew its lease.
pub fn failed_within(window: Duration) -> bool {
    let last = *LAST_FAILURE.lock().unwrap_or_else(|e| e.into_inner());
    last.is_some_and(|t| t.elapsed() < window)
}

/// Every query goes through here: bounded in time, and a failure is remembered.
async fn bounded<T>(
    limit: Duration,
    what: &'static str,
    query: impl Future<Output = sqlx::Result<T>>,
) -> Result<T> {
    let result = tokio::time::timeout(limit, query)
        .await
        .with_context(|| format!("{what}: timed out"))
        .and_then(|r| r.context(what));
    if result.is_err() {
        *LAST_FAILURE.lock().unwrap_or_else(|e| e.into_inner()) = Some(Instant::now());
    }
    result
}

/// A query to the database itself rather than to any data: tells an outage from
/// a write that fails on its own.
pub async fn reachable(pool: &PgPool) -> bool {
    let query = sqlx::query_scalar::<_, i32>("SELECT 1").fetch_one(pool);
    bounded(QUERY_TIMEOUT, "reaching the database", query)
        .await
        .is_ok()
}

/// The latest time the database may still act on a statement sent now, as epoch
/// seconds, for statements guarded by `now() <= to_timestamp(…)`. The client stops
/// waiting after `limit`; a statement that reaches the server later (the database
/// was paused, say) must then do nothing: the worker has given up on it.
fn deadline(limit: Duration) -> f64 {
    (SystemTime::now() + limit)
        .duration_since(UNIX_EPOCH)
        .map_or(0.0, |d| d.as_secs_f64())
}

/// Is there anything to claim? Asked before the sandbox health check, so an
/// idle worker doesn't run one every poll.
pub async fn has_ready(pool: &PgPool) -> Result<bool> {
    let query = sqlx::query_scalar::<_, bool>(
        "SELECT EXISTS (
           SELECT 1 FROM submissions
           WHERE verdict = 'PENDING' AND (next_attempt_at IS NULL OR next_attempt_at <= now())
         )",
    )
    .fetch_one(pool);
    bounded(QUERY_TIMEOUT, "looking at the queue", query).await
}

/// Takes the next submission that is due, with a lease on it. The one that has waited
/// longest goes first, but it counts as sent later than it was, by a penalty:
/// USAGE_WEIGHT × the seconds of judging its student had in the last USAGE_WINDOW, plus
/// AHEAD_PENALTY for each of their own that is before it, waiting or being judged: so that one's pile, or slow
/// submissions, don't hold up everyone else. Never more than MAX_PENALTY: whatever was sent more than that after it goes behind it, so nothing
/// waits forever (verification/SubmitQueue.tla). SE isn't held against the student.
/// Judged before (put back by hand, to be judged again): after everything new.
///
/// The order alone can't keep anyone from filling the `slots` while nobody waits, and what
/// is being judged isn't interrupted. So a student gets a second slot, or more, only if one
/// is still free after it; and heavy users (HEAVY_USE) have one each, and all of them
/// together leave one. The staff's checks are not limited.
///
/// SKIP LOCKED lets several workers poll the same table without handing one out twice.
/// A claim of another worker running at the same moment isn't seen as JUDGING yet, but the row it locked
/// still counts as ahead. The attempt is counted here, so that a job which kills the
/// worker counts too.
pub async fn claim(pool: &PgPool, lease: Duration, slots: usize) -> Result<Option<Job>> {
    let _one_at_a_time = CLAIMING.lock().await;
    let query = sqlx::query_as::<_, Job>(
        "WITH used AS (
           SELECT user_id, sum(extract(epoch FROM
                    CASE WHEN verdict = 'JUDGING' THEN now() ELSE judged_at END - judge_started_at)) AS seconds
           FROM submissions
           WHERE (verdict = 'JUDGING' AND lease_expires_at > now())
              OR (judged_at > now() - make_interval(secs => $3) AND verdict NOT IN ('PENDING', 'JUDGING', 'SE'))
           GROUP BY user_id
         ), running AS (
           SELECT r.user_id, r.check_revision IS NOT NULL AS is_check, COALESCE(used.seconds, 0) >= $7 AS heavy
           FROM submissions r LEFT JOIN used ON used.user_id = r.user_id
           WHERE r.verdict = 'JUDGING' AND r.lease_expires_at > now()
         )
         UPDATE submissions
         SET verdict = 'JUDGING', judge_started_at = now(), attempts = attempts + 1,
             next_attempt_at = NULL, lease_token = gen_random_uuid(),
             lease_expires_at = now() + make_interval(secs => $1)
         WHERE id = (
           SELECT s.id FROM submissions s
           LEFT JOIN used ON used.user_id = s.user_id
           WHERE s.verdict = 'PENDING' AND (s.next_attempt_at IS NULL OR s.next_attempt_at <= now())
             AND CASE
               WHEN s.check_revision IS NOT NULL THEN true
               WHEN COALESCE(used.seconds, 0) < $7 THEN
                 NOT EXISTS (SELECT 1 FROM running WHERE user_id = s.user_id AND NOT is_check)
                 OR (SELECT count(*) FROM running) + 2 <= $8
               ELSE
                 NOT EXISTS (SELECT 1 FROM running WHERE user_id = s.user_id AND NOT is_check)
                 AND (SELECT count(*) FROM running WHERE heavy AND NOT is_check) < GREATEST(1, $8 - 1)
             END
           ORDER BY
             s.judged_at IS NOT NULL,
             s.created_at + make_interval(secs => LEAST($4,
               $5 * COALESCE(used.seconds, 0)::float8
               + $6 * (
                 SELECT count(*) FROM submissions e
                 WHERE e.user_id = s.user_id
                   AND ((e.verdict = 'JUDGING' AND e.lease_expires_at > now())
                     OR (e.verdict = 'PENDING' AND e.id < s.id AND e.judged_at IS NULL
                         AND (e.next_attempt_at IS NULL OR e.next_attempt_at <= now())))
               ))),
             s.id
           FOR UPDATE OF s SKIP LOCKED LIMIT 1
         ) AND now() <= to_timestamp($2)
         RETURNING id, problem_id, language::text AS language, code, attempts,
                   check_revision IS NOT NULL AS is_check,
                   lease_token::text AS lease_token",
    )
    .bind(lease.as_secs_f64())
    .bind(deadline(QUERY_TIMEOUT))
    .bind(USAGE_WINDOW.as_secs_f64())
    .bind(MAX_PENALTY.as_secs_f64())
    .bind(USAGE_WEIGHT)
    .bind(AHEAD_PENALTY.as_secs_f64())
    .bind(HEAVY_USE)
    .bind(slots as i64)
    .fetch_optional(pool);
    bounded(QUERY_TIMEOUT, "claiming a submission", query).await
}

/// Extends the lease. False = it is no longer ours (expired and taken over,
/// re-queued by someone, or the submission was deleted).
pub async fn renew(pool: &PgPool, job: &Job, lease: Duration) -> Result<bool> {
    let query = sqlx::query(
        "UPDATE submissions SET lease_expires_at = now() + make_interval(secs => $3)
         WHERE id = $1 AND lease_token = $2::uuid AND verdict = 'JUDGING'",
    )
    .bind(job.id)
    .bind(&job.lease_token)
    .bind(lease.as_secs_f64())
    .execute(pool);
    let done = bounded(QUERY_TIMEOUT, "renewing the lease", query).await?;
    Ok(done.rows_affected() > 0)
}

pub async fn problem(pool: &PgPool, problem_id: i32, language: &str) -> Result<Option<Problem>> {
    let query = sqlx::query_as::<_, Problem>(
        "SELECT judge_revision, time_limit_ms, memory_limit_kb, mode::text AS mode, pl.starter_code, pl.driver_code,
                EXISTS (
                  SELECT 1 FROM submissions s
                  WHERE s.problem_id = p.id AND s.check_revision = p.judge_revision
                    AND s.verdict = 'AC' AND s.score = 100
                    AND (p.mode = 'program' OR s.language::text = $2)
                ) AS verified
         FROM problems p
         LEFT JOIN problem_languages pl ON pl.problem_id = p.id AND pl.language::text = $2
         WHERE p.id = $1",
    )
    .bind(problem_id)
    .bind(language)
    .fetch_optional(pool);
    bounded(QUERY_TIMEOUT, "loading the problem", query).await
}

/// Cases without an answer are only for checks; students are never judged on them.
pub async fn testcases(pool: &PgPool, problem_id: i32, is_check: bool) -> Result<Vec<Testcase>> {
    let query = sqlx::query_as::<_, Testcase>(
        "SELECT id, input, output FROM testcases
         WHERE problem_id = $1 AND ($2 OR output IS NOT NULL)
         ORDER BY position, id",
    )
    .bind(problem_id)
    .bind(is_check)
    .fetch_all(pool);
    bounded(LOAD_TIMEOUT, "loading the test cases", query).await
}

/// go-judge base URL: the 系統設定 override if present, else the environment default.
pub async fn go_judge_url(pool: &PgPool, fallback: &str) -> Result<String> {
    let query = sqlx::query_scalar::<_, String>(
        "SELECT value FROM system_settings WHERE key = 'go_judge_url'",
    )
    .fetch_optional(pool);
    Ok(bounded(QUERY_TIMEOUT, "reading the go-judge URL", query)
        .await?
        .filter(|v| !v.trim().is_empty())
        .unwrap_or_else(|| fallback.to_string()))
}

/// Stores the final outcome. False = the lease is no longer ours and nothing
/// was written: whoever holds the submission now will report on it.
pub async fn finish(pool: &PgPool, job: &Job, outcome: &Outcome) -> Result<bool> {
    let query = async {
        let mut tx = pool.begin().await?;
        let updated = sqlx::query(
            "UPDATE submissions
             SET verdict = $3::verdict, score = $4, time_ms = $5, memory_kb = $6, message = $7,
                 judged_at = now(), attempts = 0, next_attempt_at = NULL,
                 lease_token = NULL, lease_expires_at = NULL
             WHERE id = $1 AND lease_token = $2::uuid AND verdict = 'JUDGING'",
        )
        .bind(job.id)
        .bind(&job.lease_token)
        .bind(outcome.verdict)
        .bind(outcome.score)
        .bind(outcome.time_ms)
        .bind(outcome.memory_kb)
        .bind(&outcome.message)
        .execute(&mut *tx)
        .await?;
        if updated.rows_affected() == 0 {
            tx.rollback().await?;
            return Ok(false);
        }
        sqlx::query("DELETE FROM submission_results WHERE submission_id = $1")
            .bind(job.id)
            .execute(&mut *tx)
            .await?;
        for (i, c) in outcome.cases.iter().enumerate() {
            sqlx::query(
                "INSERT INTO submission_results
                   (submission_id, position, testcase_id, verdict, time_ms, memory_kb, actual_output, stderr)
                 VALUES ($1, $2, $3, $4::verdict, $5, $6, $7, $8)",
            )
            .bind(job.id)
            .bind(i as i32 + 1)
            .bind(c.testcase_id)
            .bind(c.verdict)
            .bind(c.time_ms)
            .bind(c.memory_kb)
            .bind(&c.actual_output)
            .bind(&c.stderr)
            .execute(&mut *tx)
            .await?;
        }
        tx.commit().await?;
        Ok(true)
    };
    let limit = if job.is_check {
        CHECK_SAVE_TIMEOUT
    } else {
        QUERY_TIMEOUT
    };
    bounded(limit, "saving the result", query).await
}

/// Gives the submission back to the queue after `delay`. `refund`: the attempt
/// doesn't count (shutdown, sandbox outage).
pub async fn requeue(pool: &PgPool, job: &Job, delay: Duration, refund: bool) -> Result<bool> {
    let query = sqlx::query(
        "UPDATE submissions
         SET verdict = 'PENDING',
             attempts = GREATEST(attempts - CASE WHEN $4 THEN 1 ELSE 0 END, 0),
             next_attempt_at = now() + make_interval(secs => $3),
             lease_token = NULL, lease_expires_at = NULL
         WHERE id = $1 AND lease_token = $2::uuid AND verdict = 'JUDGING'",
    )
    .bind(job.id)
    .bind(&job.lease_token)
    .bind(delay.as_secs_f64())
    .bind(refund)
    .execute(pool);
    let done = bounded(QUERY_TIMEOUT, "re-queueing", query).await?;
    Ok(done.rows_affected() > 0)
}

/// Deals with expired leases (the worker died): back to the queue, or SE when
/// that was the last attempt. Returns (re-queued, given up). Only call it when no
/// query has failed for a lease (see main.rs, reaper()); a sweep that reaches the
/// database later than the client waits does nothing.
pub async fn reap_expired(pool: &PgPool, max_attempts: i16, message: &str) -> Result<(u64, u64)> {
    let give_up = sqlx::query_scalar::<_, i64>(
        "WITH dead AS (
           UPDATE submissions
           SET verdict = 'SE', score = NULL, time_ms = NULL, memory_kb = NULL, message = $2,
               judged_at = now(), attempts = 0, next_attempt_at = NULL,
               lease_token = NULL, lease_expires_at = NULL
           WHERE verdict = 'JUDGING' AND attempts >= $1
             AND (lease_expires_at IS NULL OR lease_expires_at < now())
             AND now() <= to_timestamp($3)
           RETURNING id
         ), cleared AS (
           DELETE FROM submission_results WHERE submission_id IN (SELECT id FROM dead)
         )
         SELECT count(*) FROM dead",
    )
    .bind(max_attempts)
    .bind(message)
    .bind(deadline(QUERY_TIMEOUT))
    .fetch_one(pool);
    let given_up = bounded(QUERY_TIMEOUT, "giving up on expired leases", give_up).await?;

    let retry = sqlx::query(
        "UPDATE submissions
         SET verdict = 'PENDING', next_attempt_at = NULL,
             lease_token = NULL, lease_expires_at = NULL
         WHERE verdict = 'JUDGING' AND attempts < $1
           AND (lease_expires_at IS NULL OR lease_expires_at < now())
           AND now() <= to_timestamp($2)",
    )
    .bind(max_attempts)
    .bind(deadline(QUERY_TIMEOUT))
    .execute(pool);
    let retried = bounded(QUERY_TIMEOUT, "re-queueing expired leases", retry).await?;
    Ok((retried.rows_affected(), given_up as u64))
}
