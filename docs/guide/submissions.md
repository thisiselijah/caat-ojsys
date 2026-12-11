# 提交與評測

評測由獨立的 Rust worker（`worker/`，說明見[評測 worker](/dev/worker)）透過 go-judge 進行；網站只負責把提交放進佇列與顯示結果。

- 題目頁右側編輯器下方可選「提交到」哪份作業：課程成員（含助教）只能提交到自己課程中**進行中**的作業（未開始／已截止的會列出但不能選）；
  從作業頁點進題目時（`?a=<作業 id>`）會預先選好。教師／助教可做「練習」提交（不屬於任何作業、不計分）；驗證題目請用題目工作台。
- **測試**（題目頁的「測試」，`POST /api/test`）：只回答**範例測資對不對**。
  - 不看時間：不套用題目的時間限制、也不顯示時間；只有 10 秒 CPU／15 秒總時間的安全上限，用來中止不會結束的程式。記憶體限制照常。
  - 不算提交：不寫入資料庫、不進評測佇列、不影響分數與提交冷卻；看得到題目就能測，截止後也可以。
  - 只載入範例，不碰隱藏測資；**不回傳程式的輸出**（函式題的Judge main 和學生程式編譯成同一個程式，裡面的常數印得出來）。編譯方式和 worker 相同：Judge main 經由 pipe 送進編譯器，學生程式編譯時讀不到它。
  - 由網站直接呼叫 go-judge（`src/lib/sample-test.ts`），所以**網站伺服器要連得到 go-judge**。編譯參數與比對規則和 worker 各有一份，
    改 `worker/src/judge.rs` 時要一起改；`e2e/test-run.test.mjs` 會拿同一批程式比對兩邊的結果。
  - 每個網站程序同時最多跑 4 個測試，其餘排隊最多 15 秒；每人一次一個、間隔 2 秒（`src/lib/test-slots.ts`）。
- 限制：C11、C++17、Python 3.12（編譯與執行方式見[評測 worker](/dev/worker)），函式題只能用該題有 Judge main 的語言；程式碼 64 KB 以內；學生每 10 秒最多提交一次，同時最多 3 筆等待評測。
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
- 作業頁顯示每題計分那次提交的得分（通過比例 × 該題配分，算法見[成績與提交紀錄](./grades)）與總分。
- 資料表：`submissions`（同時是評測佇列）、`submission_results`；migration 0012–0021（0021 是考試模式；0020 是作業的計分方式；0019 是提交代碼；0018 是課程制助教；0017 是刪除保護、密碼重設與登入限制；NOTIFY trigger；0014 是 worker 的重試與租約欄位；0015–0016 是函式題與參考解驗證）。

本機開發時要評測：

```bash
npm run db:migrate                   # 在 web/
cd .. && docker compose up -d --build   # 含 go-judge 與評測 worker
```

改了 schema 或升級套件後，在 `web/` 執行 `npm run test:e2e`（不會碰開發資料庫）。
