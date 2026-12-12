# 測試與形式化驗證

## 端對端測試（e2e）

`e2e/` 用 Node 內建的 test runner，從 HTTP 這一層測網站與 worker：權限、提交、評測、成績、考試模式等。

```bash
cd web && npm run test:e2e   # 約 10 分鐘
```

- 需要 Docker、運作中的 go-judge（`docker compose up -d go-judge`）、`npm install` 與 cargo。
- 每個測試檔都會開一個拋棄式的 PostgreSQL、在暫存目錄建一份網站的正式版本，**不會碰開發資料庫**，也不影響執行中的 `next dev`。
  也因此，跑測試時不要修改 `web/`：之後開始的測試檔會用到改到一半的程式。
- `E2E_GO_JUDGE_URL` 可指定要測的 go-judge。
- 改了 schema、升級套件、go-judge 或 g++ 之後都要跑；worker 的單元測試另外是 `cd worker && cargo test`。
- e2e 不涵蓋部署（systemd、Nginx、`scripts/`）：改了那些，到[虛擬機](./vm)裡實際裝一次。

## Z3 檢查

用 [Z3](https://github.com/Z3Prover/z3) 證明幾段關鍵邏輯的性質，並重現修正前的 bug。

```bash
pip install z3-solver   # 或 brew install z3（含 Python 套件）
cd verification
for f in sample_toggle limits scoring lease writeback; do python3 $f.py || exit 1; done
```

每個檔案都在 1 秒內跑完，證不出來時以非 0 結束。

| 檔案 | 對應的程式 | 證明的性質 |
|--|--|--|
| `sample_toggle.py` | `setSample`（`web/src/app/(workbench)/dashboard/problems/[id]/actions.ts`） | 舊分頁按「取消」不會把測資公開；隱藏 → 公開只能經過「設為範例」；重複送出結果相同。也重現舊的「翻轉」寫法的 bug |
| `limits.py` | 新增題目表單與 `parseProblem` | 表單和伺服器接受的時間、記憶體限制完全一致（讀程式裡的常數）。也重現舊的 `step=100` 擋掉 101 ms |
| `scoring.py` | `pointsFor`（`web/src/lib/scoring.ts`）、`countedByProblem`（`web/src/lib/grades.ts`） | 得分在 0 到配分之間、全對才給分 ≤ 按比例、全部通過才拿滿分、多過一筆不會變少；只有已評測、且不是系統錯誤的提交參與，考試選最後一次（不論分數高低），作業選分數最高、同分取通過比例高、再同取最早的（6 筆提交的所有組合） |
| `lease.py` | worker 的租約：`keep_lease`、`reaper`（`worker/src/main.rs`）、`bounded`、`failed_within`、認領與清理的 SQL（`worker/src/db.rs`） | 不論資料庫怎麼斷、斷多久、在哪個時間點恢復，還活著的 worker 手上的提交都不會被接手（被接手 = 多算一次重試，最後一次就變 SE）。讀程式裡的 `LEASE`、心跳間隔與查詢逾時，展開 12 次心跳逐一檢查。也重現修正前的三種情況：沒有「失敗後等一個租約」規則時，斷線超過租約就被接手；沒有語句期限時，暫停中的資料庫恢復後才執行到的清理語句會接手 |
| `writeback.py` | `judge_and_report`、`write_back`、`charge`（`worker/src/main.rs`） | 資料庫斷線本身不會讓提交被多算一次重試（只有在資料庫有回應、但寫入仍失敗時才算，或是斷線期間 worker 被停掉）；評完的結果不會因為斷線遺失；資料庫一直沒回來時，結果留在 worker 手上、不計次數。也重現修正前：存結果時斷線，結果遺失又多算一次；讀測資時斷線，最後一次直接判 SE |

## TLA+ 檢查：前端和後端一起

資料庫停機時，學生的分頁、教師的系統監控、伺服器、資料庫、worker 會以各種順序交錯；
這類「所有可能的先後順序」和「最後一定會恢復」的性質，用 TLA+ 的模型檢查器 TLC 窮舉。

```bash
# 需要 Java 11 以上，和 tla2tools.jar（放在 verification/.tla/，或用 TLA2TOOLS 指定路徑）
mkdir -p verification/.tla
curl -L -o verification/.tla/tla2tools.jar https://github.com/tlaplus/tlaplus/releases/latest/download/tla2tools.jar
cd verification
python3 outage.py           # 約 3 分鐘
python3 outage.py --quick   # 只跑反例，幾秒
```

`Outage.tla` 描述：學生按「提交」（存在瀏覽器、每個分頁都會重送）、伺服器的檢查與寫入、回應在路上遺失、
資料庫停機與恢復、worker 評測與寫回、提交紀錄的更新、錯誤頁的自動重試、系統監控。
`Design` 切換四種設計，同一份模型比較：

| 設計 | 結果 |
|--|--|
| `old`（修正前） | 反例：畫面叫學生自己判斷「不確定是否已送出」；照著再按一次會變成兩筆；停機時按的提交永遠不會送出；提交紀錄過時卻不說；系統監控變成錯誤頁而且不會回來 |
| `retry`（只讓瀏覽器自動重送） | 反例：回應遺失後重送，變成兩筆 |
| `keyedRows`（key 只記在提交上） | 反例：重送的請求被拒絕（例如冷卻時間），之後舊的請求才寫入，畫面說「沒有送出」，其實送出了 |
| `fixed`（現在的程式：接受和拒絕都和 key 一起記錄） | 通過所有性質，見下 |

`fixed` 證明的性質：

- 安全性（每個狀態都成立）：同一份程式碼按一次最多一筆提交；畫面說「已提交」就一定在資料庫裡；說「沒有送出」的永遠不會出現；
  畫面從不叫學生自己判斷是否送出；提交紀錄更新失敗時會說；系統監控不會變成錯誤頁。
- 活性（資料庫最後一直在線時）：每次按提交最後都得到明確的答案，不必再按；每筆提交最後都有結果，每個分頁也都顯示出來；
  錯誤頁和系統監控都會自己恢復。

檢查兩組範圍：兩個分頁、一次停機、一次回應遺失（約 100 萬個狀態）；一個分頁、兩次停機、兩次回應遺失、
同一個分頁的舊請求和重送同時在路上（約 11 萬個狀態）。`outage.py` 也會確認程式裡還有模型依賴的那幾行。

**沒有涵蓋的**：所有分頁都關掉時，沒送出的提交會等到學生再打開網站才送出（存在瀏覽器裡，6 小時內）；
停機期間作業截止，恢復後送出的提交會被拒絕（伺服器無法知道學生是何時按的），需要時請教師延長期限。

**限制**：Z3 和 TLC 證明的是這裡的模型，不是 TypeScript 或 Rust 本身。`limits.py`、`lease.py` 直接讀程式裡的常數，
`lease.py`、`writeback.py` 也會確認程式裡還有它們依賴的那幾行；其他的模型是照程式碼逐行轉寫的，改了程式要一起改。
`lease.py` 假設清理和評測在同一個 worker process（部署就是這樣）。實際程式另有 e2e 測試把關。
