# 部署

建議部署在一台 Linux VM：Nginx 和網站直接跑在主機上，PostgreSQL、go-judge、worker 用 Docker Compose。不能用 Vercel 這類 serverless 或不允許特權容器的平台，因為 go-judge sandbox 需要 `privileged`，而且測試的流量限制存在網站的 process 記憶體裡（只能跑一個網站的 process）。

```
Internet ─443─> Nginx ──> Next.js 127.0.0.1:3000 ─┬─> PostgreSQL 127.0.0.1:5432
                                                  ├─> go-judge   127.0.0.1:5050（測試、監控）
                                                  ├─> tikz       127.0.0.1:5070（Markdown 裡的 TikZ 圖）
                                                  └─> SMTP
                judge worker ── data 網路 ──> PostgreSQL（同時是佇列）
                             └─ sandbox 網路 ─> go-judge
```

## 需要準備

- **主機**：x86-64 Linux、cgroup v2（例如 Ubuntu 24.04）。建議 8 vCPU／16 GB RAM／50 GB 磁碟（依同時 2 個 judge 加 4 個測試估算，未經壓力測試），最低約 4 vCPU／8 GB。
  只有 Windows 或 Mac 的機器時，在上面開一台 Ubuntu 虛擬機當主機，見[主機是 Windows 或 macOS](./vm-host)。
- **軟體**：Docker Engine + Compose v2、Node.js 22.18 以上、Nginx、Git、OpenSSL。用安裝工具時只要先有 Git，其他缺的它會問要不要用 apt 安裝。
- **對外**：網域、TLS 憑證、可寄信的 SMTP。防火牆對內只開 22、80、443；主機要能連外 HTTPS（npm、Docker Hub、build 時下載中文字型的 Google Fonts，以及第一次建置 tikz 容器時下載約 60 MB 的 TeX Live，見 [tikz/README.md](https://github.com/thisiselijah/caat-ojsys/blob/main/tikz/README.md)）。
- **帳號**：
  - `oj`：系統帳號，擁有 `/opt/caat-oj` 並執行網站；這個帳號**不能 sudo，也不在 `docker` 群組**，網站被入侵時也拿不到 root。
  - 管理員：可以 sudo 的一般帳號，執行安裝與 `scripts/` 的腳本（docker、systemctl 透過 sudo，git、npm 以 `oj` 執行）。

`compose.yaml` 是開發用的，沒有網站服務，也包含 Mailpit。正式環境照下面的步驟加上覆寫檔，而且啟動時一律指定服務名稱。
