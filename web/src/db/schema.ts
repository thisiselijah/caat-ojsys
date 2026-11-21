import { sql } from "drizzle-orm";
import {
  check,
  index,
  integer,
  pgEnum,
  pgTable,
  primaryKey,
  smallint,
  text,
  timestamp,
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

export type User = typeof users.$inferSelect;
export type NewUser = typeof users.$inferInsert;
export type Identity = (typeof identityEnum.enumValues)[number];
export type Course = typeof courses.$inferSelect;
export type NewCourse = typeof courses.$inferInsert;
export type CourseMember = typeof courseMembers.$inferSelect;
export type CourseRole = (typeof courseRoleEnum.enumValues)[number];
