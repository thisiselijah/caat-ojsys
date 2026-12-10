# 系統監控

後台「系統監控」（`src/app/dashboard/monitor/`），只有教師可看，每 5 秒更新：

- worker：以 `pg_stat_activity` 中 `LISTEN "submissions"` 的連線判斷，代表「連著資料庫」，不代表一定評測得動。
  網站與 worker 用不同 DB 帳號時，網站的帳號需要 `pg_monitor`。
- go-judge：由**網站伺服器**呼叫 `/version`；網站與 worker 用的網址可能不同（`GO_JUDGE_URL`）。
- 佇列：超過 30 秒沒人處理、等待超過 2 分鐘、租約過期時標紅。另列出 24 小時統計與最近 7 天的 SE。
- 不會主動通知，要開著頁面才看得到。
