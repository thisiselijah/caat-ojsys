# 網站的寫法（Next.js）

只寫這個專案的規則和容易踩到的地方。Next.js 的用法看隨套件安裝的官方文件：`web/node_modules/next/dist/docs/`。
本專案用 **Next.js 16**，和舊版（13、14）的寫法不同，不要照舊的教學寫。

## 和舊版不同的地方

- `params`、`searchParams`、`cookies()`、`headers()` 都是 Promise，要 `await`。
- 沒有快取的資料（包括查資料庫）和上面這些值，都要包在 `<Suspense>` 裡，否則出現 *blocking-route* 錯誤。
- `middleware.ts` 改名 `proxy.ts`。不要在那裡做權限檢查，也不要查資料庫。
- `error.tsx` 的參數是 `retry`，不是 `reset`。

## 快取（Cache Components） {#cache}

**`"use cache"` 函式就是一個公開端點**：Next.js 給它一個 ID，任何人拿到就能用任意參數呼叫，不經過登入或權限檢查。
只能用在對所有人公開的資料；系統設定、測資、參考解、考題、成績一律不快取。`e2e/permissions.test.mjs` 會擋下沒審過的。

## 讀資料

- 在 Server Component 裡查，查詢集中在 `src/lib/`，頁面只呼叫函式。
- `"use client"` 的範圍越小越好。傳給 Client Component 的 props **會送到瀏覽器**，不要整筆資料丟過去。
- 有機密的檔案開頭加 `import "server-only"`，被瀏覽器端用到時建置就會失敗。

## 改資料

- 用 Server Action。它可以直接被呼叫，所以每個 action 都要自己**檢查權限、驗證輸入**，不能假設是從畫面按進來的。
- 先檢查再寫入的，放在同一個交易並鎖住那一列；兩個請求同時來時，分開做會都通過。
- Route Handler 只留給輪詢、下載這類不適合 Server Action 的；GET 不寫資料庫（CSRF）。

## Effect 與事件

加在 `window` 上的監聽器，mount 時加一次就好，用 `useEffectEvent` 讀最新的值。deps 每次 render 都變的話，監聽器會一直被換掉，
可能剛好漏接事件；「按了提交沒反應」就是這樣來的（[`SubmitAnswer.tla`](./testing#提交與評測)）。

## 狀態色 {#status-colors}

錯誤、警告、成功、進行中的顏色只在 `src/app/globals.css` 定義一次，深色模式自動切換。元件寫語意名稱，**不要寫 `text-red-600 dark:text-red-400`**。

| 語意 | 用途 |
|---|---|
| `danger` | 錯誤、WA、刪除 |
| `warning` | 需要注意、變慢、TLE／MLE／OLE |
| `success` | 完成、AC |
| `info` | 進行中、說明標籤 |

用法：頁面上的文字 `text-danger`；淺底標籤 `bg-warning-soft text-warning-strong`；框線 `border-success-line`；圓點 `bg-info-solid`；按鈕 `bg-danger-button hover:bg-danger-button-hover`。
改顏色時，文字對比至少 4.5:1。圖表的 `sky` 是資料色，不是狀態色。
