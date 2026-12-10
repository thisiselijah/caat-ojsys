# 學生端：課程、作業與題目

登入後的頁面（`src/app/(app)/`）共用一個可收合的側邊欄：總覽、我的課程（每門課可展開，列出作業／考試與狀態）、
所有題目、帳號與登出；教師／助教另有「管理後台」。桌面版可收合成窄欄，手機版從左側滑出。

**外觀**：每一頁都有「系統／淺色／深色」切換（這些頁面在側邊欄底部、登出旁，側邊欄收合時隱藏；
首頁在頁尾右側；管理後台在標題列，題目工作台在右上，修改密碼、加入課程、重設密碼在卡片下方）。選擇存在這個瀏覽器的 localStorage，同一瀏覽器的分頁會一起變；
「系統」會即時跟著裝置的設定。`<head>` 裡的一小段 script 在畫面畫出來前就加上 `dark` class，
深色頁面不會先閃一下白色（`src/lib/theme.ts`、`src/components/theme-toggle.tsx`）；
樣式的 `dark:` 看的是這個 class，不是 `prefers-color-scheme`（`globals.css` 的 `@custom-variant dark`）。
深色是深灰而不是全黑：`globals.css` 在深色時把 zinc 最暗的幾階調亮、飽和度調低，所有 `dark:` class 都跟著變。

- 學生登入（或透過邀請連結註冊）後進入 `/courses`（總覽：進行中、即將開始、我的課程）；教師／助教登入後回到首頁 TUI（管理後台、課程、修改密碼、登出）。教師的總覽與 sidebar 列出**所有課程**（建課不會自動成為成員），助教只列出自己的課，sidebar 預設只展開最新學期。
- `/courses/<id>`：該課程的作業與考試列表。只有課程成員能看（教師可預覽任何課程），其他人得到 404。
- `/courses/<id>/assignments/<id>`：說明與題目列表（A、B、C…、配分）。**開始前不顯示題目**，只顯示開始時間。
- 資料查詢與權限在 `src/lib/student.ts`。

## 題目頁

- `/problems`：題目列表；`/problems/<id>`：題目內容（`src/app/problems/`）。
- 誰看得到（`src/lib/problems.ts`）：
  - 教師、任何一門課的助教：題庫中所有題目。
  - 學生：自己修的課中、**已開始**的作業／考試所包含的題目（考試開始前看不到題目）。
    看不到的題目與不存在的題目一樣回傳 404，避免被猜出題號。
- 題目敘述以 Markdown 顯示（`src/components/markdown.tsx`）：支援 GFM（表格等）與數學式
  `$...$`／`$$...$$`（KaTeX）。原始 HTML 不會被執行，會以純文字顯示。
- 題目頁右側有程式碼編輯器（CodeMirror 6，`src/app/(app)/problems/[id]/editor-panel.tsx`）：
  C11、C++17、Python 3.12（函式題只有 C++）；函式題的預設內容是該題的起始碼，其他題是 `src/lib/languages.ts` 裡各語言的範本。
  Python 目前沒有語法上色（沒有安裝 `@codemirror/lang-python`）。草稿依「帳號 × 題目 × 題型 × 語言」自動存在瀏覽器 localStorage，
  並記住上次選的語言；深淺色跟隨系統。編輯器只在瀏覽器載入（`next/dynamic` + `ssr: false`），不影響頁面首次載入。
