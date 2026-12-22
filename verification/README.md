# Z3 檢查

用 Z3 證明幾段關鍵邏輯的性質（範例測資切換、題目限制、計分規則、worker 在資料庫斷線時的租約與寫回）。

```bash
pip install z3-solver
for f in sample_toggle limits scoring lease writeback; do python3 $f.py || exit 1; done
```

每個檔案證明什麼、和哪段程式對應：見 [`docs/dev/testing.md`](../docs/dev/testing.md)。

## TLA+ 檢查

`Outage.tla`：資料庫停機時，前端（學生的分頁、系統監控）和後端（伺服器、資料庫、worker）一起的所有交錯。
需要 Java 11 以上和 `tla2tools.jar`（放在 `.tla/`）：

```bash
python3 outage.py
```

說明見 [`docs/dev/testing.md`](../docs/dev/testing.md#tla-檢查-前端和後端一起)。

`ExamVisibility.tla`：教師改了某人在課程裡的身分（例如助教改成學生）時，考題誰看得到：伺服器和開著的分頁一起。

```bash
python3 exam_visibility.py
```

說明見 [`docs/dev/testing.md`](../docs/dev/testing.md#身分改變時誰看得到考題)。

`SubmitAnswer.tla`：按了「提交」，回覆不管是哪個分頁拿到的，按下去的那個分頁都會顯示：瀏覽器派送事件和 React 重新 render 的所有順序。

```bash
python3 submit_answer.py
```

說明見 [`docs/dev/testing.md`](../docs/dev/testing.md#提交的回覆送到編輯器多個分頁)。

`ExamDrafts.tla`：考試中的程式碼草稿，跨分頁、重新載入、自動登出、重新登入不會掉；`ExamClock.tla`：開著的頁面在開考、結束、斷線、老師改時間時，顯示的考試狀態和伺服器一致。

```bash
python3 exam_drafts.py
python3 exam_clock.py
```

說明見 [`docs/dev/testing.md`](../docs/dev/testing.md#考試中的前端盤點)。

`IdleLogout.tla`：10 分鐘沒有操作就自動登出：每個分頁、伺服器、資料庫停機和請求遺失一起。

```bash
python3 idle_logout.py
```

說明見 [`docs/dev/testing.md`](../docs/dev/testing.md#自動登出)。

`TestSlots.tla`：「測試」的排隊：名額不會漏掉、不會超過上限、不會插隊、每個請求都有回答。

```bash
python3 test_slots.py
```

說明見 [`docs/dev/testing.md`](../docs/dev/testing.md#「測試」的排隊)。

`SharedSandbox.tla`：評測和「測試」共用 go-judge：學生的測試擋不住評測，忙不會被當成壞，一個人最多佔半個位置。

```bash
python3 shared_sandbox.py
```

說明見 [`docs/dev/testing.md`](../docs/dev/testing.md#測試和評測共用-go-judge)。

`Deadline.tla`：截止那一刻的提交，和老師在考試中改截止時間：截止前收到的計分，之後的不計分，考場外的不計分。

```bash
python3 deadline.py
```

說明見 [`docs/dev/testing.md`](../docs/dev/testing.md#截止前後的提交)。

惡意提交：`JudgeAdversary.tla`（任何程式對評測：分數、會不會結束、佔用多久）、`SubmitQueue.tla`（同時送很多份、搶評測），
和在評測主機上實測沙箱的 `sandbox_attacks.py`。

```bash
python3 malicious.py
python3 sandbox_attacks.py   # 在評測主機上
```

說明見 [`docs/dev/testing.md`](../docs/dev/testing.md#惡意提交)。

常見攻擊：`Sessions.tla`（偷到登入 cookie）、`Guessing.tla`（猜密碼），和直接讀程式的 `attacks.py`（越權、SQL injection、XSS、CSRF、偽造考場 IP）。

```bash
python3 sessions.py
python3 guessing.py
python3 attacks.py
```

說明見 [`docs/dev/testing.md`](../docs/dev/testing.md#常見攻擊)。

`orphans.py`：會不會留下孤兒資料。讀全部 migration 之後的 schema（需要 Docker，見 `schema-dump.mjs`），
用 Z3 證明刪除不留下懸空的參照，再用 TLC 檢查 `GoJudgeFiles.tla`（go-judge 裡的編譯檔）。

```bash
python3 orphans.py
```

說明見 [`docs/dev/testing.md`](../docs/dev/testing.md#會不會留下孤兒資料)。
