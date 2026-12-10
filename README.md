# CAAT OJ
CAAT Lab 的線上評測系統，支援 C11、C++17 與 Python 3.12（函式題只支援 C++）。

## 系統架構
```bash
caat-ojsys
├── e2e
├── go-judge # sandbox 
├── web      # frontend
└── worker   # manage judge tasks
```

| 目錄 | 內容 |
|--|--|
| `web/` | Next.js 網站：學生端、管理後台、測試 API |
| `worker/` | Rust 評測 worker，以 `submissions` 表當佇列 |
| `e2e/` | 端對端測試 |
| `compose.yaml` | 開發環境：PostgreSQL、Mailpit、go-judge、worker |

## 資料庫 Schemas

`<placeholder>`


## 部署

建議部署在一台 Linux VM：Nginx 和網站直接跑在主機上，PostgreSQL、go-judge、worker 用 Docker Compose。不能用 Vercel 這類 serverless 或不允許特權容器的平台，因為 go-judge 沙箱需要 `privileged`，而且測試的限流存在網站程序的記憶體裡（只能跑一個網站程序）。

```
Internet ─443─> Nginx ──> Next.js 127.0.0.1:3000 ─┬─> PostgreSQL 127.0.0.1:5432
                                                  ├─> go-judge   127.0.0.1:5050（測試、監控）
                                                  └─> SMTP
                judge worker ── data 網路 ──> PostgreSQL（同時是佇列）
                             └─ sandbox 網路 ─> go-judge
```

### 需要準備

- **主機**：x86-64 Linux、cgroup v2（例如 Ubuntu 24.04）。建議 8 vCPU／16 GB RAM／50 GB 磁碟（依同時 2 個評測加 4 個測試估算，未經壓測），最低約 4 vCPU／8 GB。
- **軟體**：Docker Engine + Compose v2、Node.js 26、Nginx、Git、OpenSSL。
- **對外**：網域、TLS 憑證、可寄信的 SMTP。防火牆只開 22、80、443。
- **帳號**：一個不在 `docker` 群組的系統使用者 `oj`，擁有 `/opt/caat-oj`。下文「管理員」指能用 `sudo docker` 的帳號。

`compose.yaml` 是開發用的，沒有網站服務，也包含 Mailpit。正式環境照下面的步驟加上覆寫檔，而且啟動時一律指定服務名稱。

### 1. 取得程式

```bash
git clone -b <分支> <repo 位址> /opt/caat-oj
```

沒有 remote 時可以用 bundle：在開發機執行 `git bundle create caat-oj.bundle <分支>`，複製到主機後 `git clone -b <分支> caat-oj.bundle /opt/caat-oj`。`go-judge` submodule 不需要抓，映像會直接下載官方版本。

### 2. 設定（以 `oj` 執行）

新增 `/opt/caat-oj/compose.prod.yaml`，讓特權沙箱碰不到資料庫，並限制容器 log 大小：

```yaml
x-logging: &logging
  driver: json-file
  options: { max-size: 10m, max-file: "5" }
services:
  db: { networks: [data], logging: *logging }
  go-judge: { networks: [sandbox], logging: *logging }
  worker: { networks: [data, sandbox], logging: *logging }
networks:
  data:
  sandbox:
```

產生密鑰並寫入兩個設定檔（兩者都已被 git 忽略）：

```bash
cd /opt/caat-oj
umask 077
DB=$(openssl rand -hex 24)

cat > .env <<EOF
COMPOSE_FILE=compose.yaml:compose.prod.yaml
POSTGRES_PASSWORD=$DB
WORKER_CONCURRENCY=2
EOF

cat > web/.env.local <<EOF
DATABASE_URL=postgres://oj:$DB@127.0.0.1:5432/oj
SESSION_SECRET=$(openssl rand -hex 32)
GO_JUDGE_URL=http://127.0.0.1:5050
APP_URL=https://oj.example.edu.tw
STUDENT_EMAIL_DOMAIN=example.edu.tw
SMTP_URL=smtp://USER:PASSWORD@smtp.example.edu.tw:587
MAIL_FROM="CAAT OJ <no-reply@example.edu.tw>"
EOF
```

- **務必設定 `POSTGRES_PASSWORD`**，不設會用 compose 裡的弱預設值。資料庫第一次建立後再改 `.env` 不會改到資料庫裡的密碼。
- 密碼和密鑰用 hex 是刻意的：Next.js 會展開值裡的 `$`，含 `$` 的密碼會被改掉。SMTP 帳密有特殊字元時要 percent-encode。
- `WORKER_CONCURRENCY` 是同時評測的份數，每份編譯最多用 1 GB 記憶體。

### 3. 啟動

順序不能換：資料庫要先起來，schema 建好才能啟動 worker。

```bash
# 管理員：只啟動資料庫和沙箱（不帶服務名稱會連 Mailpit 一起啟動）
cd /opt/caat-oj
sudo docker compose up -d --build --wait db go-judge

# oj：devDependencies 也要裝，build 和 migration 都需要
cd /opt/caat-oj/web
npm ci
npm run build
npm run db:migrate
npm run user:create -- <教師帳號> teacher

# 管理員：啟動 worker
cd /opt/caat-oj
sudo docker compose up -d --build worker
```

`user:create` 會要求輸入密碼；之後要重設教師密碼用 `npm run user:password -- <帳號>`。

用 systemd 跑網站，`/etc/systemd/system/caat-oj.service`：

```ini
[Unit]
Description=CAAT OJ web
Wants=docker.service
After=network.target docker.service

[Service]
User=oj
WorkingDirectory=/opt/caat-oj/web
Environment=NODE_ENV=production
ExecStart=/usr/bin/node node_modules/next/dist/bin/next start -H 127.0.0.1 -p 3000
Restart=always

[Install]
WantedBy=multi-user.target
```

```bash
sudo systemctl daemon-reload
sudo systemctl enable --now docker caat-oj
```

### 4. Nginx

```nginx
server {
  listen 80;
  server_name oj.example.edu.tw;
  return 301 https://$host$request_uri;
}

server {
  listen 443 ssl;
  server_name oj.example.edu.tw;
  ssl_certificate     /path/to/fullchain.pem;
  ssl_certificate_key /path/to/privkey.pem;

  client_max_body_size 10m;                        # 預設 1m，上傳測資會 413

  location / {
    proxy_pass http://127.0.0.1:3000;
    proxy_http_version 1.1;
    proxy_set_header Host              $http_host;   # 錯了所有表單（Server Actions）都會失敗
    proxy_set_header X-Forwarded-Host  $http_host;
    proxy_set_header X-Forwarded-Proto https;
    proxy_set_header X-Real-IP         $remote_addr;  # 考試的 IP 限制用；會覆蓋用戶端自己送的值
    proxy_buffering off;                           # 頁面是串流回應
    proxy_read_timeout 120s;
  }
}
```

一定要走 HTTPS：正式模式的登入 cookie 帶 `Secure`，用 `http://IP` 會登不進去。Postgres（5432）和 go-judge（5050）只綁在 127.0.0.1，不要對外開放。

### 5. 上線驗收

1. 用教師帳號登入，「系統監控」的資料庫、go-judge、worker 都是綠的。
2. 在「系統設定」寄一封測試信。**go-judge 網址請留空**：網站和 worker 連 go-judge 的位址不同（`127.0.0.1:5050` 與 `go-judge:5050`），填了會同時覆蓋兩邊。
3. 建一題並「儲存並驗證」，確認參考解 AC。
4. 用一個學生帳號走完邀請、收信、測試、提交。

### 腳本

`scripts/` 底下的腳本把下面的步驟包起來，從哪個目錄執行都可以（都有 `--help`）。用擁有程式目錄的 `oj` 帳號執行；
`oj` 不在 docker 群組時加上 `DOCKER="sudo docker"`。

| 腳本 | 做什麼 |
|--|--|
| `scripts/deploy.sh` | 第一次設定完成後的部署與每次更新：檢查設定 → 備份 → 起資料庫與沙箱 → 停網站與 worker → `npm ci`、build、migration → 重建 worker → 啟動網站 → 確認有回應。`--dry-run` 只檢查設定並列出步驟 |
| `scripts/export.sh` | 匯出資料庫到 `~/caat-oj-backups/oj-<日期>-<時間>.dump`（權限 600，匯出後會驗證能讀回）；`-o 檔案` 指定位置，`--sql` 匯出成 SQL |
| `scripts/clean.sh` | 清空所有資料（帳號、課程、題目、提交…），保留資料表結構與 migration 紀錄，id 從 1 重新開始。會先自動備份，並要求輸入資料庫名稱確認；`--keep-settings` 保留系統設定。清空後要用 `npm run user:create` 重建教師帳號 |

更新時：`git pull` 之後執行 `scripts/deploy.sh`。

### 備份與還原

```bash
cd /opt/caat-oj

# 備份：建議每天執行並複製到另一台機器。內容含密碼雜湊和 SMTP 設定，不要放在 repo 目錄裡
scripts/export.sh        # 等同：(umask 077; sudo docker compose exec -T db pg_dump -U oj -Fc oj > ~/oj-$(date +%F).dump)

# 還原：先停網站和 worker
sudo systemctl stop caat-oj && sudo docker compose stop worker
sudo docker compose exec -T db pg_restore -U oj -d oj --clean --if-exists --single-transaction < <備份檔>
sudo docker compose start worker && sudo systemctl start caat-oj
```

**不要執行 `docker compose down -v`**，那會刪掉資料庫的 volume。

### 更新

會停機幾分鐘，依序執行：

```bash
cd /opt/caat-oj
# 1. 備份（見上）
# 2. 停網站和 worker
sudo systemctl stop caat-oj && sudo docker compose stop worker
# 3. 取得新版（oj）
git pull                      # 或 git pull <bundle> <分支>
# 4. 安裝、建置、migration（oj）
cd web && npm ci && npm run build && npm run db:migrate && cd ..
# 5. 重建並啟動 worker、啟動網站（管理員）
sudo docker compose up -d --build worker
sudo systemctl start caat-oj
```

### 給學生使用前

- **登入只依帳號限流**，沒有依 IP。請在 Nginx 加 `limit_req`，門檻要放寬，校內常有多人共用同一個對外 IP。
- **函式題的評測 main 不要放答案或機密**：學生的程式編譯時讀不到它的原始碼，但兩者編譯成同一個程式，裡面的常數仍可能被學生程式取出。
- **特權沙箱與資料庫在同一台主機**。網路已隔離，但正式考試建議把 go-judge 拆到另一台 VM。
- **截止前湧入時會排隊**：預設同時評測 2 份，簡單題約每分鐘 60 份，可視 CPU 調高 `WORKER_CONCURRENCY`。
- 沒有內建告警，請自行監看「系統監控」或主機資源。
