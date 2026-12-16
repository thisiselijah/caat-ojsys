# 部署

建議部署在一台 Linux VM：Nginx 和網站直接跑在主機上，PostgreSQL、go-judge、worker 用 Docker Compose。不能用 Vercel 這類 serverless 或不允許特權容器的平台，因為 go-judge sandbox 需要 `privileged`，而且測試的流量限制存在網站的 process 記憶體裡（只能跑一個網站的 process）。

<center>
<img src="./assets/arch.jpg"/>
</center>

## 需要準備

- **主機**：x86-64 Linux、cgroup v2（例如 Ubuntu 24.04）。建議 8 vCPU／16 GB RAM／50 GB 磁碟，最低 4 vCPU／6 GB。
  4 vCPU／6 GB 的虛擬機實測過 100 個學生同時作答：記憶體最多用到約 2.5 GB；瓶頸是 CPU（每分鐘約評 70 份），多給 CPU 評得更快，見[壓力測試](/dev/testing#壓力測試)。
  4 GB 沒試過：同時評測的程式各自可以用到題目的記憶體上限，主機又沒有 swap，不建議。
  只有 Windows 或 Mac 的機器時，在上面開一台 Ubuntu 虛擬機當主機，見[主機是 Windows 或 macOS](./vm-host)。
- **軟體**：Docker Engine + Compose v2、Node.js 22.18 以上、Nginx、Git、OpenSSL。用安裝工具時只要先有 Git，其他缺的它會問要不要用 apt 安裝。
- **對外**：網域、TLS 憑證、可寄信的 SMTP。防火牆對內只開 22、80、443；主機要能連外 HTTPS（npm、Docker Hub、build 時下載中文字型的 Google Fonts，以及第一次建置 tikz 容器時下載約 60 MB 的 TeX Live，見 [tikz/README.md](https://github.com/thisiselijah/caat-ojsys/blob/main/tikz/README.md)）。
- **帳號**：
  - `oj`：系統帳號，擁有 `/opt/caat-oj` 並執行網站；這個帳號**不能 sudo，也不在 `docker` 群組**，網站被入侵時也拿不到 root。
  - 管理員：可以 sudo 的一般帳號，執行安裝與 `scripts/` 的腳本（docker、systemctl 透過 sudo，git、npm 以 `oj` 執行）。

`compose.yaml` 是開發用的，沒有網站服務，也包含 Mailpit。正式環境照下面的步驟加上覆寫檔，而且啟動時一律指定服務名稱。
