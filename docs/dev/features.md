# 功能實作筆記

「使用與功能」寫給教師與助教，只說怎麼用、會看到什麼。這頁收的是那些頁面背後的實作：程式在哪、資料怎麼存、
為什麼這樣設計。段落順序和「使用與功能」的頁面相同。

## 系統組成

| 目錄 | 內容 |
|--|--|
| `web/` | Next.js 網站：學生端、管理後台、「測試」API |
| `worker/` | Rust 評測 worker，以 `submissions` 表當佇列，在 go-judge sandbox 裡編譯與執行 |
| `e2e/` | 端對端測試 |
| `verification/` | 關鍵邏輯的 Z3 檢查 |
| `scripts/` | 部署、備份、清空資料、解除安裝的腳本 |
| `docs/` | 這份文件（VitePress） |
| `compose.yaml` | 開發環境：PostgreSQL、Mailpit、go-judge、worker |

```
瀏覽器 ──提交──▶ Next.js ──INSERT submissions (PENDING)──▶ PostgreSQL
                                     trigger: NOTIFY submissions │
                                      worker: LISTEN + SKIP LOCKED ◀┘
                                                   │  POST /run（編譯一次，逐筆測資執行）
                                                   ▼
                                            go-judge（Docker，GCC、Python）
```

## 帳號與登入

- 登入的 TUI 視窗：`src/app/(tui)/tui-login.tsx`。舊的 `/login` 會轉址到 `/`（`next.config.ts` 的 `redirects`，保留 `?joined=1` 等參數）；
  未登入存取後台也會導回 `/`。
- 登入／登出的 Server Action 在 `src/app/actions/auth.ts`。帳號唯一性用 `lower(account)` 的唯一索引，學生帳號一律存成大寫。
- Session：httpOnly cookie 存放簽章過的 JWT（`userId`、`users.session_version` 與這次登入的 `sid`，7 天有效）。
  改密碼時 `session_version` +1，舊的 session 全部失效。正式環境 cookie 加上 `Secure`，所以一定要走 HTTPS。
- 登出時把 `sid` 記進 `revoked_sessions`（migration 0022），每個請求都會檢查；紀錄在 token 本來就會過期時清掉。
- 閒置自動登出：`src/components/idle-logout.tsx`。同一瀏覽器的分頁透過 `localStorage` 共用計時。判斷在瀏覽器，
  直接關掉瀏覽器時 session 會留到 7 天到期。
- 登入限制：`src/lib/throttle.ts`。登入過的瀏覽器有 `device` cookie，另外計數。目前沒有依 IP 的限制
  （Nginx 另有流量限制，見[部署](/deploy/install#nginx)）。
- 忘記密碼的資格看 `users.email_verified`（透過邀請連結註冊或認領時設為 true）。
- 取得目前使用者：`await getCurrentUser()`（`@/lib/auth`），會讀 cookie，所以要放在 `<Suspense>` 內。
- 密碼以 Node 內建 scrypt 雜湊（`src/lib/password.ts`）。
- 帳號搜尋：`src/app/dashboard/accounts/account-search.tsx`，在瀏覽器篩選，列表仍是全部帳號；比對前做 NFKC 正規化與轉小寫。
- 用指令建立帳號、重設密碼（在 `web/` 執行，正式環境前面加 `sudo -u oj -H`）：

  ```bash
  npm run user:create -- <account> [student|teacher]
  npm run user:password -- <account>
  ```

## 權限

- 判斷都在 `src/lib/auth.ts`；每個頁面與 Server Action 各自檢查。`e2e/permissions.test.mjs` 逐一測試，新增的 action 沒有歸類時測試會失敗。
- 助教是 `course_members.role = 'ta'`，只在那門課有效；練習提交是 `submissions.practice`。
- 合併前的 migration 0018 把舊的全域助教轉成一般帳號，**沒有**自動指派到任何課程。

## 學生註冊

- 邀請名單存在 `course_invitations`；邀請連結是 `/join/<token>`，驗證信的連結是 `/join/verify/<token>`。
- CSV 範本：`public/templates/invite-list.csv`。
- 資料庫只存 token 的 SHA-256。開啟驗證連結不會改變任何資料，要送出表單才生效（避免信箱的連結掃描器自動觸發）。
  學號一律轉成大寫；寄信失敗時保留名單、只清掉 token。
- 開發時信件由 Mailpit 攔截，不會真的寄出，在 <http://localhost:8025> 查看（`docker compose up -d` 會一起啟動）。

## 學生端

- 登入後的頁面在 `src/app/(app)/`，共用可收合的側邊欄。資料查詢與權限在 `src/lib/student.ts`。
- 網址：總覽 `/courses`、課程 `/courses/<id>`、作業 `/courses/<id>/assignments/<id>`、題目 `/problems`、`/problems/<id>`。
- 外觀：`<head>` 裡的一小段 script 在畫面畫出來前就加上 `dark` class，深色頁面不會先閃一下白色
  （`src/lib/theme.ts`、`src/components/theme-toggle.tsx`）。選擇存在 `localStorage`。樣式的 `dark:` 看的是這個 class，
  不是 `prefers-color-scheme`（`globals.css` 的 `@custom-variant dark`）。深色時 `globals.css` 把 zinc 最暗的幾階調亮、飽和度調低。
- 字型：英文 New Computer Modern、中文 Noto Serif TC、程式碼 JetBrains Mono，都由本站提供。設定與授權見 `src/fonts/`，字型堆疊在 `globals.css`。
- 錯誤頁：`src/components/error-view.tsx`，各區的 `error.tsx` 與 `global-error.tsx`。
- 題目的可見範圍：`src/lib/problems.ts`；看不到的題目與不存在的題目一樣回 404，避免被猜出題號。
- Markdown：`src/components/markdown.tsx`（GFM、KaTeX；原始 HTML 不執行）。
- 編輯器：CodeMirror 6，`src/app/(app)/problems/[id]/editor-panel.tsx`，只在瀏覽器載入（`next/dynamic` + `ssr: false`）。
  各語言的範本在 `src/lib/languages.ts`。Python 沒有語法上色（沒有安裝 `@codemirror/lang-python`）。
- 草稿依「帳號 × 題目 × 題型 × 語言」存在 `localStorage`；登出、閒置自動登出、每次出現登入畫面時全部清掉
  （`clearDrafts`，`src/lib/draft-key.ts`）。
- 可拖曳的分隔線：`src/components/split.tsx`，比例存在瀏覽器。

## 題目管理

- 後台在 `src/app/dashboard/problems/`；工作台在 `src/app/(workbench)/`，所以不繼承 `dashboard/layout.tsx` 的標題與分頁列。
- 題目狀態（驚嘆號的原因）：`src/app/dashboard/problems/status.ts`。列表的搜尋與篩選放在網址（`?q=…&show=issues|unused|used`）。
- 上限：`src/app/dashboard/problems/constants.ts`。為了上傳測資，`next.config.ts` 把 Server Action 的 `bodySizeLimit` 調為 8 MB。
  測資存在資料庫，日後需要更大的檔案時再改成磁碟或物件儲存。
- 新增測資時先鎖住題目再計數，同時新增也不會超過上限或排到同一個位置。
- 函式題的多語言存在 `problem_languages`（合併前的 migration 0025）；語言判斷在 `src/lib/problem-languages.ts`。

## 作業與考試

- 後台：`/dashboard/courses/<id>/assignments`、`/dashboard/courses/<id>/assignments/<assignmentId>`。
- 考試的預設長度是 `EXAM_DEFAULT_MINUTES`；快開始的考試要按兩次才建立：`use-exam-confirm.ts`。
- 時間以台灣時間輸入與顯示，資料庫存 UTC（`src/lib/assignments.ts` 的 `toTaipeiInput`／`parseTaipeiInput`）。狀態由資料庫的 `now()` 判斷。
- 計分方式：`assignments.scoring`（合併前的 migration 0020）。可用語言：`assignments.languages`（0024），`submitSolution` 也會擋；
  資料庫另有 check：至少一種、只能是已知語言。
- 語言檢查都在作業列的鎖之下（編輯取 `FOR UPDATE`、加題取 `FOR SHARE`），同時修改不會漏掉。
- 刪除：`src/lib/deletion.ts`。資料庫的外鍵是 `ON DELETE RESTRICT`（0017）：提交不會被連帶刪掉，只有刪除動作會在同一個交易裡**明確**先刪提交。
  刪除時先鎖住那一列：同時送出的提交會等刪除結束，然後因外鍵失敗；正在評測的提交刪掉後，worker 寫不回結果（找不到那一列）。

## 考試模式

- 限制的判斷：`src/lib/exam.ts`。
- 公布成績：`assignments.results_released_at`。合併前的 migration 0021 把當時已結束的考試設為已公布。
- 只有最後一次登入有效：每次登入記在 `users.active_session`。
- 考場 IP 取自 Nginx 設定的 `X-Real-IP`（見[部署的 Nginx 設定](/deploy/install#nginx)）；沒有經過 Nginx 時取不到 IP，有設定考場 IP 的考試一律擋下。

## 提交與評測

- 評測由 Rust worker 透過 go-judge 進行（見[評測 worker](./worker)）；網站只把提交放進佇列與顯示結果。
- 題目頁的「提交到」可用 `?a=<作業 id>` 預先選好。
- 「測試」是 `POST /api/test`，由網站直接呼叫 go-judge（`src/lib/sample-test.ts`），所以網站伺服器要連得到 go-judge。
  只載入範例，不碰隱藏測資，不回傳程式的輸出（函式題的 Judge main 和學生程式編譯成同一個程式，裡面的常數印得出來）。
  Judge main 經由 pipe 送進編譯器，學生程式編譯時讀不到它。
- 編譯參數與比對規則在網站和 worker 各有一份，改 `worker/src/judge.rs` 時要一起改；`e2e/test-run.test.mjs` 會拿同一批程式比對兩邊的結果。
- 同時測試的上限與排隊：`src/lib/test-slots.ts`（每個網站的 process 同時最多 4 個，其餘排隊最多 15 秒；每人一次一個、間隔 2 秒）。
- 得分顯示：`src/lib/scoring.ts`。`submissions.score`（通過比例，無條件捨去）只留給 worker 與系統內部，畫面不顯示。
- 提交代碼：畫面與網址一律用 `submissions.ref`，不用流水號 `id`（`id` 會透露全系統提交量與先後順序）。由資料庫的 `gen_submission_ref()` 產生
  （隨機來源是 `gen_random_uuid()`），有唯一約束；格式與解析在 `src/lib/submission-ref.ts`。`/api/submissions` 與各列表都只給 `ref`；
  `id` 只在伺服器內部與教師的工作台使用。
- 按「提交」不直接送出：編輯器把這次按鍵（隨機 key、程式碼、目標）存進 localStorage（`src/lib/pending-submissions.ts`），
  根版面的 `src/components/pending-submissions.tsx` 在每個分頁、每一頁送出，沒有回應就退避重送（2 秒起，最多 30 秒），
  直到伺服器給出答案。`submitSolution` 依 key 回答：同一個 key 永遠拿到第一次的答案（`submit_keys`），
  所以重送、多個分頁同時送都只會有一筆，拒絕也不會事後變成接受。等待中編輯器顯示「恢復後會自動送出，不用再按提交」，
  其他頁面的下方也有提示；超過 6 小時沒送出就放棄並告知（伺服器保留 key 一天）。設計由 `verification/Outage.tla` 檢查。
- 資料表：`submissions`（同時是評測佇列）、`submission_results`、`submit_keys`。現在的結構在 `web/drizzle/0000_baseline.sql`，合併前各次修改的原因見 git 歷史。
- 本機開發時要評測：

  ```bash
  npm run db:migrate                      # 在 web/
  cd .. && docker compose up -d --build   # 含 go-judge 與評測 worker
  ```

  改了 schema 或升級套件後，在 `web/` 執行 `npm run test:e2e`（不會碰開發資料庫）。

## 成績與提交紀錄

- 計分在 `src/lib/grades.ts`（`pointsFor`、`countedRule`），學生作業頁的「我的得分」用同一套。
- 從 `submission_results` 逐筆計算，**不用** `submissions.score`（那是無條件捨去的百分比，1/3 會變成 33）。
- 網址：成績 `…/<assignmentId>/grades`、提交紀錄 `…/<assignmentId>/submissions`、CSV `…/grades.csv`。
- CSV 以 `= + - @` 開頭的文字前面加 `'`，避免被試算表當成公式。

## 系統公告

- 資料表 `announcements`：`starts_at`、`ends_at`（NULL 為不結束）與 `pinned`，`CHECK` 結束晚於開始。
  發布者的帳號刪除時 `created_by` 變成 NULL，公告保留。
- 顯示中的判斷與排序在 `src/lib/announcements.ts`（`getVisibleAnnouncements`），以資料庫的 `now()` 為準，不需要排程。
- 後台：`src/app/dashboard/announcements/`；總覽的區塊：`src/app/(app)/announcement-board.tsx`；首頁選單：`src/app/(tui)/page.tsx`。

## 系統監控

- 後台：`src/app/dashboard/monitor/`。
- worker：以 `pg_stat_activity` 中 `LISTEN "submissions"` 的連線判斷，代表「連著資料庫」，不代表一定 Judge 得動。
  網站與 worker 用不同的資料庫帳號時，網站的帳號需要 `pg_monitor`。
- go-judge：由網站伺服器呼叫 `/version`；網站與 worker 用的網址可能不同（`GO_JUDGE_URL`）。
- 佇列：worker 或 go-judge 掛掉時一律「停擺」；超過 30 秒沒人處理、租約過期時紅燈；等待超過 2 分鐘黃燈。
- 資料庫停機時：這一頁不丟錯誤，改顯示「資料庫無法連線」與處理指令，並繼續每 5 秒重試（`isDatabaseUnavailable`，`src/db/errors.ts`）。
  這時無法確認是誰在看（身分在資料庫裡），所以只要有有效的 session cookie 就顯示，而且只顯示這件事。
- 其他頁面在停機時：根版面不碰資料庫（`IdleLogoutGate` 只讀 cookie）；側欄、考試橫幅、後台分頁在資料庫連不上時改顯示空的
  （`unlessDatabaseDown`），頁面本身的錯誤頁說明是資料庫的問題（問 `GET /api/health`，結果共用 2 秒）並自動重試。
  題目頁的提交紀錄更新失敗時會顯示「無法更新」。
