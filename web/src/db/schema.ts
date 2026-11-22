import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  index,
  integer,
  pgEnum,
  pgTable,
  primaryKey,
  smallint,
  text,
  timestamp,
  uuid,
} from "drizzle-orm/pg-core";

export const identityEnum = pgEnum("identity", ["student", "teacher", "ta"]);

// A user's role inside one course (independent of their global identity).
export const courseRoleEnum = pgEnum("course_role", ["student", "ta", "teacher"]);

// "user" is a reserved word in PostgreSQL, so the table is named "users".
export const users = pgTable("users", {
  id: integer("id").primaryKey().generatedAlwaysAsIdentity(),
  account: text("account").notNull().unique(),
  // scrypt hash from src/lib/password.ts, never the plain-text password.
  password: text("password").notNull(),
  identity: identityEnum("identity").notNull().default("student"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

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
export const problems = pgTable(
  "problems",
  {
    id: integer("id").primaryKey().generatedAlwaysAsIdentity(),
    title: text("title").notNull(),
    // Markdown: statement, input/output format, samples.
    description: text("description").notNull().default(""),
    timeLimitMs: integer("time_limit_ms").notNull().default(1000),
    memoryLimitKb: integer("memory_limit_kb").notNull().default(262144), // 256 MB
    // Staff-only reference answer (never sent to students). Both NULL = none yet.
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
 * Test data of a problem, judged in `position` order. Sample cases are also
 * shown to students on the problem page; the rest stay hidden.
 */
export const testcases = pgTable(
  "testcases",
  {
    id: integer("id").primaryKey().generatedAlwaysAsIdentity(),
    problemId: integer("problem_id")
      .notNull()
      .references(() => problems.id, { onDelete: "cascade" }),
    position: integer("position").notNull(),
    input: text("input").notNull(),
    output: text("output").notNull(),
    isSample: boolean("is_sample").notNull().default(false),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("testcases_problem_idx").on(t.problemId, t.position)],
);

export const assignmentKindEnum = pgEnum("assignment_kind", ["homework", "exam"]);

/** Homework / exam of one course, open from starts_at to ends_at. */
export const assignments = pgTable(
  "assignments",
  {
    id: integer("id").primaryKey().generatedAlwaysAsIdentity(),
    courseId: integer("course_id")
      .notNull()
      .references(() => courses.id, { onDelete: "cascade" }),
    kind: assignmentKindEnum("kind").notNull().default("homework"),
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
 * Rust worker (judge/) claims PENDING rows with FOR UPDATE SKIP LOCKED and is
 * woken by NOTIFY on the "submissions" channel (trigger in migration 0013).
 */
export const submissions = pgTable(
  "submissions",
  {
    id: integer("id").primaryKey().generatedAlwaysAsIdentity(),
    userId: integer("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    problemId: integer("problem_id")
      .notNull()
      .references(() => problems.id, { onDelete: "cascade" }),
    // Which assignment the submission counts for; NULL = practice (staff testing).
    assignmentId: integer("assignment_id").references(() => assignments.id, { onDelete: "set null" }),
    language: languageEnum("language").notNull(),
    code: text("code").notNull(),
    verdict: verdictEnum("verdict").notNull().default("PENDING"),
    score: smallint("score"), // 0–100: share of test cases passed
    timeMs: integer("time_ms"), // max over test cases
    memoryKb: integer("memory_kb"),
    // Compiler output for CE, reason for SE.
    message: text("message"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    judgeStartedAt: timestamp("judge_started_at", { withTimezone: true }),
    judgedAt: timestamp("judged_at", { withTimezone: true }),
    // Queue bookkeeping, written only by the worker (judge/src/db.rs).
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
    check("submissions_score_check", sql`${t.score} BETWEEN 0 AND 100`),
  ],
);

/** Per-test-case outcome of a submission (outputs are not stored). */
export const submissionResults = pgTable(
  "submission_results",
  {
    submissionId: integer("submission_id")
      .notNull()
      .references(() => submissions.id, { onDelete: "cascade" }),
    position: integer("position").notNull(), // 1-based, in judge order
    testcaseId: integer("testcase_id").references(() => testcases.id, { onDelete: "set null" }),
    verdict: verdictEnum("verdict").notNull(),
    timeMs: integer("time_ms").notNull(),
    memoryKb: integer("memory_kb").notNull(),
  },
  (t) => [primaryKey({ columns: [t.submissionId, t.position] })],
);

export type User = typeof users.$inferSelect;
export type NewUser = typeof users.$inferInsert;
export type Identity = (typeof identityEnum.enumValues)[number];
export type Course = typeof courses.$inferSelect;
export type NewCourse = typeof courses.$inferInsert;
export type CourseMember = typeof courseMembers.$inferSelect;
export type CourseRole = (typeof courseRoleEnum.enumValues)[number];
export type Problem = typeof problems.$inferSelect;
export type NewProblem = typeof problems.$inferInsert;
export type Testcase = typeof testcases.$inferSelect;
export type Language = (typeof languageEnum.enumValues)[number];
export type Verdict = (typeof verdictEnum.enumValues)[number];
export type Submission = typeof submissions.$inferSelect;
export type Assignment = typeof assignments.$inferSelect;
export type NewAssignment = typeof assignments.$inferInsert;
export type AssignmentKind = (typeof assignmentKindEnum.enumValues)[number];
export type AssignmentProblem = typeof assignmentProblems.$inferSelect;
