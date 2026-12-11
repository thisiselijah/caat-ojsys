# 帳號與登入

- 登入在首頁的 TUI 視窗：選「登入」後依序輸入 `login:`（帳號／學號）與 `Password:`（不回顯），
  錯誤會顯示訊息並回到 `login:`，`Esc`／`Ctrl+C` 取消（`src/app/(tui)/tui-login.tsx`）。
  舊的 `/login` 會轉址到 `/`（`next.config.ts` 的 `redirects`，保留 `?joined=1` 等參數）；未登入存取後台也會導回 `/`。
- 登入／登出的 Server Action 在 `src/app/actions/auth.ts`。帳號不分大小寫（`lower(account)` 唯一索引），學生帳號一律存成大寫。
- Session：登入後在 httpOnly cookie 存放簽章過的 JWT（`userId`、`users.session_version` 與這次登入的 `sid`，7 天有效）。
  改密碼時版本 +1，舊的 session 全部失效。
- **登出會在伺服器端作廢這個 session**：`sid` 記進 `revoked_sessions`（migration 0022），之後每個請求都會檢查，
  所以就算 cookie 被複製走，登出後也不能再用；同帳號在其他裝置的登入不受影響。紀錄在 token 本來就會過期時清掉。
- **閒置自動登出**：登入後的每一頁都會偵測滑鼠、鍵盤、捲動與觸控，**10 分鐘**沒有操作就自動登出（同上，作廢 session），
  並在首頁說明原因；結束前 30 秒跳出警告與倒數，按「繼續使用」或任何操作都會重新計時。
  同一個瀏覽器的分頁共用計時（`localStorage`），在一個分頁打字不會讓另一個分頁登出（`src/components/idle-logout.tsx`）。
  這是在瀏覽器判斷的：直接關掉瀏覽器時 session 會留到 7 天到期。
- 登入限制（`src/lib/throttle.ts`）：同一帳號 15 分鐘內最多 10 次嘗試，成功即歸零。登入過的瀏覽器有 `device` cookie、另外計數，
  所以別人亂猜不會把本人在自己的瀏覽器上鎖在外面（沒登入過的裝置仍會被鎖）。目前沒有依 IP 的限制。
- 修改密碼：`/password`（TUI 選單與 sidebar 都有入口），需輸入目前的密碼。
- 忘記密碼：
  - 驗證過學校信箱的帳號（`users.email_verified`：透過邀請連結註冊或認領）：首頁 TUI 選「忘記密碼」、輸入學號，連結寄到學校信箱（60 分鐘有效，每 5 分鐘最多一封）。不論帳號是否存在，回應都相同。
  - 教師與由教師建立的帳號不能自助重設（帳號名稱不代表學校信箱）：由**教師**在「帳號管理」產生一次性連結（24 小時有效）交給本人。助教不能產生連結。
  - 唯一的教師也忘記時：在伺服器的 `/opt/caat-oj/web` 執行 `sudo -u oj -H npm run user:password -- <account>`（開發環境直接 `npm run user:password`）。
- 取得目前使用者：`await getCurrentUser()`（`@/lib/auth`），會讀 cookie，所以要放在 `<Suspense>` 內。
- 密碼：以 Node 內建 scrypt 雜湊（`src/lib/password.ts`）。
- 帳號只有兩種身分：教師與一般（學生）。**助教不是身分**，而是某門課的角色（見[權限](./permissions)）。
- 教師帳號與沒有學號的帳號：由教師在後台「帳號管理」建立，或在 `web/` 用指令（密碼會在執行後提示輸入；正式環境前面加 `sudo -u oj -H`）：

```bash
npm run user:create -- <account> [student|teacher]
```

> 正式環境 cookie 會加上 `Secure`，必須透過 HTTPS 連線才能登入。
