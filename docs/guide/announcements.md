# 系統公告

全站的公告，例如系統維護、考試地點異動。只有**教師**能在後台的「系統公告」發布與管理，所有登入的人都看得到。

## 在哪裡看到

- **首頁選單**（登入後的終端機風格視窗）：選單上方列出公告的標題與日期，最多 3 則。點標題會跳到總覽頁的那則公告；超過 3 則時顯示「還有 n 則 →」。
- **總覽**：最上面的「公告」區塊，有完整內容。學生登入後會先到這裡。
  
<div style="display: grid; grid-template-columns: repeat(2, 1fr); gap: 1rem; justify-items: center; align-items: center;">
  <img src="./assests/announcement_1.png" style="max-width: 100%; height: auto;" />
  <img src="./assests/announcement_2.png" style="max-width: 100%; height: auto;" />
</div>

沒有顯示中的公告時，兩個地方都不會出現公告區塊。考試期間學生被限制在考試頁，看不到這兩個地方。

## 發布與編輯

| 欄位 | 說明 |
|--|--|
| 標題 | 必填，最多 200 字 |
| 內容 | 選填，最多 20,000 字。可以用 Markdown，寫法和題目敘述一樣（表格、`$…$` 數學式、[TikZ 圖](./problems#圖-tikz)） |
| 開始顯示 | 台灣時間；留空就是發布後立刻顯示 |
| 結束顯示 | 台灣時間，要晚於開始；留空就一直顯示，直到刪除 |
| 置頂 | 排在其他公告前面 |

<img src="./assests/announcement_3.png" style="max-width: 100%; height: auto;" />

- 顯示順序：置頂的在前，其餘依開始時間，新的在前。
- 後台列表會標出每則是「顯示中」、「尚未開始」或「已結束」，並照這個順序排列。
- 已結束的公告不會自動刪除，改一下時間就能讓它重新顯示。
- 兩位教師同時編輯同一則公告時，後儲存的會蓋過先儲存的。
