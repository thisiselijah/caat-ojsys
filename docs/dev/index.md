# 開發環境

## 網站

需要 Node.js 22.18 以上（`web/package.json` 的 `engines`；開發與測試用 26）。指令都在 `web/` 執行：

```bash
npm install
# 先建立 .env.local，內容見下方「環境變數」
npm run dev                  # 開發模式 http://localhost:3000
npm run lint                 # ESLint
npm run build                # 正式建置
npm run start                # 執行正式建置結果
npm run cppreference         # 選用：下載 C/C++ 參考文件到 public/cppreference（約 350 MB，git 不追蹤）
```

技術棧：Next.js 16（App Router + Turbopack）、React 19、TypeScript、Tailwind CSS v4、PostgreSQL + Drizzle ORM。

**字型**（`src/fonts/`）：英文 New Computer Modern 與等寬的 JetBrains Mono 放在 repo 裡；中文的 Noto Serif TC 由 `next/font/google`
在 `npm run dev`／`npm run build` 時從 Google Fonts 下載，切成上百個 unicode-range 檔案由本站提供，頁面只下載用到的字。
所以**第一次啟動或建置時要能連上 Google Fonts**。

> 切換分支、`git pull` 之後，執行中的 `next dev` 偶爾會沿用舊的編譯結果（例如字型或樣式像是沒改）。重新啟動 `npm run dev`；
> 還是一樣就刪掉 `web/.next/dev` 再啟動。

## 環境變數

**環境變數**：放在 `web/.env.local`（已被 git 忽略）。

```bash
DATABASE_URL=postgres://oj:oj@localhost:5432/oj
GO_JUDGE_URL=http://localhost:5050
SESSION_SECRET=...              # 登入 cookie 的簽章金鑰，用 `openssl rand -hex 32` 產生（至少 32 字元）
APP_URL=http://localhost:3000   # 信件中連結的網址前綴（正式環境填對外網址）
SMTP_URL=smtp://localhost:1025  # 寄信伺服器；開發時指向 Mailpit
MAIL_FROM="CAAT OJ <no-reply@caat-oj.local>"
STUDENT_EMAIL_DOMAIN=...        # 學校信箱網域，驗證信寄往 <學號>@<網域>
NEXT_PUBLIC_SITE_NAME=CAAT OJ   # 只有 NEXT_PUBLIC_ 開頭的變數會送到瀏覽器
```

> `DATABASE_URL`、`SESSION_SECRET` 絕對不要加 `NEXT_PUBLIC_` 前綴。

### 資料庫連線（`src/db/index.ts`）

選填，預設值通常不用改：

| 環境變數 | 預設 | 說明 |
| --- | --- | --- |
| `DATABASE_POOL_MAX` | `10` | 網站最多同時開幾條資料庫連線。加上 worker 的（`WORKER_CONCURRENCY × 2 + 2`），合計要低於 PostgreSQL 的 `max_connections`（預設 100） |
| `DATABASE_STATEMENT_TIMEOUT_MS` | `30000` | 單一查詢最久跑多久，超過就取消、該請求回錯誤，而不是一直卡住 |

其他固定的設定：等連線最多 10 秒；交易開著超過 60 秒沒動作會被 PostgreSQL 中止（放掉鎖）；
連線在 `pg_stat_activity` 裡的 `application_name` 是 `caat-oj-web`。資料庫重新啟動或斷線時，壞掉的連線會記在 log，之後自動重新連線。

**系統設定頁**（`/dashboard/settings`，僅教師）可以覆寫下列環境變數，存在 `system_settings` 表；欄位留空即改回使用環境變數：

| 設定 | 對應環境變數 |
| --- | --- |
| 網站網址 | `APP_URL` |
| 學校信箱網域 | `STUDENT_EMAIL_DOMAIN` |
| SMTP 主機／連接埠／TLS／帳號／密碼 | `SMTP_URL`（拆成各欄位） |
| 寄件者 | `MAIL_FROM` |
| go-judge 網址 | `GO_JUDGE_URL` |

程式中一律用 `getSettings()`（`@/lib/settings`）讀取，不要直接讀 `process.env`。它每次都查 DB、刻意不快取（見 [Next.js 快速複習的「快取」](./nextjs#cache)）。
`DATABASE_URL`、`SESSION_SECRET` 刻意不開放在網頁修改：前者是讀設定本身的前提，後者外流就能偽造任何人的登入。
