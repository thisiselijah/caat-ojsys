# 資料表設計

目前的結構：`web/src/db/schema.ts` 定義，`web/drizzle/0000_baseline.sql` 建立（函式與 trigger 是手寫在 baseline 裡的）。
改 schema 的流程見[資料庫](./database#migration-流程)。

## 總覽

`public` schema 有 17 張表。另外 Drizzle 在 `drizzle.__drizzle_migrations` 記錄套用過的 migration。

| 用途 | 資料表 |
|--|--|
| 帳號與登入 | `users`、`password_resets`、`revoked_sessions`、`login_throttles` |
| 課程 | `courses`、`course_members`、`course_invitations` |
| 題目 | `problems`、`problem_languages`、`testcases` |
| 作業 | `assignments`、`assignment_problems` |
| 提交與評測 | `submissions`、`submission_results`、`submit_keys` |
| 其他 | `system_settings`、`announcements` |

```
users ─┬─< course_members >── courses ──< assignments ──< assignment_problems >── problems ─┬─< testcases
       │                         └──< course_invitations                    │                 └─< problem_languages
       │                                                                     │
       └─< submissions >─────────────────────────────────────────────────────┘（作業＋題目）
              └─< submission_results >── testcases
```

`A ──< B`：一筆 A 對多筆 B。題目沒有 `course_id`：同一題透過 `assignment_problems` 用在不同課程、學期，改題會影響所有用到它的地方。

## 列舉型別

| 型別 | 值 |
|--|--|
| `identity` | `student`、`teacher`。助教不是身分，是 `course_members.role` |
| `course_role` | `student`、`ta`、`teacher` |
| `language` | `c`、`cpp`、`python`、`java`（`java` 還沒開放，check 會擋） |
| `problem_mode` | `program`（交整個程式）、`function`（只交函式） |
| `assignment_kind` | `homework`、`exam` |
| `scoring_mode` | `proportional`（依通過比例）、`all_or_nothing`（全對才給分） |
| `verdict` | `PENDING` 等待、`JUDGING` 評測中；`AC`、`WA`、`TLE`、`MLE`、`OLE`、`RE`、`CE`；`SE` 系統錯誤（不是學生的錯） |

## 帳號與登入

### `users`

| 欄位 | 型別 | 說明 |
|--|--|--|
| `id` | integer PK | |
| `account` | text | 學號或帳號，unique；另有 `lower(account)` 的 unique index，大小寫不同算同一個帳號 |
| `password` | text | scrypt 雜湊（`src/lib/password.ts`） |
| `identity` | identity | 預設 `student` |
| `created_at` | timestamptz | |
| `session_version` | integer | 改密碼時加 1，之前發出的登入全部失效 |
| `email_verified` | boolean | 本人驗證過 `<帳號>@<學校網域>` 才是 true，才能用信箱重設密碼 |
| `active_session` | text | 最後一次登入的 `sid`；考試中只有這個有效（`src/lib/exam.ts`） |

### `password_resets`

一次性的重設密碼連結，只存 token 的 SHA-256。

| 欄位 | 型別 | 說明 |
|--|--|--|
| `token_hash` | text PK | |
| `user_id` | → `users`，cascade | |
| `emailed` | boolean | true = 學生自己申請、寄出；false = 教師產生 |
| `expires_at`、`created_at` | timestamptz | |

### `revoked_sessions`

登出的 session（`sid`）。登入 cookie 在到期前都有效，所以每個請求都要查這裡；token 本來就會過期時刪掉。

| 欄位 | 型別 |
|--|--|
| `sid` | text PK |
| `expires_at` | timestamptz |

### `login_throttles`

目前時間窗內的密碼嘗試次數（`src/lib/throttle.ts`）。`key` 的格式是 `user:<id>`、`device:<id>`、`change:<id>`，
或 `unknown:<帳號的 SHA-256>`。

| 欄位 | 型別 |
|--|--|
| `key` | text PK |
| `attempts` | integer |
| `started_at` | timestamptz，有 index |

## 課程

### `courses`

| 欄位 | 型別 | 說明 |
|--|--|--|
| `id` | integer PK | |
| `name_zh`、`name_en` | text | |
| `year` | integer | 學年度 |
| `semester` | smallint | 1 = 上學期、2 = 下學期（check） |
| `join_token` | text unique | 邀請連結 `/join/<token>` 的秘密部分；NULL = 連結停用 |

### `course_members`

PK 是 (`course_id`, `user_id`)，另有 `user_id` 的 index（查「這個人修哪些課」）。

| 欄位 | 型別 | 說明 |
|--|--|--|
| `user_id` | → `users`，cascade | |
| `course_id` | → `courses`，cascade | |
| `role` | course_role | 預設 `student`；`ta` 可以管理這門課 |
| `join_at` | timestamptz | |

### `course_invitations`

邀請名單。只有名單上的學號能透過邀請連結申請驗證信；驗證後加進 `course_members` 並刪掉這一列。
PK 是 (`course_id`, `account`)。

| 欄位 | 型別 | 說明 |
|--|--|--|
| `course_id` | → `courses`，cascade | |
| `account` | text | 學號（大寫）。沒有外鍵：帳號可能還不存在 |
| `role` | course_role | 加入後的角色 |
| `token_hash` | text unique | 寄出的驗證 token 的 SHA-256；NULL = 還沒申請 |
| `expires_at`、`email_sent_at`、`created_at` | timestamptz | |

## 題目

### `problems`

| 欄位 | 型別 | 說明 |
|--|--|--|
| `id` | integer PK | |
| `title` | text | |
| `description` | text | Markdown |
| `time_limit_ms` | integer | 預設 1000，> 0 |
| `memory_limit_kb` | integer | 預設 262144（256 MB），> 0 |
| `mode` | problem_mode | 預設 `program` |
| `reference_language`、`reference_code` | language、text | 完整程式題的參考解，只有教師與助教看得到；兩者都是 NULL = 還沒有。函式題的在 `problem_languages` |
| `judge_revision` | integer | 影響評測的東西一改就由 trigger 加 1，包括測資。驗證結果只對跑的那個版本有效 |
| `created_by` | → `users`，set null | 帳號刪掉時題目保留 |
| `created_at`、`updated_at` | timestamptz | |

### `problem_languages`

函式題每種語言各一列。PK 是 (`problem_id`, `language`)，`language` 只能是 `c`、`cpp`、`python`。

| 欄位 | 型別 | 說明 |
|--|--|--|
| `problem_id` | → `problems`，cascade | |
| `language` | language | |
| `starter_code` | text | 學生起始碼 |
| `driver_code` | text | Judge main，學生看不到 |
| `reference_code` | text | 參考解；NULL = 還沒有 |

### `testcases`

依 `position` 的順序評測。範例（`is_sample`）也會顯示在題目頁，其餘不公開。Index：(`problem_id`, `position`)。

| 欄位 | 型別 | 說明 |
|--|--|--|
| `id` | integer PK | |
| `problem_id` | → `problems`，cascade | |
| `position` | integer | 第幾筆 |
| `input` | text | |
| `output` | text | 答案；NULL = 還沒有，不拿來評測學生 |
| `is_sample` | boolean | 預設 false |
| `created_at` | timestamptz | |
| `group_name` | text | 還沒有功能使用 |
| `name` | text | 還沒有功能使用 |

## 作業

### `assignments`

| 欄位 | 型別 | 說明 |
|--|--|--|
| `id` | integer PK | |
| `course_id` | → `courses`，cascade | 有 index |
| `kind` | assignment_kind | 預設 `homework` |
| `title` | text | |
| `description` | text | Markdown |
| `starts_at`、`ends_at` | timestamptz | check：結束晚於開始 |
| `scoring` | scoring_mode | 預設 `proportional` |
| `languages` | language[] | 開放的語言，預設 `{c,cpp,python}`；check：至少一種、只能是這三種 |
| `results_released_at` | timestamptz | 考試：設了（而且時間已到）學生才看得到結果 |
| `allowed_ips` | text | 考試：每行一個 IP 或 CIDR；空字串 = 不限 |
| `created_by` | → `users`，set null | |
| `created_at`、`updated_at` | timestamptz | |

### `assignment_problems`

作業用到哪些題目；順序和配分屬於這個關聯，不屬於題目。PK 是 (`assignment_id`, `problem_id`)，另有 `problem_id` 的 index。

| 欄位 | 型別 | 說明 |
|--|--|--|
| `assignment_id` | → `assignments`，cascade | |
| `problem_id` | → `problems`，restrict | 還被作業用到的題目不能刪 |
| `position` | integer | 顯示順序 A、B、C… |
| `score` | integer | 配分，預設 100，>= 0 |

## 提交與評測

### `submissions`

提交，同時是評測佇列：worker 用 `FOR UPDATE SKIP LOCKED` 領取 `PENDING` 的列，trigger 在 `submissions` 頻道 NOTIFY 叫醒它。

| 欄位 | 型別 | 說明 |
|--|--|--|
| `id` | integer PK | 只在伺服器內部使用 |
| `ref` | text unique | 畫面與網址用的 8 碼代碼，預設值由 `gen_submission_ref()` 產生 |
| `user_id` | → `users`，restrict | |
| `problem_id` | → `problems`，restrict | |
| `assignment_id` | → `assignments`，restrict | NULL = 練習 |
| (`assignment_id`, `problem_id`) | → `assignment_problems`，restrict | 有提交的題目不能從作業移除 |
| `language` | language | |
| `code` | text | |
| `verdict` | verdict | 預設 `PENDING` |
| `score` | smallint | 通過比例 0–100（無條件捨去），只給 worker 與內部用，成績另外從 `submission_results` 算 |
| `time_ms`、`memory_kb` | integer | 各筆測資中的最大值 |
| `message` | text | CE 的編譯訊息、SE 的原因 |
| `practice` | boolean | 教師或助教在作業外的嘗試；check：練習一定沒有 `assignment_id` |
| `check_revision` | integer | 有值 = 題目工作台的參考解驗證，跑在那個 `judge_revision`；不當成一般提交顯示 |
| `created_at`、`judge_started_at`、`judged_at` | timestamptz | `judge_started_at` 是最近一次被領取的時間，重新排隊時保留：worker 用它讓學生輪流 |
| `attempts` | smallint | 佇列用：領取後沒跑出結果的次數，判完歸零 |
| `next_attempt_at` | timestamptz | 佇列用：重試的退避時間 |
| `lease_token`、`lease_expires_at` | uuid、timestamptz | 佇列用：每次領取一個新 token，只有持有者能延長租約、寫回結果 |

外鍵都是 restrict：有提交的帳號、題目、作業不會被連帶刪掉，刪除時由 `src/lib/deletion.ts` 在同一個交易裡明確先刪提交。

Index：

| Index | 欄位 | 用途 |
|--|--|--|
| `submissions_queue_idx` | `id`，只含 `PENDING` | worker 找下一筆 |
| `submissions_judging_idx` | `id`，只含 `JUDGING` | 系統監控 |
| `submissions_user_problem_idx` | `user_id`, `problem_id` | 某人某題的提交 |
| `submissions_assignment_idx` | `assignment_id` | 作業的提交與成績 |
| `submissions_judged_at_idx` | `judged_at` | 系統監控 |
| `submissions_check_idx` | `problem_id`, `id`，只含驗證 | 題目工作台 |
| `submissions_kept_idx` | `assignment_id`, `user_id`，只含要保留的提交 | 帳號、課程、作業列表上的計數 |

### `submission_results`

每次提交在每筆測資的結果。PK 是 (`submission_id`, `position`)。

| 欄位 | 型別 | 說明 |
|--|--|--|
| `submission_id` | → `submissions`，cascade | |
| `position` | integer | 第幾筆，從 1 開始 |
| `testcase_id` | → `testcases`，set null | 測資刪掉時變成 NULL，結果保留；有 index |
| `verdict` | verdict | 只有驗證時會是 NULL：程式正常跑完，但那筆測資沒有答案可以比 |
| `time_ms`、`memory_kb` | integer | |
| `actual_output`、`stderr` | text | 只有驗證時才存 |

### `submit_keys`

每次按「提交」得到的答案，用瀏覽器為那次按鍵產生的 key 記錄。瀏覽器會一直重送到拿到答案（資料庫或網路斷掉時），
同一個 key 的每個請求都拿到第一次的答案：同一筆提交，或同一個拒絕理由。所以一次按鍵最多一筆提交，
學生看到的「沒有送出」也一直是真的（`verification/Outage.tla`）。保留一天，每次提交時順便刪掉過期的。

| 欄位 | 型別 | 說明 |
|--|--|--|
| `key` | uuid，PK | 瀏覽器產生 |
| `user_id` | → `users`，cascade | 別人的 key 一律回「參數錯誤」 |
| `submission_id` | → `submissions`，cascade | 接受時的那筆提交 |
| `error` | text | 拒絕時告訴學生的理由 |
| `created_at` | timestamptz | 有 index，清理用 |

key 那一列和提交在同一個交易裡、而且先插入：同一個 key 同時來兩個請求時，第二個會等第一個結束，再讀它的答案。

## 其他

### `system_settings`

後台「系統設定」存的值，有一列就蓋過對應的環境變數，沒有就用環境變數。可以用的 key 在 `src/lib/settings.ts`：
`app_url`、`student_email_domain`、`mail_from`、`smtp_host`、`smtp_port`、`smtp_secure`、`smtp_user`、`smtp_password`、`go_judge_url`。

| 欄位 | 型別 |
|--|--|
| `key` | text PK |
| `value` | text |
| `updated_at` | timestamptz |
| `updated_by` | → `users`，set null |

### `announcements`

系統公告。顯示條件是 `starts_at <= now() < ends_at`（`ends_at` 是 NULL 就一直顯示），置頂的在前。

| 欄位 | 型別 | 說明 |
|--|--|--|
| `id` | integer PK | |
| `title` | text | |
| `body` | text | Markdown |
| `pinned` | boolean | |
| `starts_at` | timestamptz | 預設 now()，有 index |
| `ends_at` | timestamptz | check：NULL 或晚於 `starts_at` |
| `created_at` | timestamptz | |
| `created_by` | → `users`，set null | |

## 函式與 trigger

都是手寫在 baseline 裡的，`schema.ts` 和 `db:generate` 管不到。

| Trigger | 時機 | 做什麼 |
|--|--|--|
| `problems_bump_revision` | `problems` 更新前 | 題型、參考解、時間或記憶體限制改了，`judge_revision` 加 1 |
| `problem_languages_bump_revision` | `problem_languages` 新增、刪除、更新後 | 起始碼、Judge main、參考解改了，那一題的 `judge_revision` 加 1 |
| `testcases_bump_revision` | `testcases` 新增、刪除、更新後 | 輸入、答案、順序改了，那一題的 `judge_revision` 加 1。只改 `is_sample`、`group_name`、`name` 不會 |
| `submissions_notify_insert` | 新增 `PENDING` 的提交後 | `pg_notify('submissions', id)` 叫醒 worker |
| `submissions_notify_requeue` | 提交重新變回 `PENDING` 後 | 同上 |

`gen_submission_ref()` 是 `submissions.ref` 的預設值：從 `23456789ABCDEFGHJKMNPQRSTVWXYZ` 隨機取 8 個字元，
隨機來源是 `gen_random_uuid()`，遇到重複就重抽。

## 刪除時會怎樣

| 刪除 | 連帶 |
|--|--|
| 帳號 | 修課資料、重設密碼連結、提交的 key 一起刪；題目、作業、公告、設定的建立者變成 NULL；有提交就擋下 |
| 課程 | 作業、成員、邀請名單一起刪；作業有提交就擋下 |
| 作業 | 作業的題目關聯一起刪；有提交就擋下 |
| 題目 | 測資、各語言程式一起刪；被作業用到或有提交就擋下 |
| 測資 | 提交結果保留，`testcase_id` 變成 NULL |
| 提交 | 每筆測資的結果、它的 key 一起刪 |

「擋下」是資料庫的 restrict。後台的刪除功能會先明確刪掉提交（只有教師能刪有提交的東西），見[功能實作筆記](./features#作業與考試)。
