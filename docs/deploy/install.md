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
# 限流只算 POST（登入、提交、測試、各種表單）；瀏覽頁面和輪詢提交結果不受影響。
# map 和 limit_req_zone 要放在 server { } 外面（conf.d/、sites-enabled/ 裡的檔案本來就在 http { } 裡）。
map $request_method $oj_post {
  POST    $binary_remote_addr;
  default "";                                      # 空值不計數
}
map $request_method $oj_login {                    # 首頁的 POST = 登入、忘記密碼、登出
  POST    $binary_remote_addr;
  default "";
}
limit_req_zone $oj_post  zone=oj_post:10m  rate=10r/s;
limit_req_zone $oj_login zone=oj_login:10m rate=3r/s;

# 用 IP 或其他網域名稱連進來的一律不理：HTTPS 在握手時就拒絕，HTTP 直接斷線。
# 只有用 server_name 的網域才拿得到 OJ。ssl_reject_handshake 需要 Nginx 1.19.4 以上。
server {
  listen 80 default_server;
  listen [::]:80 default_server;
  listen 443 ssl default_server;
  listen [::]:443 ssl default_server;
  ssl_reject_handshake on;
  return 444;
}

server {
  listen 80;
  listen [::]:80;
  server_name oj.example.edu.tw;
  server_tokens off;
  return 301 https://$host$request_uri;
}

server {
  listen 443 ssl;
  listen [::]:443 ssl;
  http2 on;                                        # Nginx 1.25.1 起的寫法；更舊的版本改成 listen 443 ssl http2;
  server_name oj.example.edu.tw;
  ssl_certificate     /path/to/fullchain.pem;
  ssl_certificate_key /path/to/privkey.pem;

  server_tokens off;                               # 錯誤頁和標頭不露出 Nginx 版本
  # 瀏覽器一年內只用 HTTPS 連這個網址。不要加 includeSubDomains：會連帶影響學校其他子網域
  add_header Strict-Transport-Security "max-age=31536000" always;

  client_max_body_size 10m;                        # 預設 1m，上傳測資會 413

  proxy_http_version 1.1;
  proxy_set_header Host              $http_host;   # 錯了所有表單（Server Actions）都會失敗
  proxy_set_header X-Forwarded-Host  $http_host;
  proxy_set_header X-Forwarded-Proto https;
  proxy_set_header X-Real-IP         $remote_addr; # 考試的 IP 限制用；會覆蓋用戶端自己送的值
  proxy_buffering off;                             # 頁面是串流回應
  proxy_read_timeout 120s;
  limit_req_status 429;

  # 登入：每個 IP 每秒 3 次，超過的先排隊（最多 100 個），不直接拒絕
  location = / {
    limit_req zone=oj_login burst=100;
    proxy_pass http://127.0.0.1:3000;
  }

  # 其他：每個 IP 每秒 10 次，可瞬間衝到 100 次
  location / {
    limit_req zone=oj_post burst=100 nodelay;
    proxy_pass http://127.0.0.1:3000;
  }
}
```

存成 `/etc/nginx/sites-available/caat-oj`，並移除 Ubuntu 預設的站台。預設站台也宣告了 `default_server`，留著的話 `nginx -t` 會報 duplicate default server：

```bash
sudo ln -s /etc/nginx/sites-available/caat-oj /etc/nginx/sites-enabled/caat-oj
sudo rm /etc/nginx/sites-enabled/default
sudo nginx -t && sudo systemctl reload nginx

# 驗收：第一行要 200；第二行用 IP 連線要失敗（ssl … alert / handshake failure）
curl -sI https://oj.example.edu.tw/ | head -1
curl -skI https://主機的IP/
```

用 Let's Encrypt 時，certbot 的驗證是用正確網域連線，不受預設 server 影響。

`[::]` 那幾行讓 IPv6 也連得進來：網域有 AAAA 紀錄時，有 IPv6 的電腦會優先走 IPv6。如果主機停用了 IPv6，reload 時 error log 會出現 `Address family not supported`，網站也不會套用新設定；這時把 `[::]` 開頭的 `listen` 全部刪掉即可。`nginx -t` 不會實際綁定連接埠，所以檢查不出這個問題。學生用 IPv6 連線時，考場 IP 限制看到的就是 IPv6 位址（按「使用我目前的網路」會取 /64），不用另外設定。

一定要走 HTTPS：正式模式的登入 cookie 帶 `Secure`，用 `http://IP` 會登不進去。Postgres（5432）和 go-judge（5050）只綁在 127.0.0.1，不要對外開放。

**限流的門檻**是以「整間電腦教室共用一個對外 IP、70 人同時登入、同時在截止前提交」估的：

- 登入會排隊，最多等約 25 秒，不會被拒絕。
- 提交可以瞬間衝到 100 次。

如果 Nginx 的 error log 出現大量 `limiting requests`，或學生看到 429，就把 `rate`、`burst` 調高。帳號本身另有密碼錯誤限制（每個帳號 15 分鐘 10 次），Nginx 這層擋的是「同一個來源對大量帳號猜密碼」。

### 前面還有一層代理時

如果學校在 Nginx 前面還有負載平衡器或反向代理，Nginx 看到的 `$remote_addr` 都會是那台代理的 IP，造成兩個問題：

- 考場 IP 限制會變成全部放行或全部擋下。
- 限流會把所有人當成同一個來源。

這時要讓 Nginx 從代理送來的標頭還原真實 IP（Debian、Ubuntu 的 nginx 已內建 realip 模組），加在上面的 `server { }` 裡：

```nginx
set_real_ip_from 10.0.0.5;          # 前面那台代理的 IP（或網段），只寫它
real_ip_header   X-Forwarded-For;   # 依代理實際送的標頭，有的是 X-Real-IP
real_ip_recursive on;
```

**`set_real_ip_from` 只能寫那台代理**，不要寫 `0.0.0.0/0`。否則任何人送出假的 `X-Forwarded-For`，都會被當成真實 IP，考場 IP 限制就能被繞過。

設定好後，到考試的作業設定按「使用我目前的網路」，畫面上應該顯示你電腦的 IP，而不是代理的。

## 上線驗收

1. 用教師帳號登入，「系統監控」的資料庫、go-judge、worker 都是綠的。
2. 在「系統設定」寄一封測試信。**go-judge 網址請留空**：網站和 worker 連 go-judge 的位址不同（`127.0.0.1:5050` 與 `go-judge:5050`），填了會同時覆蓋兩邊。
3. 建一題並「儲存並驗證」，確認參考解 AC。
4. 用一個學生帳號走完邀請、收信、測試、提交。
