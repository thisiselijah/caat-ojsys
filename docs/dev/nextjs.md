# Next.js 快速複習

網站（`web/`）以 Next.js App Router 建置，資料存放於 PostgreSQL（透過 Drizzle ORM 存取），評測交給 [go-judge](https://github.com/criyle/go-judge) 與[評測 worker](./worker)。

這一頁是 **Next.js 快速複習**，範例以 OJ 的情境（題目、提交、評測）撰寫，用來說明寫法，**不是**專案的實際程式；實際的做法以 `web/src/` 為準。

> ⚠️ 本專案使用 **Next.js 16.4**，部分 API 與舊版（13/14）不同。官方文件已隨套件安裝在
> `node_modules/next/dist/docs/`，有疑問時以那份為準。

## 專案結構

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

## 路由與特殊檔案

App Router 中，**資料夾決定網址，特殊檔名決定用途**：

| 檔案 | 用途 |
| --- | --- |
| `page.tsx` | 該路由的頁面（有它才能被訪問） |
| `layout.tsx` | 包住子路由的共用外框，切換頁面時不會重新掛載 |
| `loading.tsx` | 自動包成 `<Suspense>` 的載入畫面 |
| `error.tsx` | 錯誤邊界（必須是 Client Component） |
| `not-found.tsx` | 呼叫 `notFound()` 時顯示 |
| `route.ts` | API 端點（不能與 `page.tsx` 放在同一層） |

### 頁面

```tsx
// src/app/problems/page.tsx
export default function ProblemsPage() {
  return <h1>題目列表</h1>;
}
```

### Layout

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

### 動態路由：`params` 是 Promise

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

### 頁面切換

```tsx
import Link from "next/link";

<Link href={`/problems/${p.id}`}>{p.title}</Link>
```

在 Client Component 中用程式導頁：`useRouter()`、`usePathname()`、`useSearchParams()`（從 `next/navigation` 匯入）。
在 Server 端導頁：`redirect("/login")`。

---

## Server Component vs Client Component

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
- 機密（DB 連線、go-judge 位址、token）只放在 Server 端。在檔案開頭 `import "server-only"`，被 Client Component 誤用時建置就會失敗。
- **Client Component 不能直接 import `@/db`**，要讀寫資料請透過 Server Component、Server Action 或 Route Handler。

## 讀取資料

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

## 快取（Cache Components） {#cache}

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

## 寫入資料：Server Actions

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
  updateTag(`problem-${id}`);   // 「快取」一節 getProblem 的快取
  updateTag("problems");        // 題目列表的快取
}
```

- `updateTag(tag)`：只能在 Server Action 用，立即失效（使用者馬上看到自己的修改）。
- `revalidateTag(tag)` / `revalidatePath(path)`：可在 Route Handler 等其他地方用。
- `refresh()`：在 Server Action 中重新整理目前頁面。

---

## API：Route Handlers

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

go-judge 預設在 `http://localhost:5050` 提供 HTTP API（`POST /run` 等，詳見 [go-judge 文件](https://github.com/criyle/go-judge)）。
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

## 載入、錯誤與 404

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

## Proxy（原 Middleware）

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

## Metadata 與樣式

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

## 狀態色 {#status-colors}

錯誤、警告、成功、進行中的顏色，只在 `src/app/globals.css` 定義一次：亮色在 `:root`、暗色在 `:root.dark`，色值取自 [Flexoki](https://stephango.com/flexoki)（MIT，偏暖、低飽和，配襯線字）。元件只寫語意名稱，**不要寫 `text-red-600 dark:text-red-400`**：暗色模式會自動切換。

| 語意 | 色系 | 用途 |
|---|---|---|
| `danger` | red | 錯誤、WA、刪除 |
| `warning` | orange | 需要注意、變慢、TLE／MLE／OLE |
| `success` | green | 完成、AC |
| `info` | blue | 進行中、Judge 中、說明標籤 |

每個語意有五種用法：

```tsx
<p className="text-danger">錯誤訊息</p>                              // 頁面上的文字
<span className="bg-warning-soft text-warning-strong">標籤</span>    // 淺底上的文字要用 -strong
<div className="border border-success-line bg-success-soft text-success-strong">提示框</div>
<span className="bg-info-solid" />                                    // 圓點、長條（上面不放字）
<button className="bg-danger-button text-white hover:bg-danger-button-hover">刪除</button>
```

要換顏色，只改 `globals.css` 那兩段，並確認文字對比至少 4.5:1。圖表和進度條的顏色（`sky`）是資料色，不是狀態色，不在這裡；TUI 頁面用自己的終端機配色。
