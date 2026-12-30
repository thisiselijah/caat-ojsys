# 資料表設計

欄位、型別、index 以 `web/src/db/schema.ts` 為準，這裡只寫關係和從程式看不出來的原因。改 schema 的流程見[資料庫](./database#migration-流程)。

```
users ─┬─< course_members >── courses ──< assignments ──< assignment_problems >── problems ─┬─< testcases >── subtasks
       │                         └──< course_invitations                    │                 └─< problem_languages
       └─< submissions >────────────────────────────────────────────────────┘（作業＋題目）
              └─< submission_results >── testcases
```

其他：`password_resets`、`revoked_sessions`、`login_throttles`（登入）、`submit_keys`（提交）、`system_settings`、`announcements`。

## 為什麼這樣設計

**帳號**

- 助教不是身分，是 `course_members.role`：只在那門課有效。
- `lower(account)` 有唯一索引：大小寫不同算同一個帳號。
- `session_version` 改密碼時加 1，讓舊的登入全部失效。`active_session` 是最後一次登入，考試中只有它有效；`last_login_at` 是那次的時間，欄位加入之前的登入是 NULL。
- 重設密碼、邀請的 token 只存 SHA-256：資料庫外流也不能直接拿來用。
- `course_invitations.account` 沒有外鍵：帳號可能還不存在。

**題目**

- 題目沒有 `course_id`，透過 `assignment_problems` 給各課程共用；**改題會影響所有用到它的地方**。順序和配分屬於作業，不屬於題目。
- `judge_revision`：影響評測的東西一改就由 trigger 加 1，驗證只對跑的那一版有效。
- `subtasks`：子題的比重和順序；`testcases.group_name` 是子題名稱，用（`problem_id`, 名稱）的外鍵對應，所以改名會連動、不會有打錯的組名。
  計分在讀取時才依目前的分組計算，提交裡不存子題得分，也不影響 `judge_revision`。
- `testcases.output` 是 NULL 代表還沒有答案，不拿來評學生。

**作業**

- `results_released_at` 可以是未來的時間：「截止時自動公布」就是把它設成截止時間，不需要排程。

**提交**

- `submissions` 同時是評測佇列（`attempts`、`next_attempt_at`、`lease_*` 只有 worker 寫），見 [worker](./worker)。
- `id` 只在伺服器內部用，畫面和網址用 `ref`：流水號會透露全系統的提交量與先後。
- `score` 是無條件捨去的百分比，只給內部用；**成績從 `submission_results` 算**，否則 1/3 會變成 33 分。
- `assignment_id` 是 NULL 代表練習；`check_revision` 有值代表參考解驗證，兩者都不算成績。
- `submit_keys` 記下每次按「提交」的答案，接受或拒絕都記，保留一天：瀏覽器重送時永遠得到同一個答案，不會變成兩筆。
- `submissions` 的 partial index 是為了 worker 和每幾秒更新的系統監控：表只會變大，不能每次整張掃。

## 函式與 trigger

手寫在 `drizzle/0000_baseline.sql`，`schema.ts` 和 `db:generate` **管不到**，要改就在新的 migration 裡手寫。

| 名稱 | 做什麼 |
|--|--|
| `*_bump_revision` | 題型、程式、限制、測資改了，`judge_revision` 加 1。只改範例標記不會 |
| `submissions_notify_*` | 新增或變回 `PENDING` 時 `NOTIFY` 叫醒 worker |
| `gen_submission_ref()` | 產生 `ref`：8 個字，不用容易看錯的字元 |

## 刪除時會怎樣

提交的外鍵都是 `restrict`：有提交的帳號、題目、作業**不會被連帶刪掉**，避免誤刪成績。
要刪時，`src/lib/deletion.ts` 在同一個交易裡明確先刪提交，只有教師能做。

| 刪除 | 連帶 |
|--|--|
| 帳號 | 修課資料、重設連結、提交的 key；題目、作業、公告的建立者變成 NULL |
| 課程 | 作業、成員、邀請名單 |
| 題目 | 測資、各語言的程式；還被作業用到就擋下 |
| 測資 | 提交的結果保留，`testcase_id` 變成 NULL |
| 提交 | 每筆測資的結果、它的 key |
