# CAAT OJ — 評測 worker（Rust）

把學生的提交送進 [go-judge](../go-judge) 沙箱編譯、執行，比對輸出後把結果寫回資料庫。

```
瀏覽器 ──提交──▶ Next.js ──INSERT submissions (PENDING)──▶ PostgreSQL
                                     trigger: NOTIFY submissions │
                                      worker: LISTEN + SKIP LOCKED ◀┘
                                                   │  POST /run（編譯一次，逐筆測資執行）
                                                   ▼
                                            go-judge（Docker，g++）
```

- **佇列就是 `submissions` 表**：worker 以 `FOR UPDATE SKIP LOCKED` 取出最舊的 `PENDING`，
  所以可以同時開多個 worker／多台機器。新提交由資料庫 trigger 發 `NOTIFY submissions` 立即喚醒 worker，另有 10 秒輪詢作為保險。
- **目前只支援 C++**：`g++ -O2 -std=gnu++20 -pipe -DONLINE_JUDGE`。
- **判定**：每筆測資都會執行（才算得出部分分數）；總結果為「全部 AC 則 AC，否則第一個失敗的結果」，
  分數 = 通過筆數 ÷ 總筆數 × 100。輸出比對忽略每行行尾空白與檔尾空行。

| 結果 | 意義 |
|---|---|
| AC / WA | 通過／答案錯誤 |
| TLE / MLE / OLE | 超過時間／記憶體／輸出上限（輸出上限 = 正確答案 ×2 + 1 MB） |
| RE | 執行錯誤（非 0 結束碼、segfault 等） |
| CE | 編譯錯誤，編譯訊息存在 `submissions.message` |
| SE | 系統錯誤（題目沒有測資、沙箱重試後仍失敗），不是學生的問題，不給分也不算 0 分 |

沙箱的 `Internal Error`、`File Error` 一律不算學生的結果（不會變成 CE／RE）。
stderr 和編譯警告超量不影響判定；只有 **stdout** 超量才是 OLE。

## 容錯

| 狀況 | 行為 |
|---|---|
| go-judge 停機、卡住、沙箱或 g++ 壞掉 | 不領取新提交；評到一半的放回佇列，**不計次數**，恢復後自動繼續 |
| 沙箱正常，但這筆提交仍讓評測失敗 | 等 5 秒、20 秒各重試一次；第 3 次失敗判 SE |
| 評測途中 go-judge 斷線（崩潰、被重啟） | 計一次（否則讓沙箱崩潰的提交會無限重試） |
| worker 當掉 | 租約 60 秒到期後由其他 worker 接手，計一次 |
| 評測很久 | 每 10 秒延長租約，不會被重複評測 |
| 失去租約的 worker | 中止評測，也無法寫回結果（每次領取都有新的 `lease_token`） |
| SIGTERM／Ctrl+C | 立即把提交放回佇列，不計次數 |
| worker 內部 task 崩潰 | 整個 process 以錯誤結束，由 Docker 重啟 |

SE 的原因只寫在 worker 的 log（`docker compose logs judge`），學生只會看到通用訊息。

測資內容、輸出都不會寫回資料庫；`submission_results` 只存每筆的結果、時間、記憶體。

## 執行

```bash
# repo 根目錄：PostgreSQL、Mailpit、go-judge、worker（皆會自動重啟）
docker compose up -d --build
docker compose logs -f judge
```

開發 worker 時改用 cargo（需要 macOS 或 Linux）：

```bash
docker compose stop judge   # 否則容器裡的 worker 也會搶著評測
cd judge
cp .env.example .env
cargo run
```

| 環境變數 | 預設 | 說明 |
|---|---|---|
| `DATABASE_URL` | （必填） | 與網站同一個資料庫；compose 中可用 `JUDGE_DATABASE_URL` 覆蓋 |
| `GO_JUDGE_URL` | `http://localhost:5050`（compose：`http://go-judge:5050`） | 後台「系統設定」的 go-judge 網址會覆蓋它 |
| `JUDGE_CONCURRENCY` | `2` | 同時評測幾份提交；所有 worker 合計不要超過 go-judge 主機的 CPU 數 |
| `RUST_LOG` | `info` | 日誌等級 |

> 用 compose 跑 worker 時，後台的 go-judge 網址請留空或填 `http://go-judge:5050`。
> 容器裡的 `localhost` 是 worker 自己，填了會讓所有提交停在等待評測。

## 維護

資料表結構由網站（`web/`，Drizzle migration）管理；worker 只讀寫 `submissions`、`submission_results`，
並讀取 `problems`、`testcases`、`system_settings`。**SQL 在執行時才檢查**，所以改 schema、
升級 go-judge／g++／套件之後都要跑：

```bash
cd judge && cargo test && cargo clippy --all-targets
cd ../web && npm run test:e2e   # 約 8 分鐘；需要 Docker、運作中的 go-judge、npm install、cargo
```

端到端測試（`../e2e/`）使用拋棄式的 PostgreSQL 和暫存目錄，不會碰開發資料庫，也不影響執行中的 `next dev`。
`E2E_GO_JUDGE_URL` 可指定要測的 go-judge。

升級時先 `npm run db:migrate`，再重建 worker。重新評測只要把 `verdict` 設回 `PENDING`。
