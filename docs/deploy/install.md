# 第一次安裝

## 取得程式

```bash
git clone -b <分支> <repo 位址> /opt/caat-oj
```

沒有 remote 時可以用 bundle：在開發機執行 `git bundle create caat-oj.bundle <分支>`，複製到主機後 `git clone -b <分支> caat-oj.bundle /opt/caat-oj`。`go-judge` submodule 不需要抓，映像會直接下載官方版本。

## 設定（以 `oj` 執行）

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

## 啟動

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

## Nginx {#nginx}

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

## 上線驗收

1. 用教師帳號登入，「系統監控」的資料庫、go-judge、worker 都是綠的。
2. 在「系統設定」寄一封測試信。**go-judge 網址請留空**：網站和 worker 連 go-judge 的位址不同（`127.0.0.1:5050` 與 `go-judge:5050`），填了會同時覆蓋兩邊。
3. 建一題並「儲存並驗證」，確認參考解 AC。
4. 用一個學生帳號走完邀請、收信、測試、提交。
