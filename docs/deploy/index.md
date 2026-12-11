# 部署

建議部署在一台 Linux VM：Nginx 和網站直接跑在主機上，PostgreSQL、go-judge、worker 用 Docker Compose。不能用 Vercel 這類 serverless 或不允許特權容器的平台，因為 go-judge 沙箱需要 `privileged`，而且測試的限流存在網站程序的記憶體裡（只能跑一個網站程序）。

```
Internet ─443─> Nginx ──> Next.js 127.0.0.1:3000 ─┬─> PostgreSQL 127.0.0.1:5432
                                                  ├─> go-judge   127.0.0.1:5050（測試、監控）
                                                  └─> SMTP
                judge worker ── data 網路 ──> PostgreSQL（同時是佇列）
                             └─ sandbox 網路 ─> go-judge
```

## 需要準備

- **主機**：x86-64 Linux、cgroup v2（例如 Ubuntu 24.04）。建議 8 vCPU／16 GB RAM／50 GB 磁碟（依同時 2 個評測加 4 個測試估算，未經壓測），最低約 4 vCPU／8 GB。
- **軟體**：Docker Engine + Compose v2、Node.js 26、Nginx、Git、OpenSSL。
- **對外**：網域、TLS 憑證、可寄信的 SMTP。防火牆只開 22、80、443。
- **帳號**：一個不在 `docker` 群組的系統使用者 `oj`，擁有 `/opt/caat-oj`。下文「管理員」指能用 `sudo docker` 的帳號。

`compose.yaml` 是開發用的，沒有網站服務，也包含 Mailpit。正式環境照下面的步驟加上覆寫檔，而且啟動時一律指定服務名稱。
