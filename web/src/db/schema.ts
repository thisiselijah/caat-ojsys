import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  foreignKey,
  index,
  integer,
  pgEnum,
  pgTable,
  primaryKey,
  smallint,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

// Teachers are global. Being a TA is not an identity: it is a role in a course.
export const identityEnum = pgEnum("identity", ["student", "teacher"]);

// A user's role inside one course. 'ta' lets them manage that course (src/lib/auth.ts).
export const courseRoleEnum = pgEnum("course_role", ["student", "ta", "teacher"]);

// "user" is a reserved word in PostgreSQL, so the table is named "users".
export const users = pgTable(
  "users",
  {
    id: integer("id").primaryKey().generatedAlwaysAsIdentity(),
    account: text("account").notNull().unique(),
    // scrypt hash from src/lib/password.ts, never the plain-text password.
    password: text("password").notNull(),
    identity: identityEnum("identity").notNull().default("student"),
    // The owner of <account>@<school domain> set this password. Only then may
    // that mailbox reset it; accounts a teacher made start without.
    emailVerified: boolean("email_verified").notNull().default(false),
    // Bumped by a password change: sessions issued before it stop working.
    sessionVersion: integer("session_version").notNull().default(0),
    // The session of the latest login (its `sid`). During an exam only that one
    // counts, so the account can't be used on two computers (src/lib/exam.ts).
    activeSession: text("active_session"),
    // When that login was. NULL: not since this is kept (or never), see dashboard/accounts.
    lastLoginAt: timestamp("last_login_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  // "e24101234" and "E24101234" are one account.
  (t) => [uniqueIndex("users_account_lower_idx").on(sql`lower(${t.account})`)],
);

/**
 * Sessions ended by logging out (their `sid`, src/lib/session.ts). The cookie is
 * a signed token that stays valid until it expires, so getCurrentUser also checks
 * here: a copy of the cookie is worthless once its owner logs out. Rows go once
 * the token would have expired anyway.
 */
export const revokedSessions = pgTable("revoked_sessions", {
  sid: text("sid").primaryKey(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
});

/** One-time links to set a new password. Only the token's SHA-256 is stored. */
export const passwordResets = pgTable(
  "password_resets",
  {
    tokenHash: text("token_hash").primaryKey(),
    userId: integer("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    // true = requested by the student and mailed; false = made by a teacher.
    emailed: boolean("emailed").notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("password_resets_user_idx").on(t.userId)],
);

/** Password attempts per key in the current window; see src/lib/throttle.ts. */
export const loginThrottles = pgTable(
  "login_throttles",
  {
    key: text("key").primaryKey(),
    attempts: integer("attempts").notNull(),
    startedAt: timestamp("started_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("login_throttles_started_idx").on(t.startedAt)],
);

export const courses = pgTable(
  "courses",
  {
    id: integer("id").primaryKey().generatedAlwaysAsIdentity(),
    nameZh: text("name_zh").notNull(),
    nameEn: text("name_en").notNull(),
    year: integer("year").notNull(),
    semester: smallint("semester").notNull(), // 1 = 上學期, 2 = 下學期
    // Secret part of the course invite link (/join/<token>); NULL = link disabled.
    joinToken: text("join_token").unique(),
  },
  (t) => [check("courses_semester_check", sql`${t.semester} IN (1, 2)`)],
);

export const courseMembers = pgTable(
  "course_members",
  {
    userId: integer("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    courseId: integer("course_id")
      .notNull()
      .references(() => courses.id, { onDelete: "cascade" }),
    role: courseRoleEnum("role").notNull().default("student"),
    joinAt: timestamp("join_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    // One row per user per course; also serves lookups by course_id.
    primaryKey({ columns: [t.courseId, t.userId] }),
    // For "which courses is this user in".
    index("course_members_user_idx").on(t.userId),
  ],
);

/**
 * Course roster of people allowed to join (the "invite list"). Staff add
 * student IDs here; only listed IDs can request a verification email through
 * the course invite link. Verifying adds them to course_members with `role`
 * and deletes the row.
 */
export const courseInvitations = pgTable(
  "course_invitations",
  {
    courseId: integer("course_id")
      .notNull()
      .references(() => courses.id, { onDelete: "cascade" }),
    // Student ID (upper-case); the email goes to <account>@<student email domain>.
    // No FK: the account may not exist yet.
    account: text("account").notNull(),
    role: courseRoleEnum("role").notNull().default("student"),
    // Set when the student requests a verification email (NULL = not requested yet).
    // SHA-256 of the emailed token; the raw token is never stored.
    tokenHash: text("token_hash").unique(),
    expiresAt: timestamp("expires_at", { withTimezone: true }),
    emailSentAt: timestamp("email_sent_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.courseId, t.account] })],
);

/**
 * System settings edited from /dashboard/settings. A row overrides the
 * matching environment variable; no row = use the environment variable.
 * Keys are listed in src/lib/settings.ts.
 */
export const systemSettings = pgTable("system_settings", {
  key: text("key").primaryKey(),
  value: text("value").notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  updatedBy: integer("updated_by").references(() => users.id, { onDelete: "set null" }),
});

// Languages for reference answers and (later) submissions. Keep in sync with src/lib/languages.ts.
export const languageEnum = pgEnum("language", ["c", "cpp", "python", "java"]);

/**
 * Problem bank. A problem has no course_id: the same problem can be used in
 * several courses / semesters through a separate link table, so editing a
 * problem changes it everywhere it is used.
 */
// program: students submit a whole program. function: they submit only the
// function(s); a hidden driver (problem_languages) calls them.
export const problemModeEnum = pgEnum("problem_mode", ["program", "function"]);

// Site-wide notices from the teachers: on the home menu and the 總覽 page while
// starts_at <= now() < ends_at (no ends_at: until deleted), pinned ones first.
export const announcements = pgTable(
  "announcements",
  {
    id: integer("id").primaryKey().generatedAlwaysAsIdentity(),
    title: text("title").notNull(),
    // Markdown, as problem statements.
    body: text("body").notNull().default(""),
    pinned: boolean("pinned").notNull().default(false),
    startsAt: timestamp("starts_at", { withTimezone: true }).notNull().defaultNow(),
    endsAt: timestamp("ends_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    createdBy: integer("created_by").references(() => users.id, { onDelete: "set null" }),
  },
  (t) => [
    check("announcements_period_check", sql`${t.endsAt} IS NULL OR ${t.endsAt} > ${t.startsAt}`),
    index("announcements_starts_at_idx").on(t.startsAt),
  ],
);

export const problems = pgTable(
  "problems",
  {
    id: integer("id").primaryKey().generatedAlwaysAsIdentity(),
    title: text("title").notNull(),
    // Markdown: statement, input/output format, samples.
    description: text("description").notNull().default(""),
    timeLimitMs: integer("time_limit_ms").notNull().default(1000),
    memoryLimitKb: integer("memory_limit_kb").notNull().default(262144), // 256 MB
    mode: problemModeEnum("mode").notNull().default("program"),
    // Bumped by triggers (drizzle/0000_baseline.sql) whenever something that affects judging
    // changes, test cases included. A check is valid only for the revision it ran on.
    judgeRevision: integer("judge_revision").notNull().default(1),
    // Whole programs: the staff-only reference answer (never sent to students). Both
    // NULL = none yet. Function problems keep theirs per language in problem_languages.
    referenceLanguage: languageEnum("reference_language"),
    referenceCode: text("reference_code"),
    // Author; kept as NULL if the account is deleted so the problem survives.
    createdBy: integer("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (t) => [
    check("problems_time_limit_check", sql`${t.timeLimitMs} > 0`),
    check("problems_memory_limit_check", sql`${t.memoryLimitKb} > 0`),
  ],
);

/**
 * The languages a function problem can be solved in, each with its own code:
 * what students start from, the hidden driver (a main that includes the solution:
 * solution.c, solution.cpp, or `from solution import` in Python) and the staff's
 * reference. Every language must pass a check of its own.
 */
export const problemLanguages = pgTable(
  "problem_languages",
  {
    problemId: integer("problem_id")
      .notNull()
      .references(() => problems.id, { onDelete: "cascade" }),
    language: languageEnum("language").notNull(),
    starterCode: text("starter_code").notNull(),
    driverCode: text("driver_code").notNull(),
    // NULL = none yet.
    referenceCode: text("reference_code"),
  },
  (t) => [
    primaryKey({ columns: [t.problemId, t.language] }),
    check("problem_languages_language_check", sql`${t.language} IN ('c', 'cpp', 'python')`),
  ],
);

export type ProblemLanguage = typeof problemLanguages.$inferSelect;

/**
 * Test data of a problem, judged in `position` order. Sample cases are also
 * shown to students on the problem page; the rest stay hidden.
 */
/**
 * Subtasks: test cases that earn their points only together (src/lib/scoring.ts). A case
 * is in the one its group_name names. A problem without any counts case by case.
 */
export const subtasks = pgTable(
  "subtasks",
  {
    problemId: integer("problem_id")
      .notNull()
      .references(() => problems.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    position: integer("position").notNull(), // display order
    // Its share of the problem's points: weight / the sum of the weights.
    weight: integer("weight").notNull().default(1),
  },
  (t) => [
    primaryKey({ columns: [t.problemId, t.name] }),
    check("subtasks_weight_check", sql`${t.weight} > 0`),
    check("subtasks_name_check", sql`btrim(${t.name}) <> ''`),
  ],
);

export const testcases = pgTable(
  "testcases",
  {
    id: integer("id").primaryKey().generatedAlwaysAsIdentity(),
    problemId: integer("problem_id")
      .notNull()
      .references(() => problems.id, { onDelete: "cascade" }),
    position: integer("position").notNull(),
    input: text("input").notNull(),
    // NULL = no answer yet (to be filled from a check): not used for judging students.
    output: text("output"),
    isSample: boolean("is_sample").notNull().default(false),
    // The subtask it is in; NULL: none.
    groupName: text("group_name"),
    // What staff call it, from the file it was imported from.
    name: text("name"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("testcases_problem_idx").on(t.problemId, t.position),
    // Renaming a subtask takes its cases along; one with cases can't be deleted. NO ACTION,
    // checked at the end of the statement: deleting the problem takes both.
    foreignKey({
      name: "testcases_subtask_fk",
      columns: [t.problemId, t.groupName],
      foreignColumns: [subtasks.problemId, subtasks.name],
    }).onUpdate("cascade"),
  ],
);

export const assignmentKindEnum = pgEnum("assignment_kind", ["homework", "exam"]);

/**
 * How a problem's points are earned, set per assignment (src/lib/grades.ts):
 * proportional = the share of the cases passed, or of the subtasks' weights; all_or_nothing = the whole
 * score only if all of them pass.
 */
export const scoringModeEnum = pgEnum("scoring_mode", ["proportional", "all_or_nothing"]);

/** Homework / exam of one course, open from starts_at to ends_at. */
export const assignments = pgTable(
  "assignments",
  {
    id: integer("id").primaryKey().generatedAlwaysAsIdentity(),
    courseId: integer("course_id")
      .notNull()
      .references(() => courses.id, { onDelete: "cascade" }),
    kind: assignmentKindEnum("kind").notNull().default("homework"),
    scoring: scoringModeEnum("scoring").notNull().default("proportional"),
    // Exams: students see their results only once this is set (and has passed).
    resultsReleasedAt: timestamp("results_released_at", { withTimezone: true }),
    // Exams: IPs / CIDR ranges students may take it from, one per line; "" = anywhere.
    allowedIps: text("allowed_ips").notNull().default(""),
    // What students may submit in (src/lib/languages.ts), on top of what each problem allows.
    languages: languageEnum("languages").array().notNull().default(sql`'{c,cpp,python}'::language[]`),
    title: text("title").notNull(),
    description: text("description").notNull().default(""), // Markdown
    startsAt: timestamp("starts_at", { withTimezone: true }).notNull(),
    endsAt: timestamp("ends_at", { withTimezone: true }).notNull(),
    createdBy: integer("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (t) => [
    check("assignments_time_range_check", sql`${t.endsAt} > ${t.startsAt}`),
    // At least one, and only languages that are offered (the enum also has java).
    check(
      "assignments_languages_check",
      sql`cardinality(${t.languages}) > 0 AND ${t.languages} <@ '{c,cpp,python}'::language[]`,
    ),
    index("assignments_course_idx").on(t.courseId),
  ],
);

/**
 * Problems used in an assignment. The same problem can appear in many
 * assignments; order and score belong to this link, not to the problem.
 */
export const assignmentProblems = pgTable(
  "assignment_problems",
  {
    assignmentId: integer("assignment_id")
      .notNull()
      .references(() => assignments.id, { onDelete: "cascade" }),
    // RESTRICT: a problem still used by an assignment can't be deleted.
    problemId: integer("problem_id")
      .notNull()
      .references(() => problems.id, { onDelete: "restrict" }),
    position: integer("position").notNull(), // display order: A, B, C…
    score: integer("score").notNull().default(100),
  },
  (t) => [
    primaryKey({ columns: [t.assignmentId, t.problemId] }),
    // For "which assignments use this problem" (and the RESTRICT check).
    index("assignment_problems_problem_idx").on(t.problemId),
    check("assignment_problems_score_check", sql`${t.score} >= 0`),
  ],
);

/**
 * Judge result. PENDING = waiting in the queue, JUDGING = claimed by a worker.
 * The rest are final: AC accepted, WA wrong answer, TLE / MLE / OLE time /
 * memory / output limit exceeded, RE runtime error, CE compile error, SE
 * system error (judge problem, not the student's fault).
 */
export const verdictEnum = pgEnum("verdict", [
  "PENDING",
  "JUDGING",
  "AC",
  "WA",
  "TLE",
  "MLE",
  "OLE",
  "RE",
  "CE",
  "SE",
]);

/**
 * Code submitted for a problem. The table doubles as the judge queue: the
 * Rust worker (worker/) claims PENDING rows with FOR UPDATE SKIP LOCKED and is
 * woken by NOTIFY on the "submissions" channel (trigger in drizzle/0000_baseline.sql).
 */
export const submissions = pgTable(
  "submissions",
  {
    id: integer("id").primaryKey().generatedAlwaysAsIdentity(),
    // What people see and what URLs use, instead of the id (which tells how many
    // submissions there are, and in what order): 8 random characters from
    // src/lib/submission-ref.ts's alphabet, made by the database (gen_submission_ref in drizzle/0000_baseline.sql).
    ref: text("ref")
      .notNull()
      .unique()
      .default(sql`gen_submission_ref()`),
    // RESTRICT on all three: nothing that has submissions can take them along when
    // deleted. Practice runs and checks are removed explicitly (src/lib/deletion.ts).
    userId: integer("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    problemId: integer("problem_id")
      .notNull()
      .references(() => problems.id, { onDelete: "restrict" }),
    // Which assignment the submission counts for; NULL = practice (staff testing).
    assignmentId: integer("assignment_id").references(() => assignments.id, { onDelete: "restrict" }),
    language: languageEnum("language").notNull(),
    code: text("code").notNull(),
    verdict: verdictEnum("verdict").notNull().default("PENDING"),
    score: smallint("score"), // 0–100: share of test cases passed
    timeMs: integer("time_ms"), // max over test cases
    memoryKb: integer("memory_kb"),
    // A try by staff, outside any assignment: may be deleted along with its problem or author.
    practice: boolean("practice").notNull().default(false),
    // Set = a check of the reference answer at that problems.judge_revision, run
    // from the problem workbench. Never listed or shown as a normal submission.
    checkRevision: integer("check_revision"),
    // Compiler output for CE, reason for SE.
    message: text("message"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    // The last claim. With judged_at: the judging time a student has used (worker/src/db.rs, claim).
    judgeStartedAt: timestamp("judge_started_at", { withTimezone: true }),
    judgedAt: timestamp("judged_at", { withTimezone: true }),
    // Queue bookkeeping, written only by the worker (worker/src/db.rs).
    // attempts: claims so far that didn't reach a result; back to 0 once judged.
    attempts: smallint("attempts").notNull().default(0),
    nextAttemptAt: timestamp("next_attempt_at", { withTimezone: true }), // retry back-off
    // A new token per claim: only its holder may extend the lease or save the result.
    leaseToken: uuid("lease_token"),
    leaseExpiresAt: timestamp("lease_expires_at", { withTimezone: true }),
  },
  (t) => [
    index("submissions_user_problem_idx").on(t.userId, t.problemId),
    index("submissions_assignment_idx").on(t.assignmentId),
    // Keeps the worker's "next PENDING" lookup cheap however large the table gets.
    index("submissions_queue_idx").on(t.id).where(sql`${t.verdict} = 'PENDING'`),
    // A problem can't be taken out of an assignment it has submissions in.
    foreignKey({
      name: "submissions_assignment_problem_fk",
      columns: [t.assignmentId, t.problemId],
      foreignColumns: [assignmentProblems.assignmentId, assignmentProblems.problemId],
    }).onDelete("restrict"),
    // For the monitor, which is reloaded every few seconds.
    index("submissions_judged_at_idx").on(t.judgedAt),
    index("submissions_judging_idx").on(t.id).where(sql`${t.verdict} = 'JUDGING'`),
    index("submissions_check_idx").on(t.problemId, t.id).where(sql`${t.checkRevision} IS NOT NULL`),
    // The submissions that must be kept (src/lib/deletion.ts), for the counts on the
    // account, course and assignment lists. Without it those read the whole table,
    // code included, which only grows: nothing old is ever deleted.
    index("submissions_kept_idx")
      .on(t.assignmentId, t.userId)
      .where(sql`${t.checkRevision} IS NULL AND NOT ${t.practice}`),
    check("submissions_practice_check", sql`NOT ${t.practice} OR ${t.assignmentId} IS NULL`),
    check("submissions_score_check", sql`${t.score} BETWEEN 0 AND 100`),
  ],
);

/**
 * The answer given to each press of 提交, by the key the browser made for it. The
 * browser sends a press again until it gets an answer (the database or the network
 * may be down), and every request with the key gets the same answer: the
 * submission made for it, or why it was refused. The row is inserted first, in the
 * same transaction as the submission, so a second request for the key waits for
 * the first and then finds its answer (verification/Outage.tla: one row per press,
 * and a refusal shown stays true). Kept a day.
 */
export const submitKeys = pgTable(
  "submit_keys",
  {
    key: uuid("key").primaryKey(),
    userId: integer("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    /** Accepted: the submission (gone with it: a press sent again would then be decided anew). */
    submissionId: integer("submission_id").references(() => submissions.id, { onDelete: "cascade" }),
    /** Refused: what the student was told. */
    error: text("error"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("submit_keys_created_at_idx").on(t.createdAt)],
);

/** Per-test-case outcome of a submission. Outputs are stored only for checks. */
export const submissionResults = pgTable(
  "submission_results",
  {
    submissionId: integer("submission_id")
      .notNull()
      .references(() => submissions.id, { onDelete: "cascade" }),
    position: integer("position").notNull(), // 1-based, in judge order
    testcaseId: integer("testcase_id").references(() => testcases.id, { onDelete: "set null" }),
    // NULL only in checks: the case ran fine but has no answer to compare with.
    verdict: verdictEnum("verdict"),
    timeMs: integer("time_ms").notNull(),
    memoryKb: integer("memory_kb").notNull(),
    // Checks only (staff eyes only): the whole output if the case had no answer,
    // else the beginning of a wrong one; and stderr of a case that didn't pass.
    actualOutput: text("actual_output"),
    stderr: text("stderr"),
  },
  (t) => [
    primaryKey({ columns: [t.submissionId, t.position] }),
    // Deleting or replacing a test case sets testcase_id to NULL here: without the
    // index, each case deleted reads the whole table (every case of every submission).
    index("submission_results_testcase_idx").on(t.testcaseId),
  ],
);

export type User = typeof users.$inferSelect;
export type Identity = (typeof identityEnum.enumValues)[number];
export type ScoringMode = (typeof scoringModeEnum.enumValues)[number];
export type Announcement = typeof announcements.$inferSelect;
export type Course = typeof courses.$inferSelect;
export type CourseRole = (typeof courseRoleEnum.enumValues)[number];
export type Problem = typeof problems.$inferSelect;
export type Testcase = typeof testcases.$inferSelect;
export type Language = (typeof languageEnum.enumValues)[number];
export type ProblemMode = (typeof problemModeEnum.enumValues)[number];
export type Verdict = (typeof verdictEnum.enumValues)[number];
export type Submission = typeof submissions.$inferSelect;
export type Assignment = typeof assignments.$inferSelect;
export type AssignmentKind = (typeof assignmentKindEnum.enumValues)[number];
