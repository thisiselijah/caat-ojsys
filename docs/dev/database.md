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

資料表用 TypeScript 定義在 `src/db/schema.ts`，型別由 Drizzle 自動推導，給其他檔案使用：

```ts
import { problems, submissions, verdictEnum } from "@/db/schema";

export type Problem = typeof problems.$inferSelect;
export type NewSubmission = typeof submissions.$inferInsert;
export type Verdict = (typeof verdictEnum.enumValues)[number];
```

目前每張表的欄位、限制、index、trigger 與刪除時的連帶，見[資料表設計](./schema)。

> 測資目前存在資料庫。若要支援很大的測資（數 MB 以上），改成 DB 只存檔案路徑，實際檔案放在磁碟或物件儲存，再交給 go-judge 讀取。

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

### Baseline：舊的 migration 已合併

`drizzle/0000_baseline.sql` 是整個 schema，取代了舊的 0000–0025、之後的兩個（公告、`testcases.group_name` 與 `name`），
以及第一版 baseline 之後的 `0001_submit_keys`。原始檔案在 git 歷史裡（`git log -- web/drizzle`）；文件裡提到的 migration 0001–0025 是合併前的編號。
用舊 migration 建出來的資料庫升級後，和全新建立的結構完全相同（用 `pg_dump --schema-only` 逐行比對過）。

- Drizzle 只看時間戳記：資料庫裡最後一筆 migration 的時間早於檔案的，才會執行那個檔案。baseline 沿用 `0001_submit_keys`
  的時間戳記（`1797012660666`），所以跑過它的資料庫（`6d45515` 之後部署的，包括 v0.1.0 起的每一版）**不用任何處理**：
  `db:migrate` 直接略過。這些資料庫的紀錄還是舊的兩筆，不影響。
- 更舊的資料庫（停在第一版 baseline、公告 migration、0025 或更早）直接跑 `db:migrate` 的話，會在既有的表上重建而失敗
  （整批回復，資料庫不變）。`scripts/deploy.sh` 只支援目前的 baseline：遇到這種資料庫，在停網站之前就停下來，網站和資料庫都不動。
  先部署 v0.1.1（它的 `deploy.sh` 會把資料庫升上來），再部署新版。
- 本機的開發資料庫不經過 `deploy.sh`：如果是舊 migration 建的，切到 v0.1.1 跑一次 `npm run db:migrate`（停在第一版 baseline 的）再切回來，
  或照[匯入其他資料庫](./index#匯入其他資料庫)換成新的備份，或備份後用 `docker compose down -v` 重建。
- 函式與 trigger（`gen_submission_ref`、`bump_*_revision`、`notify_submission_pending`）不在 `schema.ts` 裡，
  `db:generate` 不會產生它們。要改的話在新的 migration 裡手寫。
- 之後的 migration 從 `0001` 接著編號。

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
