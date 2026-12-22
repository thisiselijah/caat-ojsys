//! CAAT OJ judge worker.
//!
//! Takes PENDING submissions from PostgreSQL (the `submissions` table is the
//! queue), compiles and runs them in go-judge, and writes the verdict back.
//! Woken by NOTIFY on the "submissions" channel, with a periodic poll as a
//! safety net. Several workers (or several processes) can run at once.
//!
//! Failure rules:
//!   - A claim is a lease, renewed while judging. Only the holder of the lease
//!     can write about the submission; an expired one is taken over.
//!   - Nothing is claimed while the sandbox is unhealthy, and an outage doesn't
//!     use up attempts. A submission that keeps failing on a healthy sandbox
//!     becomes SE after MAX_ATTEMPTS.
//!   - The database may go away at any time. A verdict reached meanwhile is kept
//!     (with its lease) until it can be written; it doesn't count as an attempt.
//!     Expired leases are left alone for a lease after any query failed, since a
//!     live worker may not have been able to renew. verification/lease.py proves
//!     that no live lease is taken over.
//!   - SIGTERM / Ctrl+C hands unfinished work back without counting an attempt.
//!   - A task that dies takes the process down, so the supervisor restarts it.
//!
//! Configuration (environment, or a `.env` file in this directory):
//!   DATABASE_URL         required, same database as the web app
//!   GO_JUDGE_URL         default http://localhost:5050 (系統設定 overrides it)
//!   WORKER_CONCURRENCY   submissions judged in parallel, default 2
//!   RUST_LOG             log filter, default "info"

mod cases;
mod db;
mod gojudge;
mod host;
mod judge;

use std::sync::Arc;
use std::time::Duration;

use anyhow::{Context, Result, bail};
use sqlx::PgPool;
use sqlx::postgres::{PgListener, PgPoolOptions};
use tokio::signal::unix::{Signal, SignalKind, signal};
use tokio::sync::{Notify, watch};
use tokio::task::JoinSet;
use tracing::{debug, error, info, warn};

use crate::gojudge::GoJudge;

/// How long a claim is valid without a heartbeat.
const LEASE: Duration = Duration::from_secs(60);
const HEARTBEAT_INTERVAL: Duration = Duration::from_secs(10);
/// How often expired leases are looked for.
const REAP_INTERVAL: Duration = Duration::from_secs(15);
/// Poll even without notifications: one may be missed, and retries become due silently.
const POLL_INTERVAL: Duration = Duration::from_secs(5);
/// Pause after the database or the sandbox was found unusable.
const RETRY_DELAY: Duration = Duration::from_secs(5);
const MAX_ATTEMPTS: i16 = 3;
/// Time for the judge loops to hand work back on shutdown (compose allows 30 s).
const SHUTDOWN_GRACE: Duration = Duration::from_secs(20);
/// Shown to the student; the cause is in the log.
const GAVE_UP: &str = "Judge 系統暫時無法完成這次 Judge（已重試多次），請聯絡助教";

struct Worker {
    pool: PgPool,
    gj: GoJudge,
    go_judge_url: String,
    wake: Notify,
    cases: cases::Cache,
    /// How many submissions are judged at once.
    slots: usize,
}

/// How judging one claimed submission ended, before anything is written back.
enum Ended {
    Judged(Option<db::Outcome>),
    Failed { error: anyhow::Error, base: String },
    Shutdown,
}

/// What to write back about a claimed submission.
enum Report {
    /// The verdict, or SE after the last attempt.
    Finish(db::Outcome),
    /// Back to the queue after `delay`. `refund`: the attempt doesn't count.
    Requeue { delay: Duration, refund: bool },
}

#[tokio::main]
async fn main() -> Result<()> {
    // First thing: as PID 1 in a container, an unhandled SIGTERM is ignored.
    let mut sigterm = signal(SignalKind::terminate())?;
    let mut sigint = signal(SignalKind::interrupt())?;

    let _ = dotenvy::dotenv();
    tracing_subscriber::fmt()
        .with_env_filter(
            tracing_subscriber::EnvFilter::try_from_default_env().unwrap_or_else(|_| "info".into()),
        )
        .init();

    let database_url = std::env::var("DATABASE_URL").context("DATABASE_URL is not set")?;
    let go_judge_url =
        std::env::var("GO_JUDGE_URL").unwrap_or_else(|_| "http://localhost:5050".into());
    let concurrency: usize = std::env::var("WORKER_CONCURRENCY")
        .ok()
        .and_then(|v| v.parse().ok())
        .unwrap_or(2)
        .max(1);

    // Lazy: connections open when needed, so the worker starts (and waits) while
    // the database is still down, instead of exiting and being restarted.
    let pool = PgPoolOptions::new()
        // Per slot: the work and its heartbeat (plus the probe after a failed
        // write). Plus LISTEN and the reaper.
        .max_connections(concurrency as u32 * 3 + 2)
        .connect_lazy(&database_url)
        .context("DATABASE_URL")?;

    let worker = Arc::new(Worker {
        pool,
        gj: GoJudge::new()?,
        go_judge_url,
        wake: Notify::new(),
        cases: cases::Cache::default(),
        slots: concurrency,
    });

    let mut background = JoinSet::new();
    background.spawn(listen(worker.clone()));
    background.spawn(reaper(worker.clone()));

    let (stop_tx, stop_rx) = watch::channel(false);
    let mut loops = JoinSet::new();
    for slot in 0..concurrency {
        loops.spawn(run_loop(worker.clone(), stop_rx.clone(), slot));
    }
    info!(concurrency, go_judge = %worker.go_judge_url, "judge worker started");
    if host::queued().is_none() {
        warn!("can't tell how busy this host is: a program short of CPU looks as if it waits");
    }

    tokio::select! {
        () = terminated(&mut sigterm, &mut sigint) => {}
        // These only end by panicking. Exit, so that the supervisor restarts us.
        r = loops.join_next() => bail!("a judge loop died: {r:?}"),
        r = background.join_next() => bail!("a background task died: {r:?}"),
    }

    info!("shutting down");
    stop_tx.send_replace(true);
    let drained = tokio::time::timeout(SHUTDOWN_GRACE, async {
        while loops.join_next().await.is_some() {}
    })
    .await;
    if drained.is_err() {
        warn!("shutdown timed out; unfinished work returns when its lease expires");
    }
    info!("stopped");
    Ok(())
}

async fn terminated(sigterm: &mut Signal, sigint: &mut Signal) {
    tokio::select! {
        _ = sigterm.recv() => {}
        _ = sigint.recv() => {}
    }
}

async fn stopped(stop: &mut watch::Receiver<bool>) {
    // An error means the sender is gone, which is also "stop".
    let _ = stop.wait_for(|&stop| stop).await;
}

/// LISTEN submissions → wake idle judge loops.
async fn listen(worker: Arc<Worker>) {
    let mut lost = false;
    loop {
        let result: Result<()> = async {
            let mut listener = PgListener::connect_with(&worker.pool).await?;
            listener.listen("submissions").await?;
            if std::mem::take(&mut lost) {
                info!("LISTEN connection is back");
                // Submissions may have come in meanwhile.
                worker.wake.notify_waiters();
            }
            loop {
                listener.recv().await?;
                worker.wake.notify_waiters();
            }
        }
        .await;
        if let Err(e) = result {
            if lost {
                debug!("LISTEN still unavailable: {e:#}");
            } else {
                warn!("LISTEN connection lost: {e:#}; reconnecting");
                lost = true;
            }
            tokio::time::sleep(RETRY_DELAY).await;
        }
    }
}

/// Expired leases → back to the queue, or SE. Not within a lease of any failed
/// query: the database may have kept a live worker (this one) from renewing, and
/// its heartbeat gets through within a lease of the database answering again.
async fn reaper(worker: Arc<Worker>) {
    loop {
        if db::failed_within(LEASE) {
            debug!("lease sweep postponed: a query failed less than a lease ago");
        } else {
            match db::reap_expired(&worker.pool, MAX_ATTEMPTS, GAVE_UP).await {
                Ok((0, 0)) => {}
                Ok((retried, given_up)) => warn!(retried, given_up, "handled expired leases"),
                Err(e) => warn!("lease sweep failed: {e:#}"),
            }
        }
        tokio::time::sleep(REAP_INTERVAL).await;
    }
}

async fn run_loop(worker: Arc<Worker>, mut stop: watch::Receiver<bool>, slot: usize) {
    // Said once when it starts and once when it ends, not every RETRY_DELAY.
    let mut failing = false;
    while !*stop.borrow() {
        // Created before looking at the queue, so a NOTIFY in between isn't lost.
        let notified = worker.wake.notified();
        let ready = tokio::select! {
            ready = sandbox_ready(&worker) => ready,
            () = stopped(&mut stop) => break,
        };
        // The claim itself is never cancelled: that would strand a claimed job.
        let claimed = match ready {
            Ok(true) => db::claim(&worker.pool, LEASE, worker.slots).await,
            Ok(false) => Ok(None),
            Err(e) => Err(e),
        };
        if failing && claimed.is_ok() {
            info!(slot, "taking submissions again");
            failing = false;
        }
        match claimed {
            Ok(Some(job)) => handle(&worker, &job, &mut stop).await,
            Ok(None) => {
                tokio::select! {
                    _ = tokio::time::timeout(POLL_INTERVAL, notified) => {}
                    () = stopped(&mut stop) => {}
                }
            }
            Err(e) => {
                if failing {
                    debug!(slot, "still not taking submissions: {e:#}");
                } else {
                    error!(slot, "not taking submissions: {e:#}");
                    failing = true;
                }
                tokio::select! {
                    () = tokio::time::sleep(RETRY_DELAY) => {}
                    () = stopped(&mut stop) => {}
                }
            }
        }
    }
}

/// Ok(true) = there is work and the sandbox can do it; Ok(false) = no work.
async fn sandbox_ready(worker: &Worker) -> Result<bool> {
    if !db::has_ready(&worker.pool).await? {
        return Ok(false);
    }
    let base = db::go_judge_url(&worker.pool, &worker.go_judge_url).await?;
    worker
        .gj
        .check_health(&base)
        .await
        .with_context(|| format!("go-judge at {base} is not healthy"))?;
    Ok(true)
}

/// Judges one claimed submission and writes back how it ended. The heartbeat
/// keeps the lease until that is written, through a database outage too.
async fn handle(worker: &Worker, job: &db::Job, stop: &mut watch::Receiver<bool>) {
    tokio::select! {
        biased;
        () = keep_lease(worker, job) => warn!(submission = job.id, "lease lost, abandoned"),
        () = judge_and_report(worker, job, stop) => {}
    }
}

async fn judge_and_report(worker: &Worker, job: &db::Job, stop: &mut watch::Receiver<bool>) {
    let started = std::time::Instant::now();
    let ended = tokio::select! {
        biased;
        () = stopped(stop) => Ended::Shutdown,
        ended = process(worker, job) => ended,
    };

    let report = match ended {
        Ended::Shutdown => {
            info!(submission = job.id, "handing back for shutdown");
            Report::Requeue {
                delay: Duration::ZERO,
                refund: true,
            }
        }
        Ended::Judged(None) => return, // problem deleted meanwhile (the submission went with it)
        Ended::Judged(Some(outcome)) => {
            info!(
                submission = job.id,
                verdict = outcome.verdict,
                score = outcome.score,
                elapsed_ms = started.elapsed().as_millis() as u64,
                "judged"
            );
            Report::Finish(outcome)
        }
        Ended::Failed { error, base } => {
            // Blame the submission only if what failed works without it. The
            // exception: go-judge died during the run, which the submission may
            // have caused and would cause again after every restart.
            let outage = if base.is_empty() {
                // The database failed before the sandbox was reached.
                !db::reachable(&worker.pool).await
            } else {
                !gojudge::dropped_mid_request(&error)
                    && worker.gj.check_health(&base).await.is_err()
            };
            warn!(
                submission = job.id,
                attempt = job.attempts,
                outage,
                "judging failed: {error:#}"
            );
            if outage {
                Report::Requeue {
                    delay: RETRY_DELAY,
                    refund: true,
                }
            } else {
                charge(job)
            }
        }
    };
    write_back(worker, job, stop, report).await;
}

/// Writes `report`. While the database is unreachable it waits and tries again,
/// keeping the verdict: an outage neither loses it nor counts against the
/// submission. A write that fails while the database answers is the
/// submission's problem (a result too big to store, say) and counts, once.
async fn write_back(
    worker: &Worker,
    job: &db::Job,
    stop: &mut watch::Receiver<bool>,
    mut report: Report,
) {
    let mut charged = false;
    let mut waited = false;
    loop {
        let written = match &report {
            Report::Finish(outcome) => db::finish(&worker.pool, job, outcome).await,
            Report::Requeue { delay, refund } => {
                db::requeue(&worker.pool, job, *delay, *refund).await
            }
        };
        let error = match written {
            Ok(true) => {
                if waited {
                    info!(submission = job.id, "written back, the database is back");
                }
                return;
            }
            Ok(false) => return warn!(submission = job.id, "lease lost, nothing written"),
            Err(e) => e,
        };
        if !db::reachable(&worker.pool).await {
            if *stop.borrow() {
                return error!(
                    submission = job.id,
                    "database unreachable at shutdown, left to the lease timeout: {error:#}"
                );
            }
            if !waited {
                warn!(
                    submission = job.id,
                    "database unreachable, holding the result until it is back: {error:#}"
                );
                waited = true;
            }
            tokio::select! {
                () = tokio::time::sleep(RETRY_DELAY) => {}
                () = stopped(stop) => {}
            }
            continue;
        }
        if charged || !matches!(report, Report::Finish(_)) {
            return error!(
                submission = job.id,
                "cannot update, left to the lease timeout: {error:#}"
            );
        }
        error!(submission = job.id, "saving the result failed: {error:#}");
        report = charge(job);
        charged = true;
    }
}

async fn process(worker: &Worker, job: &db::Job) -> Ended {
    let mut base = String::new(); // stays empty if the database failed first
    let result: Result<Option<db::Outcome>> = async {
        let Some(problem) = db::problem(&worker.pool, job.problem_id, &job.language).await? else {
            return Ok(None);
        };
        // Checks also run cases without an answer: not the same list, and rare.
        let revision = problem.judge_revision;
        let kept = (!job.is_check).then(|| worker.cases.get(job.problem_id, revision));
        let cases = match kept.flatten() {
            Some(cases) => cases,
            None => {
                let read = db::testcases(&worker.pool, job.problem_id, job.is_check).await?;
                let read = Arc::new(read);
                if !job.is_check {
                    worker.cases.put(job.problem_id, revision, &read);
                }
                read
            }
        };
        base = db::go_judge_url(&worker.pool, &worker.go_judge_url).await?;
        Ok(Some(
            judge::judge(&worker.gj, &base, job, &problem, &cases).await?,
        ))
    }
    .await;
    match result {
        Ok(outcome) => Ended::Judged(outcome),
        Err(error) => Ended::Failed { error, base },
    }
}

/// Heartbeat. Returns only when the lease is lost.
async fn keep_lease(worker: &Worker, job: &db::Job) {
    loop {
        tokio::time::sleep(HEARTBEAT_INTERVAL).await;
        match db::renew(&worker.pool, job, LEASE).await {
            Ok(true) => {}
            Ok(false) => return,
            // Keep going: the lease has slack, the reaper waits while queries fail,
            // and writes are fenced by the token anyway.
            Err(e) => warn!(submission = job.id, "heartbeat failed: {e:#}"),
        }
    }
}

/// The submission's own failure: the attempt counts, and the last one ends in SE.
fn charge(job: &db::Job) -> Report {
    if job.attempts >= MAX_ATTEMPTS {
        error!(
            submission = job.id,
            "giving up after {} attempts", job.attempts
        );
        Report::Finish(judge::system_error(GAVE_UP.into()))
    } else {
        Report::Requeue {
            delay: backoff(job.attempts),
            refund: false,
        }
    }
}

/// 5 s after the first failure, 20 s after the second.
fn backoff(attempts: i16) -> Duration {
    RETRY_DELAY * 4u32.pow(attempts.clamp(1, 4) as u32 - 1)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn backoff_grows() {
        assert_eq!(backoff(1), Duration::from_secs(5));
        assert_eq!(backoff(2), Duration::from_secs(20));
    }
}
