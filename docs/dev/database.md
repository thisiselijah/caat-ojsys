# 資料庫（PostgreSQL + Drizzle）

```bash
docker compose up -d --wait db            # repo 根目錄；只綁在 127.0.0.1:5432，帳號密碼都是 oj
docker compose exec db psql -U oj -d oj   # 進入 psql
docker compose down -v                    # 停止並「刪除所有資料」
```

各表的關係和設計原因見[資料表設計](./schema)；連線數、逾時的設定見[開發環境](./#環境變數)。

## Migration 流程

```bash
# 在 web/，改了 src/db/schema.ts 之後
npm run db:generate   # 在 drizzle/ 產生 SQL，要 commit
npm run db:migrate    # 套用到資料庫
npm run db:studio     # 網頁版資料瀏覽器
```

- 函式與 trigger 不在 `schema.ts` 裡，`db:generate` 不會產生，要在新的 migration 裡手寫。
- 不要用 `db:push`：它不留 migration，正式主機就跟不上。
- 改完要跑 e2e：worker 的 SQL 執行時才檢查。

### Baseline：舊的 migration 已合併

`0000_baseline.sql` 是合併後的整個 schema，新的 migration 從 `0001` 接著編號。

- v0.1.0 之後部署的資料庫不用處理，`db:migrate` 會自動略過它：Drizzle 只看時間戳記，baseline 沿用合併前最後一筆的。所以**不要改它的時間戳記**。
- 更舊的資料庫直接升級會失敗（整批回復，資料不變；`deploy.sh` 會先停下來）。先升到 v0.1.1，再升新版。

## 寫查詢時

- 一律用 Drizzle 或 `` sql`...` ``，值會變成參數；不要用 `sql.raw`。
- 參數化擋得住 SQL injection，**擋不住越權**：「只能看自己的」要自己寫在 `where`。
- 時間用資料庫的 `now()` 比，不用網站主機的時鐘。
- `submissions.code` 可能有 64 KB，列表不要順手選出來。
