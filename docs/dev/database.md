# 資料庫（PostgreSQL + Drizzle）

## 啟動 PostgreSQL

本機開發用 Docker Compose，設定檔在 repo 根目錄的 `compose.yaml`：

```bash
# 在 repo 根目錄執行
docker compose up -d --wait db   # 啟動並等到 DB 可以連線
docker compose ps                # 查看狀態
docker compose logs -f db        # 看 log
docker compose exec db psql -U oj -d oj   # 進入 psql
docker compose down              # 停止（資料保留在 volume）
docker compose down -v           # 停止並「刪除所有資料」
```

預設帳號／密碼／資料庫皆為 `oj`，只綁定在 `127.0.0.1:5432`，外部連不到。
可在 repo 根目錄的 `.env` 用 `POSTGRES_USER`、`POSTGRES_PASSWORD`、`POSTGRES_DB`、`POSTGRES_PORT` 覆寫。

在 `web/.env.local` 設定連線字串（此檔已被 git 忽略）：

```bash
DATABASE_URL=postgres://oj:oj@localhost:5432/oj
```

建議另外提交一份不含密碼的 `.env.example`，讓其他人知道需要哪些變數。
注意 `web/.gitignore` 預設忽略所有 `.env*`，需加一行 `!.env.example` 才能把它 commit 進去。

## 安裝套件

```bash
npm install drizzle-orm pg
npm install -D drizzle-kit @types/pg
```

- `drizzle-orm`：查詢 API（執行期使用）
- `pg`：PostgreSQL driver（node-postgres）
- `drizzle-kit`：產生／執行 migration 的 CLI（只在開發時使用）

在 `package.json` 加入常用指令：

```json
{
  "scripts": {
    "db:generate": "drizzle-kit generate",
    "db:migrate": "drizzle-kit migrate",
    "db:push": "drizzle-kit push",
    "db:studio": "drizzle-kit studio"
  }
}
```

## drizzle-kit 設定

drizzle-kit 不會自動讀 `.env.local`，用 Next.js 內建的 `@next/env` 載入，讓它和 Next 讀到同一份設定：

```ts
// drizzle.config.ts
import { loadEnvConfig } from "@next/env";
import { defineConfig } from "drizzle-kit";

loadEnvConfig(process.cwd());

export default defineConfig({
  schema: "./src/db/schema.ts",
  out: "./drizzle",
  dialect: "postgresql",
  dbCredentials: { url: process.env.DATABASE_URL! },
});
```

## 定義 Schema

用 TypeScript 定義資料表，型別會自動推導出來：

```ts
// src/db/schema.ts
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

export const languageEnum = pgEnum("language", ["c", "cpp", "python", "java"]);

export const verdictEnum = pgEnum("verdict", [
  "PENDING", // 等待評測
  "JUDGING", // 評測中
  "AC",      // Accepted
  "WA",      // Wrong Answer
  "TLE",     // Time Limit Exceeded
  "MLE",     // Memory Limit Exceeded
  "RE",      // Runtime Error
  "CE",      // Compile Error
  "SE",      // System Error
]);

// ✅ 已建立（drizzle/0000_create_users.sql）。"user" 是 PostgreSQL 保留字，所以表名用 users。
export const users = pgTable("users", {
  id: integer("id").primaryKey().generatedAlwaysAsIdentity(),
  account: text("account").notNull().unique(),
  password: text("password").notNull(),               // scrypt 雜湊值（src/lib/password.ts），不可存明文
  identity: identityEnum("identity").notNull().default("student"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

// ✅ 已建立（drizzle/0002_create_courses.sql，0004 將 name 拆成 name_zh / name_en）
export const courses = pgTable(
  "courses",
  {
    id: integer("id").primaryKey().generatedAlwaysAsIdentity(),
    nameZh: text("name_zh").notNull(),                 // 中文課程名稱
    nameEn: text("name_en").notNull(),                 // 英文課程名稱
    year: integer("year").notNull(),
    semester: smallint("semester").notNull(),          // 1 = 上學期, 2 = 下學期
  },
  (t) => [check("courses_semester_check", sql`${t.semester} IN (1, 2)`)],
);

// ✅ 已建立（drizzle/0003_create_course_members.sql）
// 修課名單：學生、助教、授課教師都在這張表，用 role 區分。
// role 是「在這門課」的角色，與全系統的 users.identity 無關（例如某學生可以在別門課當助教）。
export const courseRoleEnum = pgEnum("course_role", ["student", "ta", "teacher"]);

export const courseMembers = pgTable(
  "course_members",
  {
    userId: integer("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    courseId: integer("course_id").notNull().references(() => courses.id, { onDelete: "cascade" }),
    role: courseRoleEnum("role").notNull().default("student"),
    joinAt: timestamp("join_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.courseId, t.userId] }), // 同一人在同一門課只有一筆
    index("course_members_user_idx").on(t.userId),   // 查「某人修了哪些課」
  ],
);

// ✅ 已建立（drizzle/0008_create_problems.sql）
// 題庫：題目沒有 course_id，同一題可以被多門課、多個學期重複使用
// （之後用另一張關聯表把題目掛到課程或作業上）。修改題目會影響所有使用它的地方。
export const problems = pgTable(
  "problems",
  {
    id: integer("id").primaryKey().generatedAlwaysAsIdentity(),
    title: text("title").notNull(),
    description: text("description").notNull().default(""), // Markdown：題敘、輸入輸出格式、範例
    timeLimitMs: integer("time_limit_ms").notNull().default(1000),
    memoryLimitKb: integer("memory_limit_kb").notNull().default(262144), // 256 MB
    createdBy: integer("created_by").references(() => users.id, { onDelete: "set null" }), // 出題者，帳號刪除後保留題目
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),                      // 透過 Drizzle update 時自動更新
  },
  (t) => [
    check("problems_time_limit_check", sql`${t.timeLimitMs} > 0`),
    check("problems_memory_limit_check", sql`${t.memoryLimitKb} > 0`),
  ],
);

// ✅ 已建立（drizzle/0009_create_assignments.sql，0010 加上 kind）
// 作業／考試：屬於某門課，在 starts_at ～ ends_at 之間開放。
export const assignmentKindEnum = pgEnum("assignment_kind", ["homework", "exam"]);

export const assignments = pgTable(
  "assignments",
  {
    id: integer("id").primaryKey().generatedAlwaysAsIdentity(),
    courseId: integer("course_id").notNull().references(() => courses.id, { onDelete: "cascade" }),
    kind: assignmentKindEnum("kind").notNull().default("homework"), // 作業 / 考試
    title: text("title").notNull(),
    description: text("description").notNull().default(""), // Markdown
    startsAt: timestamp("starts_at", { withTimezone: true }).notNull(),
    endsAt: timestamp("ends_at", { withTimezone: true }).notNull(),
    createdBy: integer("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow().$onUpdate(() => new Date()),
  },
  (t) => [
    check("assignments_time_range_check", sql`${t.endsAt} > ${t.startsAt}`), // 截止時間必須晚於開始時間
    index("assignments_course_idx").on(t.courseId),
  ],
);

// ✅ 已建立（drizzle/0009_create_assignments.sql）
// 作業 ↔ 題目 的多對多關聯：同一題可出現在多份作業。順序與配分屬於「這份作業裡的這題」，不屬於題目本身。
export const assignmentProblems = pgTable(
  "assignment_problems",
  {
    assignmentId: integer("assignment_id").notNull().references(() => assignments.id, { onDelete: "cascade" }),
    problemId: integer("problem_id").notNull().references(() => problems.id, { onDelete: "restrict" }), // 還被作業使用的題目不能刪
    position: integer("position").notNull(),           // 顯示順序（A、B、C…）
    score: integer("score").notNull().default(100),
  },
  (t) => [
    primaryKey({ columns: [t.assignmentId, t.problemId] }), // 同一份作業同一題只出現一次
    index("assignment_problems_problem_idx").on(t.problemId), // 查「這題被哪些作業用到」
    check("assignment_problems_score_check", sql`${t.score} >= 0`),
  ],
);

// ⏳ 以下為規劃中的資料表，尚未建立

export const testcases = pgTable(
  "testcases",
  {
    id: integer("id").primaryKey().generatedAlwaysAsIdentity(),
    problemId: integer("problem_id")
      .notNull()
      .references(() => problems.id, { onDelete: "cascade" }),
    order: integer("order").notNull(),
    input: text("input").notNull(),
    output: text("output").notNull(),
  },
  (t) => [index("testcases_problem_idx").on(t.problemId)],
);

export const submissions = pgTable(
  "submissions",
  {
    id: integer("id").primaryKey().generatedAlwaysAsIdentity(),
    userId: integer("user_id")
      .notNull()
      .references(() => users.id),
    problemId: integer("problem_id")
      .notNull()
      .references(() => problems.id),
    // 在哪份作業交的：同一題會被多份作業使用，要靠這欄區分成績。
    assignmentId: integer("assignment_id")
      .notNull()
      .references(() => assignments.id),
    language: languageEnum("language").notNull(),
    code: text("code").notNull(),
    verdict: verdictEnum("verdict").notNull().default("PENDING"),
    timeMs: integer("time_ms"),       // 評測完才有值
    memoryKb: integer("memory_kb"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("submissions_user_idx").on(t.userId),
    index("submissions_problem_idx").on(t.problemId),
  ],
);

// 從 schema 推導型別，給其他檔案使用
export type Problem = typeof problems.$inferSelect;
export type NewSubmission = typeof submissions.$inferInsert;
export type Verdict = (typeof verdictEnum.enumValues)[number];
```

> 測資若很大（數 MB 以上），建議只在 DB 存檔案路徑，實際檔案放在磁碟或物件儲存，再交給 go-judge 讀取。

## 建立 DB 連線

```ts
// src/db/index.ts
import "server-only";
import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";

// 開發模式下熱重載會重新執行模組，存在 globalThis 避免一直開新的連線池
const globalForDb = globalThis as unknown as { pool?: Pool };

const pool =
  globalForDb.pool ?? new Pool({ connectionString: process.env.DATABASE_URL });

if (process.env.NODE_ENV !== "production") globalForDb.pool = pool;

export const db = drizzle({ client: pool });
```

實際的 `src/db/index.ts` 還設了逾時、錯誤監聽和連線名稱，見[開發環境](./index.md)的「資料庫連線」。

## Migration 流程

```bash
# 修改 src/db/schema.ts 後：
npm run db:generate   # 比對 schema，在 drizzle/ 產生新的 SQL migration
npm run db:migrate    # 把尚未執行的 migration 套用到資料庫

# 其他
npm run db:push       # 不產生 migration，直接把 schema 同步到 DB（只建議用在本機快速實驗）
npm run db:studio     # 開啟網頁版資料瀏覽器
```

`drizzle/` 裡的 migration 檔要 commit 進 git，部署時在啟動前執行 `npm run db:migrate`。

## 常用查詢

把查詢集中在 `src/lib/` 內，頁面與 action 只呼叫函式，不直接寫 SQL：

```ts
import { and, desc, eq } from "drizzle-orm";
import { db } from "@/db";
import { problems, submissions } from "@/db/schema";

// 查一筆（沒有時是 undefined）
const [problem] = await db.select().from(problems).where(eq(problems.id, 1)).limit(1);

// 只取需要的欄位 + 條件 + 排序
const list = await db
  .select({ id: problems.id, title: problems.title })
  .from(problems)
  .where(eq(problems.isPublic, true))
  .orderBy(problems.id);

// JOIN：提交紀錄附上題目名稱
const mySubmissions = await db
  .select({
    id: submissions.id,
    verdict: submissions.verdict,
    problemTitle: problems.title,
    createdAt: submissions.createdAt,
  })
  .from(submissions)
  .innerJoin(problems, eq(submissions.problemId, problems.id))
  .where(eq(submissions.userId, userId))
  .orderBy(desc(submissions.createdAt))
  .limit(50);

// 新增並取回 id
const [created] = await db
  .insert(submissions)
  .values({ userId, problemId, language: "cpp", code })
  .returning({ id: submissions.id });

// 更新
await db
  .update(submissions)
  .set({ verdict: "AC", timeMs: 12, memoryKb: 3456 })
  .where(eq(submissions.id, created.id));

// 交易：全部成功或全部失敗
await db.transaction(async (tx) => {
  const [p] = await tx.insert(problems).values({ title, description }).returning();
  await tx.insert(testcases).values(
    cases.map((c, i) => ({ problemId: p.id, order: i, input: c.input, output: c.output })),
  );
});
```

Drizzle 一律使用參數化查詢，不會有 SQL injection；但**權限檢查**（例如只能看自己的提交）仍要自己加在 `where` 條件裡。
