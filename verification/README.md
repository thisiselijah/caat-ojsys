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
