# 評測 worker（Rust）

從 `submissions` 領取提交，送進 [go-judge](https://github.com/criyle/go-judge) 沙箱編譯、執行，比對輸出後寫回資料庫。

```
瀏覽器 ─▶ Next.js ─INSERT (PENDING)─▶ PostgreSQL ─NOTIFY─▶ worker ─POST /run─▶ go-judge
```

- **佇列就是 `submissions` 表**（`FOR UPDATE SKIP LOCKED`，另有 5 秒輪詢）：提交和佇列在同一個交易裡，不會有「存了卻沒排到」，也不用多維護一個服務。
- **一台 go-judge 只開一個 worker**：時間花在 go-judge 的 CPU，多開不會更快。要同時評更多份就調 `WORKER_CONCURRENCY`。

## 執行

```bash
docker compose up -d --build && docker compose logs -f worker   # repo 根目錄

# 開發 worker 時改用 cargo（macOS 或 Linux）
docker compose stop worker        # 否則容器裡的也會搶著評
cd worker && cp .env.example .env && cargo run
```

## 判定

每筆測資都跑，才算得出部分分數；存進 `submissions.score` 的分數 = 通過筆數 ÷ 總筆數。成績不用它，由網站從逐筆結果計算（`web/src/lib/scoring.ts`），子題也在那裡處理。總結果是第一個失敗的結果，全過才是 AC。比對時忽略行尾空白與檔尾空行。

- **TLE 看 CPU 時間**，不看實際時間：主機忙時不會誤判。實際時間的上限是 3 倍再加 1 秒。
- OLE 只看 stdout；上限是正確答案的 2 倍加 1 MB。
- **SE 是系統的錯**，不是學生的，也不計分。原因只寫在 worker 的 log，學生看到通用訊息。沙箱的 `Internal Error` 一律不算學生的。
- 編譯指令在 `src/judge.rs`。網站的「測試」（`web/src/lib/sample-test.ts`）有一份一樣的，**要一起改**；`e2e/test-run.test.mjs` 會比對兩邊。

## 函式題

學生只交函式，和該語言的 Judge main 一起編譯。原則是**不讓學生讀到 Judge main**：

- C／C++：Judge main 由另一個沙箱經 pipe 送進編譯器，不以檔案出現，所以 `#include`、`.incbin` 都讀不到。
- 編譯失敗的訊息會引用 Judge main，不能直接給學生：先單獨編譯學生的程式。單獨也失敗就顯示那次的訊息；單獨成功時，題目驗證過判 CE，沒驗證過判 SE（可能是 Judge main 的錯）。
- 擋不了的：C／C++ 編進執行檔的常數，以及 Python 的整個 Judge main（執行時必須在同一個資料夾）。所以 **Judge main 不要放答案**。

## 參考解驗證

工作台的「執行驗證」就是一筆 `check_revision` 有值的提交，走同一個佇列和限制，這樣驗到的就是學生會遇到的。函式題每種語言各驗一次。
題目、測資或限制一改，trigger 就讓 `problems.judge_revision` 加一，舊的驗證失效。輸出（`actual_output`）只有驗證時才存。

## 佇列的順序

等最久的先評，但每份提交加上一段罰時（`db.rs` 的 `claim`）：

> 排序時間 = 提交時間 + min(**600 秒**, **5** × 最近 30 分鐘用掉的評測秒數 + **60 秒** × 自己排在前面的份數)

- 為什麼不是先進先出：一個人連交很慢的程式，會拖住所有人。
- 為什麼有上限：沒有的話，用量大的人可能永遠等不到。
- SE 不算用量。用 SQL 設回 `PENDING` 重評的，排在所有新提交後面。

順序只決定誰先評，而已經開始評的不會中斷：沒人排隊時，一個人就能占滿所有位置。所以還限制**同時評幾筆**（n 個位置）：

| 最近 30 分鐘的用量 | 一個人 | 合計 |
|---|---|---|
| 不到 120 秒 | 1 筆；開始後還有空位時可以更多，最多 n − 1 | 不限 |
| 120 秒以上 | 1 筆 | 最多 n − 1，留一個給其他人 |

- 為什麼不固定 1 筆：題目慢、主機又閒時，學生會白等自己的前一筆。
- 為什麼要限制合計：搗亂的人和位置一樣多時，每人 1 筆也能占滿。
- **沒有涵蓋**：用量要先累積到 120 秒才會生效；只有 1 個位置時沒得保留。
- 老師的「執行驗證」不受限。同一個 worker 一次只領取一筆（`CLAIMING`），否則同時領取的兩筆看不到彼此。

## 等待而不計算的程式

程式一開始就有全部的輸入，沒有東西好等；`sleep` 只會佔住評測。分三層：

1. **沙箱不給等**（`go-judge-seccomp.yaml`）：`sleep()` 立刻返回，Python 的 `time.sleep()` 變成 RE。
   `nanosleep`、`epoll_pwait` 是 go-judge 自己要用，`futex` 是正常程式要用，擋不得，留給第 2 層。
2. **等待額度**（`judge.rs` 的 `idle`、`idle_budget`）：各筆測資的「實際時間 − CPU 時間 − 主機排隊時間 − 50 ms」加起來，達到時間限制 × 2 + 1 秒就停，剩下的記 TLE。
   - 用累計的，因為只看單筆的話，睡到快超時才醒就抓不到。
   - 扣掉主機排隊時間（`host.rs`，讀 `/proc/schedstat` 與 steal）：主機忙時寧可放過，也不冤枉學生。
   - 所以 worker 要和 go-judge 在**同一台主機**。macOS 讀不到，會寫一行警告並當成不忙。
3. **提醒老師**（`web/src/lib/suspicious-calls.ts`）：標出用了等待、開新程式、連網路等呼叫的提交。只是提示，不影響成績：看得出來的不一定有害，有害的也不一定看得出來。

一直計算到超時的程式不在此列：乖學生也會寫出來，只能靠時間限制和佇列的順序。

## 容錯

原則：**系統的問題不算學生的次數，學生的程式造成的才算**；算滿 3 次判 SE，否則會弄壞沙箱的提交會無限重試。

| 狀況 | 行為 |
|---|---|
| go-judge 或資料庫停機 | 不領取新的；評到一半的放回佇列，或把結果留著等資料庫回來寫入。不計次數 |
| 沙箱正常，這一筆卻失敗；或評測途中 go-judge 斷線 | 計一次，5 秒、20 秒後重試 |
| worker 當掉 | 租約 60 秒到期後重評，計一次 |
| SIGTERM | 立刻放回佇列，不計次數 |

每次領取都有新的 `lease_token`，失去租約的 worker 寫不回結果。停機多久都不會搶走還在評的提交（[證明](./testing#提交與評測)）。

## 設定

| 環境變數 | 預設 | 說明 |
|---|---|---|
| `DATABASE_URL` | 必填 | 與網站同一個資料庫；compose 用 `WORKER_DATABASE_URL` 覆蓋 |
| `GO_JUDGE_URL` | `http://localhost:5050` | 後台「系統設定」的網址會覆蓋它 |
| `WORKER_CONCURRENCY` | `2`（安裝工具設 CPU 數 − 1） | 同時評幾份提交 |
| `JUDGE_PARALLELISM` | CPU 數 − 1，且不超過記憶體 GB 數 − 1 | go-judge 同時跑幾個程式，評測和「測試」合計。改了之後 `web/.env.local` 也要設一樣 |
| `RUST_LOG` | `info` | |

- **兩個數字設成一樣**：再多只是在 go-judge 裡排隊。
- **CPU 數 − 1**：留一顆給網站和資料庫，否則評測滿載時頁面會變慢（[壓力測試](./testing#壓力測試)）。
- **不超過記憶體 GB 數 − 1**：一次編譯最多用 1 GB。
- 用 compose 時，後台的 go-judge 網址留空或填 `http://go-judge:5050`。填 `localhost` 指的是 worker 自己，提交會全部停住。

## 速度與時間公平

- **預先編譯 `bits/stdc++.h`**（`go-judge.Dockerfile`）：小程式的評測時間大多花在編譯。編譯參數要和 `judge.rs` 一致，否則 GCC 不會採用，只會變慢、不會出錯。`e2e/precompiled.test.mjs` 檢查有用到，而且編出來的程式和沒用時完全相同。
- **測資留在記憶體**（`src/cases.rs`，最多 128 MB）：以 `judge_revision` 辨認版本，測資一改就重讀。

兩者都不影響學生的時間：成績只看程式執行的 CPU 時間，編譯和讀測資都不算。

**CPU 時間仍不是完全公平**：同一支程式在主機忙碌時會比較久。測試機實測，純計算多約 15%，大量隨機讀記憶體多約 55%，因為 CPU 快取與記憶體是共用的。所以時間限制要留餘裕，至少是參考解答的 2～3 倍。

## 維護

- 結構由網站的 migration 管理，worker 的 SQL **執行時才檢查**：改 schema 後一定要跑 e2e。升級時先 `npm run db:migrate`，再重建 worker。
- 升級 go-judge 時，用新版的 `seccomp/moby.yaml` 重做規則檔，再跑 `verification/sandbox_attacks.py`。
- 重新評測：把 `verdict` 設回 `PENDING`。
