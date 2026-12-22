# 評測 worker（Rust）

把學生的提交送進 [go-judge](https://github.com/criyle/go-judge) sandbox 編譯、執行，比對輸出後把結果寫回資料庫。

```
瀏覽器 ──提交──▶ Next.js ──INSERT submissions (PENDING)──▶ PostgreSQL
                                     trigger: NOTIFY submissions │
                                      worker: LISTEN + SKIP LOCKED ◀┘
                                                   │  POST /run（編譯一次，逐筆測資執行）
                                                   ▼
                                            go-judge（Docker，GCC、Python）
```

- **佇列就是 `submissions` 表**：worker 以 `FOR UPDATE SKIP LOCKED` 領取 `PENDING`，學生輪流：最久沒被評測的學生先，各自從最舊的開始，一個人塞很多份不會擋住別人。
  新提交由資料庫 trigger 發 `NOTIFY submissions` 立即喚醒 worker，另有 5 秒輪詢作為保險。
- **一台 go-judge 只開一個 worker**，要同時評更多份就調高 `WORKER_CONCURRENCY`：worker 大多在等 go-judge，
  真正花時間的是 go-judge 主機的 CPU，多開 worker 不會更快。go-judge 自己限制同時執行的程式數（`JUDGE_PARALLELISM`），
  評測和網站的「測試」都排同一個隊伍，沒有優先順序。多個 worker 程序（例如多台 go-judge 主機各配一個）
  在一般情況下也能正確分工，但資料庫斷線時的保證沒有驗證過：worker 查詢失敗後會暫緩收回逾時的租約，
  這只在同一個程序裡有效，另一個程序可能把還在評的提交收回去重評（結果不會錯，但會重評，也可能多算一次嘗試次數）。
  見[正規驗證](./testing#z3-檢查)。
- **語言**（工具鏈裝在 `go-judge.Dockerfile` 的 sandbox image 裡，以 `python:3.12-slim-trixie` 為基底）：

  | 語言 | 編譯／檢查 | 執行 |
  |---|---|---|
  | C11 | `gcc -std=gnu11 -O2 -pipe -DONLINE_JUDGE -o main main.c -lm`（GCC 14） | `main` |
  | C++17 | `g++ -std=gnu++17 -O2 -pipe -DONLINE_JUDGE -o main main.cpp`（GCC 14） | `main` |
  | Python 3.12 | `python3.12 -m py_compile main.py`（語法錯誤判 CE） | `python3.12 -B main.py` |

  函式題只能用該題有 Judge main 的語言（`problem_languages`）；網站送出前就會擋下其他語言，
  語言在送出後才被移除時判 SE「此題不支援…」。時間與記憶體限制三種語言相同。
  網站的「測試」（`web/src/lib/sample-test.ts`）用同一套指令，改這裡要一起改。
- **判定**：每筆測資都會執行（才算得出部分分數），除非程式在等而不是在算（`sleep`、卡住：被 wall clock 砍掉、CPU 時間卻沒用完），
  這時剩下的測資不跑、記為 TLE，免得一份提交長時間佔著評測；總結果為「全部 AC 則 AC，否則第一個失敗的結果」，
  分數 = 通過筆數 ÷ 總筆數 × 100。輸出比對忽略每行行尾空白與檔尾空行。

| 結果 | 意義 |
|---|---|
| AC / WA | 通過／答案錯誤 |
| TLE / MLE / OLE | 超過時間／記憶體／輸出上限（輸出上限 = 正確答案 ×2 + 1 MB） |
| RE | 執行錯誤（非 0 結束碼、segfault 等） |
| CE | 編譯錯誤，編譯訊息存在 `submissions.message` |
| SE | 系統錯誤（題目沒有測資、sandbox 重試後仍失敗），不是學生的問題，不給分也不算 0 分 |

sandbox 的 `Internal Error`、`File Error` 一律不算學生的結果（不會變成 CE／RE）。
stderr 和編譯警告超量不影響判定；只有 **stdout** 超量才是 OLE。

## 容錯

| 狀況 | 行為 |
|---|---|
| go-judge 停機、卡住、sandbox 或 g++ 壞掉 | 不領取新提交；評到一半的放回佇列，**不計次數**，恢復後自動繼續 |
| sandbox 正常，但這筆提交仍讓評測失敗 | 等 5 秒、20 秒各重試一次；第 3 次失敗判 SE |
| 評測途中 go-judge 斷線（崩潰、被重新啟動） | 計一次（否則讓 sandbox 崩潰的提交會無限重試） |
| worker 當掉 | 租約 60 秒到期後由其他 worker 接手，計一次 |
| 評測很久 | 每 10 秒延長租約，不會被重複評測 |
| 失去租約的 worker | 中止評測，也無法寫回結果（每次領取都有新的 `lease_token`） |
| SIGTERM／Ctrl+C | 立即把提交放回佇列，不計次數 |
| worker 內部 task 崩潰 | 整個 process 以錯誤結束，由 Docker 重新啟動 |
| 資料庫停機、重新啟動、暫停 | 不領取新提交，log 只在斷線和恢復時各寫一次。評到一半的照常評完，結果和租約都留在 worker 手上，資料庫回來後 5 秒內寫回，**不計次數**（心跳持續到寫回為止） |
| 讀題目或測資時資料庫斷線 | 放回佇列，**不計次數** |
| 資料庫有回應，但結果存不進去 | 計一次（例如結果大到存不下）；只計一次 |
| 資料庫停著時啟動 worker | 照常啟動、等資料庫回來，不會一直被 Docker 重新啟動 |
| 資料庫停機期間 worker 被停掉 | 結果無法寫回，租約到期後重評，計一次（唯一會因為停機計次數的情況） |

**租約什麼時候會被接手**：清理過期租約的 task 只在這個 process 最近一個租約時間（60 秒）內沒有任何查詢失敗時才動手，
而且清理語句帶期限：資料庫暫停後才收到、晚了的語句什麼都不做。
所以停機多久都不會把還在評測的提交搶走。`verification/lease.py` 用 Z3 證明這件事，
`verification/writeback.py` 證明寫回的規則（見[測試](./testing#z3-檢查)）。

SE 的原因只寫在 worker 的 log（`docker compose logs worker`），學生只會看到通用訊息。

學生提交的輸出不會寫回資料庫；`submission_results` 只存每筆的結果、時間、記憶體（驗證例外，見下）。

## 題型

| 題型 | 提交的內容 | 編譯 |
|---|---|---|
| `program` | 完整程式 | `main.c`／`main.cpp`／`main.py` |
| `function`（C++） | 只有函式（`solution.cpp`） | 該語言的 Judge main（`main.cpp`，以 `#include "solution.cpp"` 引入），兩邊都自動引入 bits/stdc++.h 與 `namespace std` |
| `function`（C） | 只有函式（`solution.c`） | `main.c`，以 `#include "solution.c"` 引入，自動引入 stdio.h、stdlib.h、string.h、math.h、stdbool.h、stdint.h、limits.h、ctype.h；連結 `-lm` |
| `function`（Python） | 只有函式（`solution.py`） | 只對 `solution.py` 做語法檢查；執行 `python3.12 -B main.py`，Judge main 以 `from solution import *` 引入 |

每種語言的 Judge main 存在 `problem_languages`，worker 取提交語言的那一列；該語言的參考解在目前版本通過驗證，才算「已驗證」。

C／C++ 的 Judge main **不會以檔案出現在編譯學生程式的 sandbox 裡**：另一個沙箱用 `cat` 把它經由 pipe 送進 `gcc -x c -`／`g++ -x c++ -`（go-judge 的 `pipeMapping`），
所以學生程式在編譯時能讓編譯器讀的東西（`#include`、`__has_include`、`asm(".incbin")`、`/dev/stdin`）都找不到它。
這次編譯不加 `-pipe`，讓持有 Judge main 的 cc1／cc1plus 在組譯器開始前就結束。編譯成功後，Judge main 的常數和學生程式在同一個執行檔裡，這部分擋不了。

Python 沒有編譯期可以擋：Judge main（main.py）執行時必須和 solution.py 在同一個資料夾，學生程式讀得到它（和 C／C++ 的常數一樣，所以 Judge main 不要放答案）。
語法檢查只看 solution.py，訊息不會引用 Judge main；函式名稱或簽名不對會在執行時出錯，判 RE。

C／C++ 函式題編譯失敗時，編譯器的訊息會引用 Judge main，所以**不會原樣給學生**：先把學生的程式單獨編譯，

- 單獨也失敗：CE，顯示那次的訊息（sandbox 裡沒有 Judge main）。
- 單獨成功、題目目前這一版已驗證過：CE，提示不要改函式介面、不要自己寫 main。
- 單獨成功、題目還沒驗證過：SE（可能是 Judge main 的錯），不扣分。

> 題目頁的「測試」不經過 worker（`web/src/lib/sample-test.ts`，只比對範例、不看時間），但編譯參數與輸出比對要和這裡一致：
> 改 `src/judge.rs` 的這兩部分時請一起改，`e2e/test-run.test.mjs` 會比對兩邊。

## 參考解驗證

題目工作台的「執行驗證」就是一筆 `submissions`（`check_revision` 不是 NULL），和學生走同一個佇列、編譯方式與限制：

- 函式題每種語言各一筆驗證（`submissions.language`），各自先確認該語言的「學生起始碼」能和 Judge main 一起編譯（Python：兩個檔案都做語法檢查）。
- 沒有答案的測資也會跑：`verdict` 為 NULL，完整輸出存在 `actual_output`，讓助教確認後填成答案
  （每次最多共 32 MB）。評測學生時會跳過這些測資。
- 沒過的測資會留下輸出開頭與 stderr。這些欄位只有工作台會讀。
- `problems.judge_revision` 由 trigger 維護：題型、程式、限制、測資、函式題的語言（新增、移除或改程式）一改就加一，舊的驗證隨即失效。

## 執行

```bash
# repo 根目錄：PostgreSQL、Mailpit、go-judge、worker（皆會自動重新啟動）
docker compose up -d --build
docker compose logs -f worker
```

開發 worker 時改用 cargo（需要 macOS 或 Linux）：

```bash
docker compose stop worker   # 否則容器裡的 worker 也會搶著評測
cd worker
cp .env.example .env
cargo run
```

### 設定

| 環境變數 | 預設 | 說明 |
|---|---|---|
| `DATABASE_URL` | （必填） | 與網站同一個資料庫；compose 中可用 `WORKER_DATABASE_URL` 覆蓋 |
| `GO_JUDGE_URL` | `http://localhost:5050`（compose：`http://go-judge:5050`） | 後台「系統設定」的 go-judge 網址會覆蓋它 |
| `WORKER_CONCURRENCY` | `2`（安裝工具建議 CPU 數 − 1） | 同時評測幾份提交。和 go-judge 的 `JUDGE_PARALLELISM` 一樣最好：再多只是在 go-judge 裡排隊 |
| `JUDGE_PARALLELISM` | CPU 數 − 1，每多 1 GB 記憶體才多 1 個，至少 1 | 給 go-judge（compose 的 `go-judge` 服務）：同時執行幾個程式，評測和網站的「測試」合計，其餘排隊。算法在 `go-judge.Dockerfile`；不能是 0（go-judge 會什麼都不跑）。改了之後 `web/.env.local` 也要設一樣的值，網站才知道要留一個位置給評測 |
| `RUST_LOG` | `info` | log 等級 |

**同時評測數**：兩個數字管的東西不同。`WORKER_CONCURRENCY` 是 worker 同時處理幾份提交（各自讀測資、寫結果）；
`JUDGE_PARALLELISM` 是 go-judge 同時跑幾個程式，編譯和執行都算，worker 的評測和網站的「測試」排同一個隊伍、沒有優先順序。
兩個設成一樣：沒人按測試時評測可以用滿 go-judge。「測試」最多用 `JUDGE_PARALLELISM` − 1 個位置，所以擋不住評測；拿不到名額超過 15 秒回「忙碌」（`src/lib/test-slots.ts`）。
健康檢查也排同一個隊伍，所以等 40 秒才算 go-judge 壞掉：最長的一個指令是 31 秒，忙不等於壞（[證明](./testing#測試和評測共用-go-judge)）。

- **CPU 數 − 1**：留一顆給網站和資料庫。真實作業題的壓力測試（4 顆 CPU）：同時 1 份時 CPU 有 43% 閒著，
  3 份時處理量約 1.9 倍（每分鐘 38 → 72 份）、排隊時間減半（[壓力測試](./testing#壓力測試)）。
- **記憶體**：一次編譯最多用 1 GB，所以每多 1 GB 才多 1 個。
- **不會因為搶 CPU 而誤判 TLE**：TLE 看的是 CPU 時間（上限 = 題目的時間限制），牆上時鐘的上限是它的 3 倍再加 1 秒。
  滿載時 CPU 時間約多 10%（#161 的 AC 從 0.67 秒變 0.75 秒），時間限制很緊的題目要留意。
- 2026-12 之前的安裝工具建議的是 CPU 數 ÷ 4（4 顆 CPU 只評 1 份）。

> 用 compose 跑 worker 時，後台的 go-judge 網址請留空或填 `http://go-judge:5050`。
> 容器裡的 `localhost` 是 worker 自己，填了會讓所有提交停在等待評測。

## 維護

資料表結構由網站（`web/`，Drizzle migration）管理；worker 只讀寫 `submissions`、`submission_results`，
並讀取 `problems`、`testcases`、`system_settings`。**SQL 在執行時才檢查**，所以改 schema、
升級 go-judge／g++／套件之後都要跑：

```bash
cd worker && cargo test && cargo clippy --all-targets
cd ../web && npm run test:e2e   # 約 8 分鐘；需要 Docker、運作中的 go-judge、npm install、cargo
```

端到端測試（`../e2e/`）使用拋棄式的 PostgreSQL 和暫存目錄，不會碰開發資料庫，也不影響執行中的 `next dev`。
`E2E_GO_JUDGE_URL` 可指定要測的 go-judge。

升級時先 `npm run db:migrate`，再重建 worker。重新評測只要把 `verdict` 設回 `PENDING`。
