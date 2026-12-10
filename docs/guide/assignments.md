# 作業與考試

課程管理 → 展開課程 →「管理作業與考試」（`/dashboard/courses/<id>/assignments`）：

- 新增作業或考試：類型、名稱、計分方式、開始／截止時間、說明（Markdown）。
- **計分方式**（`assignments.scoring`，migration 0020）：「按測資比例」（預設）或「全對才給分」。
  可隨時修改，既有提交會依新方式重算（和改配分一樣）。學生的作業頁會顯示這份作業用哪一種。時間一律以**台灣時間**輸入與顯示，DB 存 UTC
  （轉換在 `assignments/constants.ts` 的 `toTaipeiInput` / `parseTaipeiInput`）。
- 列表依開始時間排序，顯示狀態（未開始／進行中／已結束，由 DB 的 `now()` 判斷）、題數與總分。
- 點進作業（`/dashboard/courses/<id>/assignments/<assignmentId>`）可從題庫加入題目並設定配分，
  題號依加入順序顯示為 A、B、C…；移除只會解除關聯，題目仍留在題庫。
- 在作業頁可編輯類型、名稱、時間、說明與各題配分；配分一改，既有提交的得分依新配分換算。已有提交時，開始時間不能改到未來。
- **有提交就不能刪**（migration 0017，由外鍵 `ON DELETE RESTRICT` 保證）：作業、作業中的題目、課程、帳號、題目。
  沒有提交時，刪除作業會一併刪除它的題目關聯；刪除課程會一併刪除其作業。
  教師／助教自己的練習提交與參考解驗證不算，刪除題目或帳號時會一併清掉（`src/lib/deletion.ts`）。
  > 0017 的外鍵要求既有提交的「作業＋題目」仍存在於 `assignment_problems`，否則 migration 會失敗並整批回復。
