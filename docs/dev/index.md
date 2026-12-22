# 開發環境

## 第一次建立

需要：

- Git 與 Docker（Mac 用 Docker Desktop 或 OrbStack；Windows 用 Docker Desktop 加 WSL 2，repo 放在 WSL 的 Ubuntu 裡、指令也在那裡執行）。
- Node.js 22.18 以上（`web/package.json` 的 `engines`；開發與測試用 26）。
- 選用：`cargo`（[e2e 測試](./testing)）；Java 11 以上與 z3（[形式化驗證](./testing#z3-檢查)）。

```bash
# 1. 取得原始碼：repo 是私人的，用有權限的 GitHub 帳號（例如先 gh auth login）
git clone https://github.com/thisiselijah/caat-ojsys.git
cd caat-ojsys                # go-judge submodule 不用抓，映像直接下載官方版本

# 2. 背景服務：PostgreSQL、Mailpit、go-judge、worker（第一次要建置映像，要幾分鐘）
docker compose up -d --build

# 3. 網站
cd web
npm install
# 建立 .env.local，內容見下方「環境變數」
npm run db:migrate                     # 建立資料表
npm run user:create -- <帳號> teacher  # 第一個教師帳號，密碼在提示時輸入（至少 8 個字元）
npm run dev                            # http://localhost:3000
```

- 網站寄的信都由 Mailpit 收下，不會真的寄出：<http://localhost:8025>。
- 服務都只綁在本機：PostgreSQL 5432、go-judge 5050、TikZ 5070、Mailpit 8025（網頁）與 1025（SMTP）。
  第一次 build 時 tikz 要下載約 60 MB 的 TeX Live，畫好的圖放在 `web/.tikz-cache/`（快取，可以刪），見 [tikz/README.md](https://github.com/thisiselijah/caat-ojsys/blob/main/tikz/README.md)。
- 想沿用別處的資料（題目、帳號），照[匯入其他資料庫](#匯入其他資料庫)做，不用 `user:create`。
- 之後每次開發只要 `npm run dev`：背景服務設成 `restart: unless-stopped`，Docker 啟動時會跟著啟動。
  `git pull` 帶來新的 migration（`web/drizzle/`）時，先跑一次 `npm run db:migrate`。

## 網站

指令都在 `web/` 執行：

```bash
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

### 資料庫連線（`src/db/index.ts`）與「測試」的上限

選填，預設值通常不用改：

| 環境變數 | 預設 | 說明 |
| --- | --- | --- |
| `DATABASE_POOL_MAX` | `10` | 網站最多同時開幾條資料庫連線。加上 worker 的（`WORKER_CONCURRENCY × 2 + 2`），合計要低於 PostgreSQL 的 `max_connections`（預設 100） |
| `JUDGE_PARALLELISM` | 這台主機的 CPU 數 − 1（受記憶體限制） | go-judge 同時跑幾個程式；「測試」最多用其中的「這個數 − 1」。go-judge 在另一台主機，或 `.env` 改過同名的設定時，網站（`web/.env.local`）也要設成一樣 |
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

## 匯入其他資料庫

把另一份 caat-ojsys 的資料（`scripts/export.sh` 匯出的檔案，見[備份與還原](/deploy/operations#備份與還原)）匯入開發環境，
**蓋掉**現在的開發資料庫。在 repo 根目錄執行：

```bash
# 0.（選用）先備份現在的開發資料庫
docker compose exec -T db sh -c 'pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Fc' > ~/caat-oj-dev-before-import.dump

# 1. 停掉 npm run dev（Ctrl+C）和 worker
docker compose stop worker

# 2. 刪掉資料庫，建一個空的
docker compose exec -T db sh -c 'dropdb -U "$POSTGRES_USER" --force "$POSTGRES_DB" && createdb -U "$POSTGRES_USER" "$POSTGRES_DB"'

# 3. 匯入
docker compose exec -T db sh -c 'pg_restore -U "$POSTGRES_USER" -d "$POSTGRES_DB" --no-owner --single-transaction' < <匯出檔>.dump

# 4. 補上匯出檔之後新增的 migration，再啟動
(cd web && npm run db:migrate)
docker compose start worker
cd web && npm run dev
```

- `--sql` 匯出的 SQL 檔，第 3 步改用 `psql`：
  `docker compose exec -T db sh -c 'psql -X -v ON_ERROR_STOP=1 --single-transaction -U "$POSTGRES_USER" -d "$POSTGRES_DB"' < <檔案>.sql`。
- **先刪再建**，而不是直接 `pg_restore --clean`：`--clean` 只刪匯出檔裡有的東西。開發資料庫比匯出檔新時，較新的 migration 建的表會留著，
  匯入的 migration 紀錄卻說它們還沒跑過，第 4 步就會在已經存在的表上重建而失敗。
- 版本：匯出檔比程式舊沒關係，第 4 步會補齊；比程式新（有程式還不認得的 migration）就先 `git pull`。
  正式主機和開發環境都是 PostgreSQL 17，彼此的匯出檔可以直接用。
- **匯入的是整個系統**：帳號和密碼換成匯出檔裡的（用那邊的帳號登入，不用 `user:create`），[系統設定](#環境變數)也是。
  從正式主機匯入時，先用教師帳號到 `/dashboard/settings` 把 SMTP、網站網址、go-judge 網址**清空**，改用 `.env.local` 的值；
  不然開發機寄的信（例如忘記密碼）會用正式的 SMTP 真的寄到學生信箱。
- 做壞了：重做第 2 步，第 3 步改匯入第 0 步的備份。
- e2e 測試不受影響：它每次都自己建一個暫時的資料庫。
