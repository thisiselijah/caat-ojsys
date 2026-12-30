# 形式化驗證

保證什麼、為什麼：見 [`docs/dev/testing.md`](../docs/dev/testing.md#形式化驗證)。模型的假設和比較過的設計寫在各檔案開頭。

需要：

- **Z3**：`pip install z3-solver`，或 `brew install z3`。
- **TLC**：Java 11 以上，和放在 `.tla/` 的 `tla2tools.jar`（或用 `TLA2TOOLS` 指定路徑）：

  ```bash
  mkdir -p .tla
  curl -L -o .tla/tla2tools.jar https://github.com/tlaplus/tlaplus/releases/latest/download/tla2tools.jar
  ```

在這個資料夾執行 `python3 <腳本>`；證不出來，或程式改到模型依賴的那幾行時，以非 0 結束。

| 腳本 | 檢查 | 需要 |
|--|--|--|
| `sample_toggle.py`、`limits.py`、`scoring.py`、`import_subtask.py` | 設為範例、題目上限、計分、匯入時的子題 | Z3 |
| `lease.py`、`writeback.py` | 資料庫斷線時 worker 的租約與寫回 | Z3 |
| `outage.py` | `Outage.tla`：停機時的提交（約 3 分鐘；`--quick` 只跑反例） | TLC |
| `submit_answer.py` | `SubmitAnswer.tla`：回覆送到按下去的分頁 | TLC |
| `deadline.py` | `Deadline.tla`：截止前後的提交 | TLC |
| `malicious.py` | `JudgeAdversary.tla`、`SubmitQueue.tla`：惡意程式與佇列 | TLC |
| `test_slots.py`、`shared_sandbox.py` | `TestSlots.tla`、`SharedSandbox.tla`：「測試」與評測共用 go-judge | TLC |
| `exam_drafts.py`、`exam_clock.py`、`exam_visibility.py` | 考試的草稿、時間、誰看得到考題 | TLC |
| `idle_logout.py`、`sessions.py`、`guessing.py` | 自動登出、偷走的 cookie、猜密碼 | TLC |
| `attacks.py` | 直接讀網站程式：越權、SQL injection、XSS、CSRF | `web/node_modules` |
| `orphans.py` | 刪除不留下孤兒資料；`GoJudgeFiles.tla` | Z3、TLC、Docker、Node |
| `sandbox_attacks.py` | 真的惡意程式對沙箱（在評測主機上跑，約 40 秒） | go-judge |
