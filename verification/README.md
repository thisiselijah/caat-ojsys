# Z3 檢查

用 Z3 證明幾段關鍵邏輯的性質（範例測資切換、題目限制、計分規則）。

```bash
pip install z3-solver
for f in sample_toggle limits scoring; do python3 $f.py || exit 1; done
```

每個檔案證明什麼、和哪段程式對應：見 [`docs/dev/testing.md`](../docs/dev/testing.md)。
