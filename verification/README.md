# Z3 檢查

用 [Z3](https://github.com/Z3Prover/z3) 證明幾段關鍵邏輯的性質，並重現修正前的 bug。

```bash
pip install z3-solver   # 或 brew install z3（含 Python 套件）
cd verification
for f in sample_toggle limits scoring; do python3 $f.py || exit 1; done
```

每個檔案都在 1 秒內跑完，證不出來時以非 0 結束。

| 檔案 | 對應的程式 | 證明的性質 |
|--|--|--|
| `sample_toggle.py` | `setSample`（`web/src/app/dashboard/problems/actions.ts`） | 舊分頁按「取消」不會把測資公開；隱藏 → 公開只能經過「設為範例」；重複送出結果相同。也重現舊的「翻轉」寫法的 bug |
| `limits.py` | 新增題目表單與 `parseProblem` | 表單和伺服器接受的時間、記憶體限制完全一致（讀程式裡的常數）。也重現舊的 `step=100` 擋掉 101 ms |
| `scoring.py` | `pointsFor`（`web/src/lib/scoring.ts`）、`countedByProblem`（`web/src/lib/grades.ts`） | 得分在 0 到配分之間、全對才給分 ≤ 按比例、全部通過才拿滿分、多過一筆不會變少；只有已評測、且不是系統錯誤的提交參與，考試選最後一次（不論分數高低），作業選分數最高、同分取通過比例高、再同取最早的（6 筆提交的所有組合） |

**限制**：Z3 證明的是這裡的模型，不是 TypeScript 本身。`limits.py` 直接讀程式裡的常數；
其他兩個的模型是照程式碼逐行轉寫的，改了程式要一起改。實際程式另有 e2e 測試把關。
