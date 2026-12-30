# 功能實作筆記

「使用與功能」寫給教師與助教；這頁寫背後的做法和原因。程式都在 `web/`。

| 目錄 | 內容 |
|--|--|
| `web/` | Next.js 網站與「測試」API |
| `worker/` | Rust 評測 worker |
| `tikz/` | 把題目裡的 TikZ 畫成圖 |
| `e2e/`、`verification/` | 端對端測試、形式化驗證 |
| `scripts/` | 安裝、部署、備份、解除安裝 |

## 帳號與登入

- Session 是簽章過的 JWT，放在 httpOnly cookie，7 天有效。JWT 收不回來，所以登出時把 `sid` 記進 `revoked_sessions`，改密碼時 `session_version` 加一，**每個請求都查**。
- 登入限制（`src/lib/throttle.ts`）依帳號計次，登入過的瀏覽器另外計：別人猜密碼時，本人在常用的瀏覽器仍然登得進去。
- 閒置登出由瀏覽器計時（`src/components/idle-logout.tsx`），分頁共用 `localStorage`。考試中不登出，免得草稿被清掉。
- 草稿依「帳號 × 題目 × 語言」存在 `localStorage`，登出時全部清掉：教室電腦會換人用。
- 信件裡的驗證連結打開不會改變資料，要送出表單才生效：信箱的掃描器會自動點連結。
- 新密碼的規則在 `src/lib/new-password.ts`，網站和指令共用；常見密碼的清單在 `src/lib/weak-passwords.ts`（約 3.9 萬個，出自 SecLists，加上自己補的），要加就加在 `LOCAL`。
  `install.sh` 會先用同樣的規則檢查一次，改規則時兩邊都要改。
- 用指令建帳號、重設密碼：`npm run user:create -- <帳號> [student|teacher]`、`npm run user:password -- <帳號>`。

## 權限

- 判斷在 `src/lib/auth.ts`。**每個頁面和 Server Action 各自檢查**，不靠 layout 或前一頁：action 可以直接被呼叫。
- 題庫共用，助教看得到所有題目，**但他自己當學生的課，還沒開始的考試題目除外**（`src/lib/exam.ts` 的 `heldBackSql`）。考試進行中，他就是被鎖住的學生。
- 看不到的題目和不存在的一樣回 404，免得被猜出題號。

## 流量限制

在 Nginx（`scripts/templates/nginx.conf`），只算 POST。整間教室常共用一個 IP，依 IP 會互相拖累，所以登入後依帳號：

| zone | 依 | 門檻 | 用在 |
|--|--|--|--|
| `oj_signin` | IP | 每秒 10，超過的排隊 | 登入（這時還不知道是誰） |
| `oj_user` | cookie | 每秒 5，可瞬間 20 | 提交與表單 |
| `oj_test` | cookie | 每秒 2，可瞬間 10 | 「測試」，不吃提交的額度 |
| `oj_guest` | IP | 每秒 10，可瞬間 100 | 沒登入的 POST |
| `oj_ip` | IP | 每秒 100，可瞬間 400 | 總上限：cookie 可以偽造 |

**換計算單位（key）時要連 zone 名稱一起換**：否則 reload 會失敗並沿用舊設定，但 `nginx -t` 和 systemd 都說成功，只有 error log 看得到。

## 學生端

- 頁面在 `src/app/(app)/`，查詢與權限在 `src/lib/student.ts`、`src/lib/problems.ts`。
- Markdown 不執行原始 HTML（`src/components/markdown.tsx`）。
- 深色模式看 `<html>` 的 `dark` class，不是 `prefers-color-scheme`；`<head>` 的 script 在畫面出來前就加上，避免閃一下白色。
- C／C++ 參考文件是離線版（`npm run cppreference`），考試時不能連外也能查。沒裝就不顯示連結。
  檢查檔案的路徑要寫死：用變數組路徑，Turbopack 會把兩萬多個檔案都當成相依。

## 作業與考試

- 開始、截止一律用**資料庫的時間**判斷，不看學生的電腦。輸入與顯示是台灣時間，資料庫存 UTC。
- 收到提交時取一次時間，之後的檢查和 `created_at` 都用它：每步各問一次會前後不一致。成績只算 `created_at` 早於目前截止時間的。
- 開考和結束時頁面自己重抓一次，加上隨機 0–2 秒，全班才不會同一秒打進來。
- 考場 IP 取自 Nginx 設定的 `X-Real-IP`；沒經過 Nginx 時取不到，有限制 IP 的考試一律擋下。
- 考試中只有最後一次登入有效，提交紀錄也只能從考場看：否則考場外的人看得到題目名稱和程式碼。
- 「提交到」不列還沒開始的作業與考試：列出來等於說這題會考。
- 刪除與編輯都先鎖住那一列，同時送進來的提交會等它結束。

## 提交與測試

- 按「提交」先存進 `localStorage`，再由每個分頁負責送出、重送到有答案為止（`src/components/pending-submissions.tsx`）。
  伺服器依 key 回答，同一個 key 永遠是第一次的答案，所以停機時按了也不會遺失或變成兩筆。超過 6 小時就放棄並告知。
- 「測試」由網站直接呼叫 go-judge，不進佇列，只跑範例和學生的自訂測資（隨請求送來，不儲存）。
  **函式題不回傳完整輸出**：程式和 Judge main 在一起，可能把它印出來，所以自訂測資一定要有預期輸出，只回第一個不同處。
- 「測試」的名額和排隊在 `src/lib/test-slots.ts`，永遠留一個位置給評測（[原因](./testing#測試和評測共用-go-judge)）。
- 測資存在資料庫，上傳上限 8 MB（`next.config.ts` 的 `bodySizeLimit`），批次匯入因此分批送，每批全有或全無；需要更大時再改成檔案。

## 成績

- `src/lib/grades.ts`，學生頁和老師的成績表用同一套。作業算最高分，考試算最後一次。
- CSV 裡 `= + - @` 開頭的文字前面加 `'`，避免被試算表當成公式執行。

## 系統監控

- 考試當天要靠這一頁，所以**資料庫停了也要顯示得出來**：改顯示原因和處理指令，並繼續重試。更新前先問 `/api/health`，連不上就不重抓，否則瀏覽器會換成離線頁、回不來。
- worker 沒有登記機制，用 `pg_stat_activity` 裡 `LISTEN "submissions"` 的連線判斷。網站和 worker 用不同的資料庫帳號時，需要 `pg_monitor`。
- 「可疑的提交」每個學生只列一筆，免得一個人洗版；程式碼只在伺服器檢查，不送到瀏覽器。
- 根版面不碰資料庫，停機時其他頁面才顯示得出錯誤頁。
