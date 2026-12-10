# CAAT OJ — Web（Next.js）

CAAT OJ 的前端與 BFF（Backend for Frontend），以 Next.js App Router 建置，資料存放於 PostgreSQL（透過 Drizzle ORM 存取），評測則交由同 repo 的 [`go-judge`](../go-judge) 處理。

本文件同時是一份 **Next.js 快速複習教學**，範例都以 OJ 的情境（題目、提交、評測）撰寫。

> ⚠️ 本專案使用 **Next.js 16.4**，部分 API 與舊版（13/14）不同。官方文件已隨套件安裝在
> `node_modules/next/dist/docs/`，有疑問時以那份為準。

---

## 0. 開始

```bash
npm install
cp .env.example .env.local   # 填入 DATABASE_URL 等設定（見第 4 節）
npm run dev                  # 開發模式 http://localhost:3000
npm run lint                 # ESLint
npm run build                # 正式建置
npm run start                # 執行正式建置結果
```

技術棧：Next.js 16（App Router + Turbopack）、React 19、TypeScript、Tailwind CSS v4、PostgreSQL + Drizzle ORM。

`next.config.ts` 已開啟 `cacheComponents` 與 `partialPrefetching`，這會影響資料快取的寫法，見[第 6 節](#6-快取cache-components)。

---

## 1. 專案結構

```
web/
├── public/              # 靜態檔案，以 / 開頭直接存取
├── drizzle/             # Drizzle 產生的 migration SQL（要進版控）
├── src/
│   ├── app/             # App Router：資料夾 = 路由
│   │   ├── layout.tsx   # 根 layout（<html>、<body>）
│   │   ├── page.tsx     # 首頁 /
│   │   └── globals.css  # 全域樣式（Tailwind）
│   └── db/
│       ├── index.ts     # DB 連線（db 物件）
│       └── schema.ts    # 資料表定義
├── drizzle.config.ts    # drizzle-kit 設定
├── next.config.ts
└── tsconfig.json        # 已設定 @/* → src/*
```

建議的 OJ 路由規劃：

```
src/app/
├── page.tsx                          # /
├── problems/
│   ├── page.tsx                      # /problems          題目列表
│   └── [id]/
│       ├── page.tsx                  # /problems/123      題目內容 + 提交
│       ├── actions.ts                # 提交程式碼的 Server Action
│       ├── loading.tsx               # 載入中畫面
│       └── not-found.tsx             # 題目不存在
├── submissions/
│   ├── page.tsx                      # /submissions       提交紀錄
│   └── [ref]/page.tsx                # /submissions/7K2M9QXR 單筆結果
├── (auth)/                           # Route group：括號不會出現在網址
│   ├── login/page.tsx                # /login
│   └── register/page.tsx             # /register
└── api/
    └── submissions/route.ts          # /api/submissions   REST API
src/db/                               # 資料庫連線與 schema
src/lib/                              # 共用邏輯（資料查詢、go-judge client…）
src/components/                       # 共用元件
```

---

## 2. 路由與特殊檔案

App Router 中，**資料夾決定網址，特殊檔名決定用途**：

| 檔案 | 用途 |
| --- | --- |
| `page.tsx` | 該路由的頁面（有它才能被訪問） |
| `layout.tsx` | 包住子路由的共用外框，切換頁面時不會重新掛載 |
| `loading.tsx` | 自動包成 `<Suspense>` 的載入畫面 |
| `error.tsx` | 錯誤邊界（必須是 Client Component） |
| `not-found.tsx` | 呼叫 `notFound()` 時顯示 |
| `route.ts` | API 端點（不能與 `page.tsx` 放在同一層） |

### 2.1 頁面

```tsx
// src/app/problems/page.tsx
export default function ProblemsPage() {
  return <h1>題目列表</h1>;
}
```

### 2.2 Layout

```tsx
// src/app/problems/layout.tsx
export default function ProblemsLayout({ children }: LayoutProps<"/problems">) {
  return (
    <section className="mx-auto max-w-5xl px-6">
      <nav>題庫導覽列</nav>
      {children}
    </section>
  );
}
```

### 2.3 動態路由：`params` 是 Promise

Next.js 15 起 `params`、`searchParams` 都是 **Promise**，要 `await`：

```tsx
// src/app/problems/[id]/page.tsx
import { notFound } from "next/navigation";
import { getProblem } from "@/lib/problems";

export default async function ProblemPage(props: PageProps<"/problems/[id]">) {
  const { id } = await props.params;          // 網址參數一律是字串
  const problemId = Number(id);
  if (!Number.isInteger(problemId)) notFound();

  const problem = await getProblem(problemId);
  if (!problem) notFound();

  return (
    <article>
      <h1>{problem.title}</h1>
      <p>時間限制：{problem.timeLimitMs} ms</p>
    </article>
  );
}
```

> `PageProps<"/路由">`、`LayoutProps<"/路由">`、`RouteContext<"/路由">` 是全域型別，不需 import，
> 會在 `next dev` / `next build` 時自動產生。

### 2.4 頁面切換

```tsx
import Link from "next/link";

<Link href={`/problems/${p.id}`}>{p.title}</Link>
```

在 Client Component 中用程式導頁：`useRouter()`、`usePathname()`、`useSearchParams()`（從 `next/navigation` 匯入）。
在 Server 端導頁：`redirect("/login")`。

---

## 3. Server Component vs Client Component

**預設所有元件都是 Server Component**：在伺服器執行、可以直接 `await` 資料庫／API、不會把程式碼送到瀏覽器。

需要互動（`useState`、`onClick`、瀏覽器 API）時，在檔案最上方加 `"use client"`：

```tsx
// src/components/code-editor.tsx
"use client";

import { useState } from "react";

export function CodeEditor({ defaultCode = "" }: { defaultCode?: string }) {
  const [code, setCode] = useState(defaultCode);
  return (
    <textarea
      name="code"
      value={code}
      onChange={(e) => setCode(e.target.value)}
      className="h-80 w-full font-mono"
    />
  );
}
```

原則：

- 盡量讓 `"use client"` 的範圍**越小越好**（例如只有編輯器、按鈕），頁面本體保持 Server Component。
- Server Component 可以 import Client Component；反過來不行，但可以透過 `children` 傳入。
- 從 Server 傳給 Client 的 props 必須可序列化（不能傳函式，Server Action 例外）。
- 機密（DB 連線、go-judge 位址、token）只放在 Server 端。在檔案開頭 `import "server-only"`，被 Client Component 誤用時建置就會報錯。
- **Client Component 不能直接 import `@/db`**，要讀寫資料請透過 Server Component、Server Action 或 Route Handler。

---

## 4. 連接資料庫（PostgreSQL + Drizzle）

### 4.1 啟動 PostgreSQL

本機開發用 Docker Compose，設定檔在 repo 根目錄的 [`compose.yaml`](../compose.yaml)：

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

### 4.2 安裝套件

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

### 4.3 drizzle-kit 設定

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

### 4.4 定義 Schema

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

### 4.5 建立 DB 連線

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

### 4.6 Migration 流程

```bash
# 修改 src/db/schema.ts 後：
npm run db:generate   # 比對 schema，在 drizzle/ 產生新的 SQL migration
npm run db:migrate    # 把尚未執行的 migration 套用到資料庫

# 其他
npm run db:push       # 不產生 migration，直接把 schema 同步到 DB（只建議用在本機快速實驗）
npm run db:studio     # 開啟網頁版資料瀏覽器
```

`drizzle/` 裡的 migration 檔要 commit 進 git，部署時在啟動前執行 `npm run db:migrate`。

### 4.7 常用查詢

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

---

## 5. 讀取資料

在 Server Component 裡直接 `async/await`：

```tsx
// src/app/problems/page.tsx
import Link from "next/link";
import { Suspense } from "react";
import { listProblems } from "@/lib/problems";

export default function ProblemsPage() {
  return (
    <>
      <h1>題目列表</h1>
      <Suspense fallback={<p>載入中…</p>}>
        <ProblemList />
      </Suspense>
    </>
  );
}

async function ProblemList() {
  const problems = await listProblems();
  return (
    <ul>
      {problems.map((p) => (
        <li key={p.id}>
          <Link href={`/problems/${p.id}`}>{p.title}</Link>
        </li>
      ))}
    </ul>
  );
}
```

開啟 Cache Components 後的規則：**沒有快取的非同步資料（包含 DB 查詢），必須包在 `<Suspense>` 裡**。
否則 dev overlay 會出現 *blocking-route* 提示。`<Suspense>` 外的部分會被預先算好成「靜態外殼」，裡面的資料在請求時串流進來。

`cookies()`、`headers()`、`params`、`searchParams` 這些「請求時才知道」的值也一樣要包在 `<Suspense>` 中。

---

## 6. 快取（Cache Components）

> **`"use cache"` 函式就是一個公開端點**：Next.js 會給它一個 ID，任何人拿到 ID 就能用任意參數呼叫並取得回傳值，
> 不經過任何登入或權限檢查。只能用在**對所有人公開**的資料；機密（系統設定、測資、參考解、考題、成績）一律不要快取。
> `e2e/permissions.test.mjs` 會擋下沒有被審視過的這類函式。

用 `"use cache"` 指令把函式或元件的結果快取起來，並搭配 `cacheLife` 設定存活時間、`cacheTag` 標記以便之後失效：

```ts
// 範例：任何人都能看的資料
import "server-only";
import { cacheLife, cacheTag } from "next/cache";
import { count } from "drizzle-orm";
import { db } from "@/db";
import { problems } from "@/db/schema";

export async function getPublicStats() {
  "use cache";
  cacheLife("hours");          // seconds / minutes / hours / days / weeks / max
  cacheTag("stats");

  const [stats] = await db.select({ problems: count() }).from(problems);
  return stats;
}
```

注意事項：

- 函式參數會成為快取 key 的一部分，不同參數是不同的快取。
- `"use cache"` 函式內**不能**呼叫 `cookies()`、`headers()`。也不要把使用者身分當參數傳入來做權限判斷：參數可以被偽造。
- 回傳值必須可序列化（`Date`、一般物件、陣列都可以）。

何時要快取、何時不要：

| 資料 | 作法 |
| --- | --- |
| 對所有人公開的統計 | `"use cache"` + `cacheLife("minutes")` |
| 題目、測資、系統設定、成績 | 不快取：都有權限或機密 |
| 評測結果、個人提交紀錄 | 不快取，包在 `<Suspense>` |

> `new Date()`、`Math.random()` 這類同步值，若要每次請求重新產生，先 `await io()`（`next/cache`）再讀取。

---

## 7. 寫入資料：Server Actions

用 `"use server"` 宣告的函式可以直接從表單呼叫，不必自己寫 API：

```ts
// src/app/problems/[id]/actions.ts
"use server";

import { redirect } from "next/navigation";
import { db } from "@/db";
import { languageEnum, submissions } from "@/db/schema";
import { getCurrentUser } from "@/lib/auth";
import { enqueueJudge } from "@/lib/judge";

export async function submitCode(problemId: number, formData: FormData) {
  const user = await getCurrentUser();     // ⚠️ 一定要在 action 內驗證身分
  if (!user) redirect("/login");

  // ⚠️ FormData 來自使用者，必須驗證
  const code = String(formData.get("code") ?? "");
  const language = String(formData.get("language") ?? "");
  if (!code || code.length > 64 * 1024) throw new Error("程式碼為空或超過 64 KB");
  if (!languageEnum.enumValues.includes(language as never)) throw new Error("不支援的語言");

  const [submission] = await db
    .insert(submissions)
    .values({
      userId: user.id,
      problemId,
      language: language as (typeof languageEnum.enumValues)[number],
      code,
    })
    .returning({ id: submissions.id });

  await enqueueJudge(submission.id);       // 丟給評測佇列 / go-judge

  redirect(`/submissions/${submission.id}`);
}
```

```tsx
// src/app/problems/[id]/page.tsx（節錄）
import { submitCode } from "./actions";
import { CodeEditor } from "@/components/code-editor";

<form action={submitCode.bind(null, problemId)}>
  <select name="language">
    <option value="cpp">C++17</option>
    <option value="python">Python 3</option>
  </select>
  <CodeEditor />
  <button type="submit">送出</button>
</form>
```

> 驗證規則變多時，可以引入 [Zod](https://zod.dev) 等 schema 驗證套件。

顯示「送出中…」狀態可在 Client Component 用 React 的 `useActionState`：

```tsx
"use client";
import { useActionState } from "react";

const [state, formAction, pending] = useActionState(action, initialState);
// <button disabled={pending}>{pending ? "送出中…" : "送出"}</button>
```

資料更新後的快取處理（例如管理員修改題目後）：

```ts
"use server";
import { updateTag } from "next/cache";

export async function updateProblem(id: number, formData: FormData) {
  // ...權限檢查、db.update(problems)...
  updateTag(`problem-${id}`);   // 第 6 節 getProblem 的快取
  updateTag("problems");        // 題目列表的快取
}
```

- `updateTag(tag)`：只能在 Server Action 用，立即失效（使用者馬上看到自己的修改）。
- `revalidateTag(tag)` / `revalidatePath(path)`：可在 Route Handler 等其他地方用。
- `refresh()`：在 Server Action 中刷新目前頁面。

---

## 8. API：Route Handlers

需要給外部呼叫（例如 go-judge 回呼、CLI 工具）時，用 `route.ts`：

```ts
// src/app/api/submissions/[id]/route.ts
import { NextResponse, type NextRequest } from "next/server";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { submissions } from "@/db/schema";

export async function GET(_req: NextRequest, ctx: RouteContext<"/api/submissions/[id]">) {
  const { id } = await ctx.params;
  const [submission] = await db
    .select({ id: submissions.id, verdict: submissions.verdict, timeMs: submissions.timeMs })
    .from(submissions)
    .where(eq(submissions.id, Number(id)))
    .limit(1);

  if (!submission) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }
  return NextResponse.json(submission);
}
```

支援 `GET`、`POST`、`PUT`、`PATCH`、`DELETE`、`HEAD`、`OPTIONS`。

> 自家頁面要改資料，優先用 Server Action；Route Handler 留給對外的 API。

### 呼叫 go-judge

go-judge 預設在 `http://localhost:5050` 提供 HTTP API（`POST /run` 等，詳見 [go-judge README](../go-judge/README.md)）。
位址放在環境變數，只在 Server 端呼叫：

```ts
// src/lib/judge.ts
import "server-only";

const GO_JUDGE_URL = process.env.GO_JUDGE_URL ?? "http://localhost:5050";

export async function runJudge(payload: unknown) {
  const res = await fetch(`${GO_JUDGE_URL}/run`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  if (!res.ok) throw new Error(`go-judge error: ${res.status}`);
  return res.json();
}
```

典型評測流程：

1. Server Action 寫入 `submissions`（`verdict = PENDING`）並把 id 放進佇列。
2. 背景 worker 取出 id，將 `verdict` 改為 `JUDGING`，讀取程式碼與 `testcases`。
3. 呼叫 go-judge 編譯、逐筆執行測資並比對輸出。
4. 把最終結果（`AC` / `WA` / `TLE`…、`timeMs`、`memoryKb`）寫回 `submissions`。
5. 前端在結果頁輪詢 `GET /api/submissions/[id]` 直到結果不是 `PENDING` / `JUDGING`。

---

## 9. 載入、錯誤與 404

```tsx
// src/app/problems/[id]/loading.tsx
export default function Loading() {
  return <p>題目載入中…</p>;
}
```

```tsx
// src/app/problems/[id]/error.tsx
"use client";

export default function Error({ error, retry }: { error: unknown; retry: () => void }) {
  return (
    <div>
      <h2>發生錯誤</h2>
      <p>{error instanceof Error ? error.message : String(error)}</p>
      <button onClick={() => retry()}>重試</button>
    </div>
  );
}
```

> 注意：16.x 的 `error.tsx` 參數是 `retry`（舊版是 `reset`），`error` 型別為 `unknown`。
> 若想在任意元件包錯誤邊界，可用 `next/error` 的 `catchError()`。

```tsx
// src/app/problems/[id]/not-found.tsx
export default function NotFound() {
  return <p>找不到這道題目。</p>;
}
```

---

## 10. Proxy（原 Middleware）

Next.js 16 起 `middleware.ts` 改名為 **`proxy.ts`**，放在 `src/` 下，用來在請求前做轉址、改 header，例如未登入就導去登入頁：

```ts
// src/proxy.ts
import { NextResponse, type NextRequest } from "next/server";

export function proxy(request: NextRequest) {
  const session = request.cookies.get("session");
  if (!session) {
    return NextResponse.redirect(new URL("/login", request.url));
  }
}

export const config = {
  matcher: ["/submissions/:path*"],
};
```

> Proxy 只適合做輕量檢查（例如有沒有 cookie），每個符合 matcher 的請求都會執行，避免在這裡查 DB。
> 真正的權限驗證仍要在 Server Action / Route Handler / 資料層再做一次。

---

## 11. Metadata、樣式、環境變數

**Metadata**（頁面標題、SEO）：

```tsx
// 靜態
export const metadata = { title: "題目列表 | CAAT OJ" };

// 動態
export async function generateMetadata(props: PageProps<"/problems/[id]">) {
  const { id } = await props.params;
  const problem = await getProblem(Number(id));   // 與頁面共用同一份快取
  return { title: `${problem?.title ?? "題目"} | CAAT OJ` };
}
```

**樣式**：Tailwind v4，直接寫 `className`。全域樣式與主題變數在 `src/app/globals.css`（v4 不需要 `tailwind.config.js`）。

**環境變數**：放在 `web/.env.local`（已被 git 忽略）。

```bash
DATABASE_URL=postgres://oj:oj@localhost:5432/oj
GO_JUDGE_URL=http://localhost:5050
SESSION_SECRET=...              # 登入 cookie 的簽章金鑰，用 `openssl rand -base64 32` 產生
APP_URL=http://localhost:3000   # 信件中連結的網址前綴（正式環境填對外網址）
SMTP_URL=smtp://localhost:1025  # 寄信伺服器；開發時指向 Mailpit
MAIL_FROM="CAAT OJ <no-reply@caat-oj.local>"
STUDENT_EMAIL_DOMAIN=...        # 學校信箱網域，驗證信寄往 <學號>@<網域>
NEXT_PUBLIC_SITE_NAME=CAAT OJ   # 只有 NEXT_PUBLIC_ 開頭的變數會送到瀏覽器
```

> `DATABASE_URL`、`SESSION_SECRET` 絕對不要加 `NEXT_PUBLIC_` 前綴。

**系統設定頁**（`/dashboard/settings`，僅教師）可以覆寫下列環境變數，存在 `system_settings` 表；欄位留空即改回使用環境變數：

| 設定 | 對應環境變數 |
| --- | --- |
| 網站網址 | `APP_URL` |
| 學校信箱網域 | `STUDENT_EMAIL_DOMAIN` |
| SMTP 主機／連接埠／TLS／帳號／密碼 | `SMTP_URL`（拆成各欄位） |
| 寄件者 | `MAIL_FROM` |
| go-judge 網址 | `GO_JUDGE_URL` |

程式中一律用 `getSettings()`（`@/lib/settings`）讀取，不要直接讀 `process.env`。它每次都查 DB、刻意不快取（見第 6 節）。
`DATABASE_URL`、`SESSION_SECRET` 刻意不開放在網頁修改：前者是讀設定本身的前提，後者外流就能偽造任何人的登入。

### 帳號與登入

- 登入在首頁的 TUI 視窗：選「登入」後依序輸入 `login:`（帳號／學號）與 `Password:`（不回顯），
  錯誤會顯示訊息並回到 `login:`，`Esc`／`Ctrl+C` 取消（`src/app/tui-login.tsx`）。
  舊的 `/login` 會轉址到 `/`（`next.config.ts` 的 `redirects`，保留 `?joined=1` 等參數）；未登入存取後台也會導回 `/`。
- 登入／登出的 Server Action 在 `src/app/actions/auth.ts`。帳號不分大小寫（`lower(account)` 唯一索引），學生帳號一律存成大寫。
- Session：登入後在 httpOnly cookie 存放簽章過的 JWT（`userId` 與 `users.session_version`，7 天有效）。改密碼時版本 +1，舊的 session 全部失效。
- 登入限制（`src/lib/throttle.ts`）：同一帳號 15 分鐘內最多 10 次嘗試，成功即歸零。登入過的瀏覽器有 `device` cookie、另外計數，
  所以別人亂猜不會把本人在自己的瀏覽器上鎖在外面（沒登入過的裝置仍會被鎖）。目前沒有依 IP 的限制。
- 修改密碼：`/password`（TUI 選單與 sidebar 都有入口），需輸入目前的密碼。
- 忘記密碼：
  - 驗證過學校信箱的帳號（`users.email_verified`：透過邀請連結註冊或認領）：首頁 TUI 選「忘記密碼」、輸入學號，連結寄到學校信箱（60 分鐘有效，每 5 分鐘最多一封）。不論帳號是否存在，回應都相同。
  - 教師與由教師建立的帳號不能自助重設（帳號名稱不代表學校信箱）：由**教師**在「帳號管理」產生一次性連結（24 小時有效）交給本人。助教不能產生連結。
  - 唯一的教師也忘記時：在伺服器上執行 `npm run user:password -- <account>`。
- 取得目前使用者：`await getCurrentUser()`（`@/lib/auth`），會讀 cookie，所以要放在 `<Suspense>` 內。
- 密碼：以 Node 內建 scrypt 雜湊（`src/lib/password.ts`）。
- 帳號只有兩種身分：教師與一般（學生）。**助教不是身分**，而是某門課的角色（見「權限」）。
- 教師帳號與沒有學號的帳號：由教師在後台「帳號管理」建立，或用指令（密碼會在執行後提示輸入）：

```bash
npm run user:create -- <account> [student|teacher]
```

> 正式環境 cookie 會加上 `Secure`，必須透過 HTTPS 連線才能登入。

### 權限

判斷都在 `src/lib/auth.ts`；每個頁面與 Server Action 各自檢查，`e2e/permissions.test.mjs` 逐一測試，新增的 action 沒有歸類時測試會失敗。

| | 教師 | 本課助教 | 別課助教 | 學生 |
| --- | :-: | :-: | :-: | :-: |
| 建立／刪除課程、指派／移除助教 | ✓ | | | |
| 帳號、系統設定、系統監控 | ✓ | | | |
| 本課作業與考試、配分、延期 | ✓ | ✓ | | |
| 本課學生名單、邀請連結 | ✓ | ✓ | | |
| 看本課學生的提交 | ✓ | ✓ | | |
| 題庫（含測資、參考解）：看、改、練習 | ✓ | ✓ | ✓ | |
| 交作業 | | ✓ | | ✓ |

- 教師是全域身分；助教是 `course_members.role = 'ta'`，只在那門課有效，改動在下一個請求生效。
- **題庫全站共用**：任何一門課的助教都看得到、也改得動所有題目與解答，包括他自己正在修的課的考題；改題會影響所有用到它的作業。
- 是課程成員就能交那門課的作業，助教也一樣（會留下正式提交，因此也會擋刪除）。從題庫進題目時預設是「練習」。
- 練習提交（`submissions.practice`）只有本人與教師看得到。
- 指派助教：教師在「管理成員」直接指派已有帳號、把學生設為助教，或用邀請名單（角色選助教）。助教不能邀請或移除助教。
- Migration 0018 會把舊的全域助教轉成一般帳號，**不會**自動指派到任何課程。

### 學生註冊：課程邀請連結

1. 教師／助教在「課程管理 → 管理成員」：
   - 把學號加入**邀請名單**（角色為學生或助教），存在 `course_invitations`。兩種方式：
     - 單筆新增：輸入學號、選角色。
     - CSV 匯入：第一欄學號、第二欄角色（學生／助教，留空為學生）；有標題列時依「學號」「角色」欄名對應。
       支援 UTF-8 與 Big5，上限 512 KB／2000 筆，任何一列錯誤則整份不匯入。範本：`public/templates/invite-list.csv`。
   - 產生**邀請連結**（`/join/<token>`）發給學生，可重新產生或停用。
2. 學生開啟連結、輸入學號。**只有名單上的學號**會收到寄往 `<學號>@<學校信箱網域>` 的驗證信
   （24 小時有效，同一學號每分鐘最多寄一次）；不在名單上的學號會被拒絕。
3. 學生開啟信中連結（`/join/verify/<token>`）：
   - 新學號：設定密碼 → 建立學生帳號、依名單角色加入課程、自動登入。
   - 別人替他建立、尚未驗證信箱的帳號：**必須設定新密碼**才加入，原密碼與舊 session 隨即失效（避免建帳號的人冒用）。
     教師與任何課的助教不適用，否則同名信箱的持有人就能接管該帳號。
   - 其他已有帳號：按「確認加入」→ 依名單角色加入課程，之後用原密碼登入。
4. 加入後該學號即從名單移除。名單上的學號可隨時移除，已寄出的驗證連結會隨之失效。

除了教師指派助教以外，沒有「直接把帳號加進課程」的功能：學生都必須在名單上並通過信箱驗證才會成為成員。

安全設計：資料庫只存 token 的 SHA-256；開啟驗證連結不會改變任何資料，要送出表單才生效
（避免信箱的連結掃描器自動觸發）；學號一律轉成大寫；寄信失敗時保留名單、只清掉 token。

開發時信件由 Mailpit 攔截，不會真的寄出，可在 <http://localhost:8025> 查看：

```bash
docker compose up -d   # 在 repo 根目錄，啟動 PostgreSQL + Mailpit
```

### 題目管理（題庫）

後台「題目管理」（`src/app/dashboard/problems/`），教師與任何一門課的助教共用：

- `/dashboard/problems`：題庫列表（題號、名稱、限制、測資數、參考解答語言、使用中的作業、出題者），右上「新增題目」。
- `/dashboard/problems/new`：填寫基本資料（名稱、時間 100–10000 ms、記憶體 16–1024 MB、Markdown 敘述），建立後進入編輯頁。
- `/dashboard/problems/<id>`：題目工作台，獨立整頁、沒有後台的標題與分頁列（所以放在 `src/app/(workbench)/`，不繼承
  `dashboard/layout.tsx`）；左右兩欄，隨時可切「學生視角」（含未儲存的修改）
  - 左：**敘述**（可預覽）、**測資**（每題最多 100 筆，貼上或上傳 `.in`／`.out`，UTF-8，各 3 MB 以內，CRLF 轉為 LF；
    可編輯、刪除、切換「範例」；答案可以留空）、**設定**（限制、使用中的作業、刪除題目）。
  - 右上：題型與程式。**完整程式**題學生寫 main；**函式題**由助教寫**學生起始碼**（函式簽名）與學生看不到的
    **評測 main**（要有 `#include "solution.cpp"`），學生只交函式。**參考解**只有教師與助教看得到。
  - 右下：驗證結果。「儲存並驗證」讓參考解走和學生相同的 judge，逐筆顯示輸入、答案、實際輸出；
    沒有答案的測資可勾選後把參考解的輸出存成答案。題目或測資一改，狀態就變成「需要重新驗證」。
  - 儲存只寫入改過的欄位；同一個欄位已被別人改過時會拒絕，不會覆蓋。
  - 沒有答案的測資不會用來評測學生，也不會顯示成範例。
  - 仍被作業使用、或有學生提交的題目不能刪（`ON DELETE RESTRICT`）。
- 上限設定在 `src/app/dashboard/problems/constants.ts`；為了上傳測資，`next.config.ts` 把 Server Action 的
  `bodySizeLimit` 調為 8 MB。測資目前存在資料庫，日後若需要更大的檔案，再改為磁碟／物件儲存。
- 出題者帳號被刪除時題目會保留，出題者顯示為「帳號已刪除」。

### 學生端：課程與作業

登入後的頁面（`src/app/(app)/`）共用一個可收合的側邊欄：總覽、我的課程（每門課可展開，列出作業／考試與狀態）、
所有題目、帳號與登出；教師／助教另有「管理後台」。桌面版可收合成窄欄，手機版從左側滑出。

- 學生登入（或透過邀請連結註冊）後進入 `/courses`（總覽：進行中、即將開始、我的課程）；教師／助教登入後回到首頁 TUI（管理後台、課程、修改密碼、登出）。教師的總覽與 sidebar 列出**所有課程**（建課不會自動成為成員），助教只列出自己的課，sidebar 預設只展開最新學期。
- `/courses/<id>`：該課程的作業與考試列表。只有課程成員能看（教師可預覽任何課程），其他人得到 404。
- `/courses/<id>/assignments/<id>`：說明與題目列表（A、B、C…、配分）。**開始前不顯示題目**，只顯示開始時間。
- 資料查詢與權限在 `src/lib/student.ts`。

### 題目頁

- `/problems`：題目列表；`/problems/<id>`：題目內容（`src/app/problems/`）。
- 誰看得到（`src/lib/problems.ts`）：
  - 教師、任何一門課的助教：題庫中所有題目。
  - 學生：自己修的課中、**已開始**的作業／考試所包含的題目（考試開始前看不到題目）。
    看不到的題目與不存在的題目一樣回傳 404，避免被猜出題號。
- 題目敘述以 Markdown 顯示（`src/components/markdown.tsx`）：支援 GFM（表格等）與數學式
  `$...$`／`$$...$$`（KaTeX）。原始 HTML 不會被執行，會以純文字顯示。
- 題目頁右側有程式碼編輯器（CodeMirror 6，`src/app/(app)/problems/[id]/editor-panel.tsx`）：
  C11、C++17、Python 3.12（函式題只有 C++）；函式題的預設內容是該題的起始碼，其他題是 `src/lib/languages.ts` 裡各語言的範本。
  Python 目前沒有語法上色（沒有安裝 `@codemirror/lang-python`）。草稿依「帳號 × 題目 × 題型 × 語言」自動存在瀏覽器 localStorage，
  並記住上次選的語言；深淺色跟隨系統。編輯器只在瀏覽器載入（`next/dynamic` + `ssr: false`），不影響頁面首次載入。

### 作業與考試

課程管理 → 展開課程 →「管理作業與考試」（`/dashboard/courses/<id>/assignments`）：

- 新增作業或考試：類型、名稱、計分方式、開始／截止時間、說明（Markdown）。
- **計分方式**（`assignments.scoring`，migration 0020）：「按測資比例」（預設）或「全對才給分」。
  可隨時修改，既有提交會依新方式重算（和改配分一樣）。學生的作業頁會顯示這份作業用哪一種。時間一律以**台灣時間**輸入與顯示，DB 存 UTC
  （轉換在 `assignments/constants.ts` 的 `toTaipeiInput` / `parseTaipeiInput`）。
- 列表依開始時間排序，顯示狀態（未開始／進行中／已結束，由 DB 的 `now()` 判斷）、題數與總分。
- 點進作業（`/dashboard/courses/<id>/assignments/<assignmentId>`）可從題庫加入題目並設定配分，
  題號依加入順序顯示為 A、B、C…；移除只會解除關聯，題目仍留在題庫。
- 在作業頁可編輯類型、名稱、時間、說明與各題配分；配分一改，既有提交的得分依新配分換算。已有提交時，開始時間不能改到未來。
- **有提交就不能刪**（migration 0017，由外鍵 `ON DELETE RESTRICT` 保證）：作業、作業中的題目、課程、帳號、題目。
  沒有提交時，刪除作業會一併刪除它的題目關聯；刪除課程會一併刪除其作業。
  教師／助教自己的練習提交與參考解驗證不算，刪除題目或帳號時會一併清掉（`src/lib/deletion.ts`）。
  > 0017 的外鍵要求既有提交的「作業＋題目」仍存在於 `assignment_problems`，否則 migration 會失敗並整批回復。

### 成績與提交紀錄

作業頁上方有三個分頁：設定與題目、成績（`…/<assignmentId>/grades`）、提交紀錄（`…/<assignmentId>/submissions`）。
教師與該課程的助教可看，其他人一律導回 `/`。計分在 `src/lib/grades.ts`，學生作業頁的「我的得分」用同一套：

- 依作業的計分方式：「按測資比例」照課程離線批改腳本（grade.py + points.txt）的規則，**每題配分平均分給該題所有測資**，
  一次提交得「配分 × 通過筆數 ／ 測資筆數」；「全對才給分」則是全部通過才拿該題配分，否則 0 分（`pointsFor`）。
  **每題算哪一次依類型而定**（`countedRule`）：**作業取得分最高的那次**（同分取通過比例較高、再同取較早的），
  再交不會讓分數變低；**考試取最後一次**，即使比之前的低，和紙本考試一樣以最後的答案為準。編譯錯誤以 0 分計；
  系統錯誤（SE，不是學生的錯）和評測中的提交都不參與。學生作業頁會寫明適用的規則。
- 從 `submission_results` 逐筆計算，**不用** `submissions.score`（那是無條件捨去的百分比，1/3 會變成 33）。
- 成績表列出修課學生，加上「交過但已退出課程」的人；該課程的助教不列入。顯示到小數點兩位。
- 「下載 CSV」（`…/grades.csv`）與批改腳本的 `grades.csv` 同格式：
  `student_id, score, max_score, passed, total, status`、每題一欄、`submissions`。
  status 為 `ok`／`no_submission`／`judging`／`left_course`。UTF-8 含 BOM（Excel 才認得中文），
  以 `= + - @` 開頭的文字前面加 `'`，避免被試算表當成公式。
- 統計（對應 `statistic.md`）：平均、中位數、標準差、最高、最低、滿分人數、分數分布、各題平均得分率，
  以及各測資通過率（只看每人每題計分的那次、且有執行的）。通過率特別低時，多半是測資答案有錯。
- 有系統錯誤（SE）的提交會列在「需要人工確認」。
- 提交紀錄可依題目、結果、學號開頭篩選，每頁 50 筆，標出助教與已退出課程的人。

### 考試模式

類型為「考試」的作業，在開放時間內對該課程的**學生**有以下限制（`src/lib/exam.ts`）。老師與該課助教不受影響。

- **只能待在考試裡**：課程、題庫、其他作業與題目都會導回考試頁；送出、「測試」與提交紀錄 API 也只接受考試的題目。
  側邊欄只列出考試，每頁頂端顯示考試名稱與剩餘時間（以資料庫時間為準，不受學生電腦時鐘影響）。
- **結果公布前看不到**：判完的提交只顯示「已評測」，對錯、每筆測資、時間、記憶體、分數都不送到瀏覽器；
  編譯錯誤與系統錯誤照常顯示。老師或助教在成績頁按「公布成績」（`assignments.results_released_at`）後才看得到，也能取消公布。
- **只有最後一次登入有效**：每次登入都記在 `users.active_session`；考試中，其他裝置上的舊登入下一個請求就會被登出。
- **考場 IP**（選填）：作業的「考場 IP」每行一個 IP 或 CIDR。在考場用老師或助教的電腦打開作業設定，按「使用我目前的網路」
  會自動加入目前的網段（IPv4 取 /24、IPv6 取 /64）；監考電腦和學生不在同一網段時要手動修正。不在範圍內只看得到考試頁與提示（含自己的 IP），打不開題目、不能送出或測試。
  IP 取自 Nginx 設定的 `X-Real-IP`（見根目錄 README 的 Nginx 設定）；沒有經過 Nginx 時取不到 IP，有設定考場 IP 的考試一律擋下。
- migration 0021：已結束的既有考試自動視為已公布。

### 系統監控

後台「系統監控」（`src/app/dashboard/monitor/`），只有教師可看，每 5 秒更新：

- worker：以 `pg_stat_activity` 中 `LISTEN "submissions"` 的連線判斷，代表「連著資料庫」，不代表一定評測得動。
  網站與 worker 用不同 DB 帳號時，網站的帳號需要 `pg_monitor`。
- go-judge：由**網站伺服器**呼叫 `/version`；網站與 worker 用的網址可能不同（`GO_JUDGE_URL`）。
- 佇列：超過 30 秒沒人處理、等待超過 2 分鐘、租約過期時標紅。另列出 24 小時統計與最近 7 天的 SE。
- 不會主動通知，要開著頁面才看得到。

### 提交與評測

評測由獨立的 Rust worker（`worker/`，說明見 `worker/README.md`）透過 go-judge 進行；網站只負責把提交放進佇列與顯示結果。

- 題目頁右側編輯器下方可選「提交到」哪份作業：課程成員（含助教）只能提交到自己課程中**進行中**的作業（未開始／已截止的會列出但不能選）；
  從作業頁點進題目時（`?a=<作業 id>`）會預先選好。教師／助教可做「練習」提交（不屬於任何作業、不計分）；驗證題目請用題目工作台。
- **測試**（題目頁的「測試」，`POST /api/test`）：只回答**範例測資對不對**。
  - 不看時間：不套用題目的時間限制、也不顯示時間；只有 10 秒 CPU／15 秒總時間的安全上限，用來中止不會結束的程式。記憶體限制照常。
  - 不算提交：不寫入資料庫、不進評測佇列、不影響分數與提交冷卻；看得到題目就能測，截止後也可以。
  - 只載入範例，不碰隱藏測資；**不回傳程式的輸出**（函式題的評測 main 和學生程式編譯成同一個程式，裡面的常數印得出來）。編譯方式和 worker 相同：評測 main 經由 pipe 送進編譯器，學生程式編譯時讀不到它。
  - 由網站直接呼叫 go-judge（`src/lib/sample-test.ts`），所以**網站伺服器要連得到 go-judge**。編譯參數與比對規則和 worker 各有一份，
    改 `worker/src/judge.rs` 時要一起改；`e2e/test-run.test.mjs` 會拿同一批程式比對兩邊的結果。
  - 每個網站程序同時最多跑 4 個測試，其餘排隊最多 15 秒；每人一次一個、間隔 2 秒（`src/lib/test-slots.ts`）。
- 限制：C11、C++17、Python 3.12（編譯與執行方式見 `worker/README.md`），函式題只支援 C++；程式碼 64 KB 以內；學生每 10 秒最多提交一次，同時最多 3 筆等待評測。
- 提交後，編輯器下方的「提交紀錄」每 1.5 秒自動更新，直到評測完成。
- 提交的得分一律依該作業的配分與計分方式顯示，例如「6.67／10 分」，並附「通過 2／3 筆測資」；練習提交不計分，只顯示通過筆數（`src/lib/scoring.ts`）。
  `submissions.score`（通過比例，無條件捨去）只留給 worker 與系統內部，畫面不再顯示。
- `/submissions`：我的提交；`/submissions/<ref>`：結果、每筆測資的結果（範例會標示）、編譯訊息、程式碼。
  只有本人、教師與該課助教看得到。
- **提交代碼**：畫面與網址一律用 `submissions.ref`，不用流水號 `id`（`id` 會透露全系統提交量與先後順序）。
  8 碼，字元取自 `23456789ABCDEFGHJKMNPQRSTVWXYZ`（沒有 0 O 1 I L U），顯示成 `7K2M-9QXR`，
  網址用 `7K2M9QXR`，大小寫與「-」都不影響（`src/lib/submission-ref.ts`）。
  由資料庫的 `gen_submission_ref()` 產生（migration 0019，隨機來源是 `gen_random_uuid()`），有唯一約束。
  送出提交、`/api/submissions` 與各列表都只給 `ref`；`id` 只在伺服器內部與教師的工作台使用。
- 作業頁顯示每題計分那次提交的得分（通過比例 × 該題配分，算法見「成績與提交紀錄」）與總分。
- 資料表：`submissions`（同時是評測佇列）、`submission_results`；migration 0012–0021（0021 是考試模式；0020 是作業的計分方式；0019 是提交代碼；0018 是課程制助教；0017 是刪除保護、密碼重設與登入限制；NOTIFY trigger；0014 是 worker 的重試與租約欄位；0015–0016 是函式題與參考解驗證）。

本機開發時要評測：

```bash
npm run db:migrate                   # 在 web/
cd .. && docker compose up -d --build   # 含 go-judge 與評測 worker
```

改了 schema 或升級套件後，在 `web/` 執行 `npm run test:e2e`（不會碰開發資料庫）。

---

## 12. 速查表

| 想做的事 | 用什麼 |
| --- | --- |
| 新增頁面 | `app/xxx/page.tsx` |
| 共用外框 | `layout.tsx` |
| 動態網址 | `[id]` 資料夾 + `await props.params` |
| 互動元件 | `"use client"` |
| 新增資料表／欄位 | 改 `src/db/schema.ts` → `db:generate` → `db:migrate` |
| 查 DB | `db.select().from(table).where(...)` |
| 寫 DB | `db.insert()` / `db.update()` / `db.delete()` / `db.transaction()` |
| 讀資料 | Server Component 中 `await` + `<Suspense>` |
| 快取資料 | `"use cache"` + `cacheLife` + `cacheTag` |
| 表單送出 / 改資料 | Server Action（`"use server"`） |
| 改完資料更新畫面 | `updateTag` / `revalidatePath` / `refresh` |
| 對外 API | `route.ts` |
| 請求前攔截 | `proxy.ts` |
| 載入 / 錯誤 / 404 | `loading.tsx` / `error.tsx` / `not-found.tsx` |
| 導頁 | `<Link>`、`redirect()`、`useRouter()` |

## 延伸閱讀

- Next.js 本機文件：`node_modules/next/dist/docs/01-app/01-getting-started/`（與本專案版本一致）
- Next.js 線上文件：<https://nextjs.org/docs>
- Drizzle ORM：<https://orm.drizzle.team/docs/overview>
- go-judge：[`../go-judge/README.md`](../go-judge/README.md)
