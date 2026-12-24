# 第一次安裝

## 用安裝工具

`scripts/install.sh` 會一步步問網域、寄信設定、教師帳號與憑證，確認後照下面的步驟自動裝好。
用可以 sudo 的管理員帳號執行（主機只要有 Git 就能開始，其他軟體缺的話工具會問要不要幫你裝）：

```bash
git clone https://github.com/thisiselijah/caat-ojsys.git    # clone 到哪裡都可以，例如管理員的家目錄
caat-ojsys/scripts/install.sh --dry-run                     # 只問問題並列出步驟，什麼都不改
caat-ojsys/scripts/install.sh
```

要裝 `main` 以外的分支時，clone 加上 `-b <分支>`。

- 開始前會檢查[需要準備](./#需要準備)的軟體。缺 Docker、Node.js、Git、curl、OpenSSL 時會列出來，問要不要用 apt 安裝：
  Docker 用 Docker 官方的套件庫，Node.js 用 NodeSource 的套件庫，其他用 Ubuntu 內建的。目前只支援 Ubuntu、Debian；
  已經有別的方式裝的 Docker（例如 snap）不會去動，請自己補上 Compose。
- 程式會從這個 clone 複製到 `/opt/caat-oj`，跑網站的 `oj` 不需要 repo 的權限。裝的是目前分支已經 commit 的版本。
- 問完所有問題、看過摘要後才開始；中途失敗時修好再執行一次，已完成的步驟會跳過，已產生的設定與密碼會保留。
  在第 4–6 步（資料庫、建置、教師帳號）失敗時，這次建立的資料庫會一起刪掉，下次從空的資料庫重新建立或還原；原本就有的資料庫不會動。
  在最後一步（HTTPS 與 Nginx）失敗時，資料庫與網站都保留，再執行一次不會再問資料、也不會重做，只補做 HTTPS 與 Nginx。
  用 Let's Encrypt 但還查不到網域的 DNS 時，會先用自簽憑證（同時給網域與這台的 IP）裝好，網站暫時用 `https://<IP>` 連線（瀏覽器會警告，信裡的連結要等 DNS 生效）；
  DNS 生效後再執行一次，換成 Let's Encrypt，資料不會重新問、也不會重做。
- DNS 已經生效、但還拿不到憑證時（例如 80 port 沒有對外開放），HTTPS 憑證選「還沒有憑證」：用自簽憑證，只能用網域連線，直接打 IP 會斷線。
  選 Let's Encrypt 但申請失敗時也會先裝成這樣，並說明失敗的原因（公開的 DNS 查不到網域、或原本用的是自己的憑證檔時除外，那時設定不變）。
- 裝好之後也可以再執行一次，用來換憑證、或補上當初跳過的 Nginx：資料庫沿用現有的；版本沒變、網站也有回應時不會重新建置，網站不會停。
  要換成別的資料，先執行 `destroy.sh`。
- `/opt/caat-oj` 的版本比這個 clone 舊時，會問要不要更新。
- 可以選擇還原之前匯出的資料（重新安裝、搬家），這時不會建立新的教師帳號；或全新安裝並匯入題庫（`export.sh --problems-only`，[只匯出題庫](./operations#只匯出題庫)）。
- 一開始先選部署方式：**正式主機**（有網域，長期使用），或**電腦教室，一次性**（只用區網 IP，見[下面](#classroom)）。
- 正式主機的憑證可以用 Let's Encrypt 申請、用現有的憑證檔，或先跳過 Nginx。
- 有 `whiptail`（Ubuntu 內建）時是全螢幕的對話框，沒有時改用一般的文字提問（`--plain` 也一樣）。

裝好後照[快速檢查](#快速檢查)檢查。想先在自己的電腦上試裝，見[在虛擬機測試部署](/dev/vm)。下面是工具做的每一步，要手動安裝、或想知道工具改了什麼時參考。

### 電腦教室，一次性部署 {#classroom}

只在電腦教室用一次（例如考試當天才開的伺服器）、沒有網域時，「部署方式」選「電腦教室，一次性」：

| | 正式主機 | 電腦教室，一次性 |
|--|--|--|
| 網址 | 網域 | 這台主機的區網 IP，例如 `https://192.168.1.10` |
| 憑證 | Let's Encrypt 或現有的憑證檔 | 自動產生給這個 IP 的自簽憑證（一年有效） |
| Nginx | 只接受用網域連線，用 IP 連會被拒絕 | 用 IP 連線；不送 HSTS |
| 寄信 | 設定 SMTP | 不問，也不寄信 |

- 學生的瀏覽器第一次連線會警告憑證不受信任，按「進階」再選繼續前往即可。有些學校電腦被設定成不能略過，事先找一台試。
- 學生帳號用課程裡的「直接建立帳號並加入」建立，不寄驗證信（見[學生註冊](/guide/enrollment)）。
- 安裝當下還是要能連外網（npm、Docker Hub、Google Fonts、GitHub）；裝好後只需要電腦教室的區網。
- 使用當天這個 IP 不能變：開始前用 `hostname -I` 確認一次，過程中不要重開機。主機是虛擬機時要用橋接網路，見[主機是 Windows 或 macOS](./vm-host)。
- 用完後先用 `scripts/export.sh` 匯出成績與提交（[備份與還原](./operations#備份與還原)），再視需要用 `scripts/destroy.sh` 移除。

## 手動安裝

照順序做，大約 30 分鐘：

1. [準備帳號與目錄](#準備帳號與目錄)
2. [設定](#設定)：`compose.prod.yaml`、`.env`、`web/.env.local`
3. [啟動](#啟動)：systemd 服務、`scripts/deploy.sh`、第一個教師帳號
4. [HTTPS 與 Nginx](#nginx)
5. [快速檢查](#快速檢查)

開始前先裝好[需要準備](./#需要準備)的軟體。**Node.js 要裝在系統路徑**（NodeSource 的 apt 套件，或官方檔案解壓到 `/usr/local`）：
`oj` 用不到裝在管理員家目錄的 nvm，`sudo` 也只找 `/usr/bin`、`/usr/local/bin` 這類路徑。

下面的指令都由**可以 sudo 的管理員帳號**執行；需要 `oj` 身分的步驟用 `sudo -u oj`。

## 準備帳號與目錄

網站由系統帳號 `oj` 執行，它擁有程式目錄，但**不能 sudo，也不在 docker 群組**：網站被入侵時，入侵者拿不到 root。

```bash
sudo useradd --system --create-home --home-dir /var/lib/caat-oj --shell /usr/sbin/nologin oj
sudo install -d -o oj -g oj /opt/caat-oj
cd /opt    # oj 進不去管理員的家目錄，在那裡執行 sudo -u oj git 會失敗
sudo -u oj git clone https://github.com/thisiselijah/caat-ojsys.git /opt/caat-oj
```

repo 是私人的，clone 時要輸入有權限的 GitHub 帳號與 personal access token。不想把 token 交給 `oj` 時改用 bundle：在開發機執行 `git bundle create caat-oj.bundle <分支>`，複製到主機的 `/tmp`，
再 `sudo -u oj git clone -b <分支> /tmp/caat-oj.bundle /opt/caat-oj`。`go-judge` submodule 不用抓，映像會直接下載官方版本。

## 設定

新增 `compose.prod.yaml`，讓特權 sandbox 和畫 TikZ 圖的容器碰不到資料庫，並限制容器 log 大小：

```bash
cd /opt/caat-oj
sudo -u oj tee compose.prod.yaml >/dev/null <<'EOF'
x-logging: &logging
  driver: json-file
  options: { max-size: 10m, max-file: "5" }
services:
  db: { networks: [data], logging: *logging }
  go-judge: { networks: [sandbox], logging: *logging }
  worker: { networks: [data, sandbox], logging: *logging }
  tikz: { networks: [tikz], logging: *logging }
networks:
  data:
  sandbox:
  tikz:
EOF
```

產生密碼與密鑰，寫入兩個設定檔。兩個檔案都不在 git 裡，權限 600，只有 `oj` 能讀：

```bash
cd /opt/caat-oj
DB=$(openssl rand -hex 24)

sudo -u oj sh -c 'umask 077; cat > .env' <<EOF
COMPOSE_FILE=compose.yaml:compose.prod.yaml
POSTGRES_PASSWORD=$DB
WORKER_CONCURRENCY=$(( $(nproc) > 1 ? $(nproc) - 1 : 1 ))
EOF

sudo -u oj sh -c 'umask 077; cat > web/.env.local' <<EOF
DATABASE_URL=postgres://oj:$DB@127.0.0.1:5432/oj
SESSION_SECRET=$(openssl rand -hex 32)
GO_JUDGE_URL=http://127.0.0.1:5050
APP_URL=https://oj.example.edu.tw
STUDENT_EMAIL_DOMAIN=example.edu.tw
SMTP_URL=smtp://USER:PASSWORD@smtp.example.edu.tw:587
MAIL_FROM="CAAT OJ <no-reply@example.edu.tw>"
EOF
```

- `.env` 給 Docker Compose（資料庫與 worker），`web/.env.local` 給網站。兩邊的資料庫密碼必須一樣，`deploy.sh` 會檢查。
- **一定要設 `POSTGRES_PASSWORD`**，不設會用 compose 裡的弱預設值。資料庫第一次建立後，再改 `.env` 不會改到資料庫裡的密碼。
- 密碼和密鑰用 hex 是刻意的：Next.js 會展開值裡的 `$`，含 `$` 的密碼會被改掉。SMTP 帳密有特殊字元時要 percent-encode。
- `WORKER_CONCURRENCY` 是同時評測幾份，設成 CPU 數減 1（上面的指令就是這樣算的）。原因與相關設定見[評測 worker](../dev/worker#設定)。

## 啟動

用 systemd 跑網站。`ExecStart` 的路徑換成 `command -v node` 的結果：

```bash
sudo tee /etc/systemd/system/caat-oj.service >/dev/null <<'EOF'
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
EOF
sudo systemctl daemon-reload
sudo systemctl enable docker caat-oj    # 只設成開機啟動，網站由 deploy.sh 第一次啟動
```

用部署腳本完成第一次部署（之後每次更新也用它，見[日常維運](./operations)），再建立第一個教師帳號。
要沿用之前匯出的資料（重新安裝、搬家）時改照[搬家與重新安裝](./migrate#重新安裝後使用原本的資料)：先還原，再執行 `deploy.sh`。

```bash
cd /opt/caat-oj
scripts/deploy.sh --dry-run    # 只檢查設定，什麼都不改
scripts/deploy.sh              # 起資料庫與 sandbox → npm ci、build、migration → 起 worker → 起網站
cd web && sudo -u oj -H npm run user:create -- <教師帳號> teacher
```

- `deploy.sh` 照正確的順序啟動：資料庫先起來，schema 建好才啟動 worker。不會啟動開發用的 Mailpit。
- build 時會從 Google Fonts 下載中文字型，主機要能連外 HTTPS；腳本會先檢查。
- 也會從 GitHub 下載學生用的 C/C++ 參考文件（cppreference 的離線版，約 350 MB）。下載失敗不影響網站，
  只是編輯器旁沒有「C++ 參考」，下次部署會再試。
- `user:create` 會要求輸入密碼。之後重設教師密碼用 `sudo -u oj -H npm run user:password -- <帳號>`（同樣在 `web/` 執行）。

到這裡網站已經在 `127.0.0.1:3000` 跑起來，但外面還連不到：要接著設定 Nginx。

## HTTPS 與 Nginx {#nginx}

### 憑證

先準備好網域的 TLS 憑證：學校提供的，或用 Let's Encrypt 申請。用 Let's Encrypt 時，**趁 Ubuntu 預設站台還在**
（它在 80 port 提供 `/var/www/html`）先申請；下面的設定會保留這個驗證路徑，讓憑證能自動續期：

```bash
sudo apt install certbot
sudo certbot certonly --webroot -w /var/www/html -d oj.example.edu.tw
# 憑證在 /etc/letsencrypt/live/oj.example.edu.tw/

# certbot 續期只會換掉檔案，Nginx 要 reload 才會用新的憑證；少了這個，第一張憑證到期（90 天）後網站會出現憑證錯誤
sudo tee /etc/letsencrypt/renewal-hooks/deploy/caat-oj-nginx >/dev/null <<'EOF'
#!/bin/sh
nginx -t -q && systemctl reload nginx
EOF
sudo chmod 755 /etc/letsencrypt/renewal-hooks/deploy/caat-oj-nginx
```

用學校的憑證檔時沒有自動續期：到期前換掉檔案，再執行 `sudo systemctl reload nginx`。

### 設定檔

```nginx
# 流量限制只算 POST（登入、提交、測試、各種表單）；瀏覽頁面和輪詢提交結果不受影響。
# 登入後依帳號（session cookie）分隊：整間教室常共用一個對外 IP（NAT），依 IP 會互相拖累。
# cookie 可以偽造，所以每個 IP 另有一個寬鬆的總上限。
# map 和 limit_req_zone 要放在 server { } 外面（conf.d/、sites-enabled/ 裡的檔案本來就在 http { } 裡）。
map $request_method $oj_post_ip {                  # 所有 POST，依 IP
  POST    $binary_remote_addr;
  default "";                                      # 空值不計數
}
map "$request_method:$cookie_session" $oj_post_user {   # 登入後的 POST，依帳號
  "~^POST:."  $cookie_session;
  default     "";
}
map "$request_method:$cookie_session" $oj_post_guest {  # 沒登入的 POST（註冊、重設密碼），依 IP
  "POST:"     $binary_remote_addr;
  default     "";
}
limit_req_zone $oj_post_ip    zone=oj_signin:10m rate=10r/s; # 首頁的 POST = 登入、忘記密碼、登出
limit_req_zone $oj_post_ip    zone=oj_ip:10m    rate=100r/s; # 每個 IP 的總上限
limit_req_zone $oj_post_user  zone=oj_user:20m  rate=5r/s;   # 提交、各種表單
limit_req_zone $oj_post_user  zone=oj_test:20m  rate=2r/s;   # 「測試」，不吃提交的額度
limit_req_zone $oj_post_guest zone=oj_guest:10m rate=10r/s;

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
  # Let's Encrypt 續期時從這裡驗證；用學校的憑證時可以刪掉這行
  location /.well-known/acme-challenge/ { root /var/www/html; }
  location / { return 301 https://$host$request_uri; }
}

server {
  # Ubuntu 24.04 的 Nginx 1.24 只認這種寫法；1.25.1 以上可改成 listen 443 ssl; 加一行 http2 on;（不改也能用，只會有 deprecated 警告）
  listen 443 ssl http2;
  listen [::]:443 ssl http2;
  server_name oj.example.edu.tw;
  ssl_certificate     /etc/letsencrypt/live/oj.example.edu.tw/fullchain.pem;
  ssl_certificate_key /etc/letsencrypt/live/oj.example.edu.tw/privkey.pem;

  server_tokens off;                               # 錯誤頁和標頭不露出 Nginx 版本
  proxy_hide_header X-Powered-By;                  # 也不露出後面是 Next.js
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

  # 登入：每個 IP 每秒 10 次，超過的先排隊（最多 300 個），不直接拒絕
  location = / {
    limit_req zone=oj_signin burst=300;
    proxy_pass http://127.0.0.1:3000;
  }

  # 「測試」：每個帳號每秒 2 次，可瞬間 10 次
  location = /api/test {
    limit_req zone=oj_test  burst=10  nodelay;
    limit_req zone=oj_guest burst=100 nodelay;
    limit_req zone=oj_ip    burst=400 nodelay;
    proxy_pass http://127.0.0.1:3000;
  }

  # 其他：每個帳號每秒 5 次，可瞬間 20 次；沒登入的每個 IP 每秒 10 次；每個 IP 合計每秒 100 次
  location / {
    limit_req zone=oj_user  burst=20  nodelay;
    limit_req zone=oj_guest burst=100 nodelay;
    limit_req zone=oj_ip    burst=400 nodelay;
    proxy_pass http://127.0.0.1:3000;
  }
}
```

把 `oj.example.edu.tw` 換成你的網域（共 4 處），存成 `/etc/nginx/sites-available/caat-oj`，再移除 Ubuntu 預設的站台：
它也宣告了 `default_server`，留著的話 `nginx -t` 會報 duplicate default server。

```bash
sudo ln -s /etc/nginx/sites-available/caat-oj /etc/nginx/sites-enabled/caat-oj
sudo rm /etc/nginx/sites-enabled/default
sudo nginx -t && sudo systemctl reload nginx

# 驗收：第一行要 200；第二行用 IP 連線要失敗（ssl … alert / handshake failure）
curl -sI https://oj.example.edu.tw/ | head -1
curl -skI https://主機的IP/
# 用 Let's Encrypt 時，確認續期走得通
sudo certbot renew --dry-run --run-deploy-hooks
```

- **一定要走 HTTPS**：正式環境的登入 cookie 帶 `Secure`，用 `http://IP` 會登不進去。
- PostgreSQL（5432）、go-judge（5050）和畫 TikZ 圖的容器（5070）只綁在 127.0.0.1，不要對外開放；防火牆只開 22、80、443。
- `[::]` 那幾行讓 IPv6 也連得進來：網域有 AAAA 紀錄時，有 IPv6 的電腦會優先走 IPv6。學生用 IPv6 連線時，
  考場 IP 限制看到的就是 IPv6 位址（按「使用我目前的網路」會取 /64），不用另外設定。
  如果主機停用了 IPv6，reload 時 error log 會出現 `Address family not supported`，網站也不會套用新設定；
  這時把 `[::]` 開頭的 `listen` 全部刪掉。`nginx -t` 不會實際綁定連接埠，所以檢查不出這個問題。

### 流量限制的門檻

上面的設定已經考慮到整間電腦教室共用一個對外 IP：100 個學生同時登入、在截止前一起提交，都不會被擋。
通常不用改；學生看到「請求太頻繁」時，再請開發者照[流量限制](../dev/features#流量限制)調整。

**已經安裝好的主機要更新這份設定時**（`deploy.sh` 不會動 Nginx）：

1. 把上面的內容更新到 `/etc/nginx/sites-available/caat-oj`，網域與憑證路徑照舊。
2. 執行 `sudo nginx -t && sudo systemctl reload nginx`。
3. 執行 `sudo tail -3 /var/log/nginx/error.log`，**確認沒有 `[emerg]`**。有的話代表新設定沒有生效，網站還在用舊的：
   把那一行訊息交給開發者。

### 前面還有一層代理時

如果學校在 Nginx 前面還有負載平衡器或反向代理，Nginx 看到的 `$remote_addr` 都會是那台代理的 IP，造成兩個問題：

- 考場 IP 限制會變成全部放行或全部擋下。
- 流量限制會把所有人當成同一個來源。

這時要讓 Nginx 從代理送來的標頭還原真實 IP（Debian、Ubuntu 的 nginx 已內建 realip 模組），加在上面 443 的 `server { }` 裡：

```nginx
set_real_ip_from 10.0.0.5;          # 前面那台代理的 IP（或網段），只寫它
real_ip_header   X-Forwarded-For;   # 依代理實際送的標頭，有的是 X-Real-IP
real_ip_recursive on;
```

**`set_real_ip_from` 只能寫那台代理**，不要寫 `0.0.0.0/0`。否則任何人送出假的 `X-Forwarded-For`，都會被當成真實 IP，考場 IP 限制就能被繞過。

設定好後，到考試的作業設定按「使用我目前的網路」，畫面上應該顯示你電腦的 IP，而不是代理的。

## 快速檢查

1. 用教師帳號登入，「系統監控」最上面顯示「可以 Judge」，Judge worker、go-judge、Judge queue 三張卡片都是綠的（頁面打得開，就表示資料庫正常）。
2. 在「系統設定」寄一封測試信。**go-judge 網址留空**：網站和 worker 連 go-judge 的位址不同（`127.0.0.1:5050` 與 `go-judge:5050`），填了會同時覆蓋兩邊。
3. 建一題並「儲存並驗證」，確認參考解 AC。
4. 用一個學生帳號走完邀請、收信、測試、提交。
5. 執行 `scripts/loadtest.sh`，確認扛得住一整班同時使用（[效能測試](./operations#效能測試)）。
6. 設定每天備份並複製到另一台機器（[備份與還原](./operations#備份與還原)），再看過[給學生使用前](./operations#給學生使用前)的注意事項。

## 附錄：安裝腳本會問的項目 {#install-questions}

`scripts/install.sh` 會先把下面的問題問完、列出摘要讓你確認，確認後才開始安裝。中途停掉再執行一次，已經完成的部分會沿用，不會重問設定檔裡已有的值。

### 開始前先準備

| 要準備的 | 什麼時候需要 | 去哪裡要 |
|--|--|--|
| 網域，且 DNS 已經指到這台主機 | 正式主機 | 學校計算機中心。電腦教室也可以請他們在校內 DNS 加一筆，就能改用正式主機模式 |
| HTTPS 憑證檔（fullchain 與私鑰） | 正式主機、不用 Let's Encrypt 時 | 學校提供的憑證，很多學校有 `*.學校網域` 的萬用憑證 |
| 寄信用的 SMTP 主機、帳號、密碼 | 正式主機、要寄邀請與重設密碼信 | 學校信箱管理者；Gmail 等要用「應用程式密碼」 |
| 這台主機在教室網路的 IP | 電腦教室 | 在主機上執行 `hostname -I`；使用當天不能變 |
| 之前匯出的 `.dump` 檔 | 重新安裝或搬家 | `scripts/export.sh` 或 `destroy.sh` 匯出的檔案 |
| 題庫匯出檔（`.sql`） | 只要題目，不要帳號和提交 | 舊主機上執行 `scripts/export.sh --problems-only`，見[只匯出題庫](./operations#只匯出題庫) |
| 第一個教師帳號的密碼 | 全新安裝（含匯入題庫） | 自己決定，至少 12 個字元，不能太常見或包含帳號 |

### 問題與建議值

| 問題 | 什麼時候問 | 說明 | 建議值 |
|--|--|--|--|
| 要用 apt 安裝缺少的軟體嗎 | 主機缺 Docker、Node.js 等時 | 列出缺的軟體和會加入的套件庫（Docker、NodeSource）。選「否」就停下，自己裝好再執行 | 是 |
| 部署方式 | 一定問 | **正式主機**：用網域連線、正式憑證、可以寄信，長期使用。**電腦教室**：用區網 IP 連線、自簽憑證、不寄信，例如考試當天才開的伺服器 | 有網域就選正式主機 |
| 資料 | 一定問 | 全新安裝；全新安裝並匯入題庫（只有題目和測資）；或還原之前匯出的資料（全部） | 第一次裝選全新安裝 |
| 題庫匯出檔的路徑 | 選了匯入題庫 | `export.sh --problems-only` 匯出的 `.sql` 檔，輸入方式同下 | 預設是 `~/caat-oj-backups` 裡最新的 `oj-problems-*.sql` |
| 匯出檔的路徑 | 選了還原 | 要還原的 `.dump` 檔，要在這台主機上（在別台電腦的先用 `scp` 傳過來）。可以用 `~` 開頭、加引號，或直接把檔案拖進終端機 | 預設是 `~/caat-oj-backups` 裡最新的一個：檔案放那裡就直接按 Enter |
| 學生連線用的 IP | 電腦教室 | 學生在瀏覽器打的位址。畫面會列出這台主機所有的 IPv4 | 和學生電腦同一個網段的那個；虛擬機要用橋接網路的 IP |
| 網站的網域 | 正式主機 | 學生連線用的網址，DNS 要已經指到這台主機，否則申請不到憑證 | 例如 `oj.cs.example.edu.tw` |
| 學校信箱的網域 | 正式主機 | 學生註冊時驗證信寄到「學號@這個網域」。可以留空，之後在「系統設定」填 | 學生信箱 @ 後面那段，例如 `example.edu.tw` |
| 現在設定 SMTP 嗎 | 正式主機 | 邀請學生、忘記密碼都要寄信。選「否」之後可以在「系統設定」填 | 資料備齊就選「是」 |
| SMTP 主機 | 設定 SMTP 時 | 寄信伺服器的位址 | 學校提供的，例如 `smtp.example.edu.tw` |
| SMTP 連接埠 | 設定 SMTP 時 | 587 是 STARTTLS，465 是 TLS | `587`，學校指定 465 才改 |
| SMTP 帳號、密碼 | 設定 SMTP 時 | 登入寄信伺服器用的。不用登入就留空 | 專門寄信用的帳號，不要用個人帳號 |
| 寄件者 | 設定 SMTP 時 | 信上顯示的寄件人。很多伺服器要求和 SMTP 帳號同一個信箱，不然會被擋或當成垃圾信 | `CAAT OJ <SMTP 帳號的信箱>` |
| 同時評測幾份 | 全新安裝 | 同時評幾份提交。越多處理越快，但每份最多用 1 GB 記憶體，太多會讓網站變慢 | CPU 數減 1，記憶體每多 1 GB 才多 1 份（畫面上的預設值就是這樣算的） |
| 第一個教師帳號 | 全新安裝（含匯入題庫） | 用來登入管理後台。之後可以再建立其他教師 | 用自己的帳號名稱 |
| 教師密碼 | 全新安裝 | 12 到 256 個字元，不能太常見或包含帳號，要輸入兩次 | 長一點、不要和其他網站共用 |
| HTTPS 憑證 | 正式主機 | 網站一定要走 HTTPS，不然登不進去。**Let's Encrypt**：免費、自動續期，但這台主機要能從網際網路用 80 port 連進來。**已有憑證檔**：學校提供的。**還沒有憑證**：先用自簽的，只能用網域連線，瀏覽器會警告。**先跳過**：網站只在主機本身跑，之後照上面的 [HTTPS 與 Nginx](#nginx) 手動設定 | 主機對外開放就選 Let's Encrypt；只在校內就用學校的憑證檔 |
| Let's Encrypt 的 email | 選 Let's Encrypt | 帳號的聯絡信箱，可以留空。憑證由 certbot 自動續期 | 管理者的信箱 |
| 同意 Let's Encrypt 服務條款 | 選 Let's Encrypt | 不同意就申請不了 | 同意 |
| 憑證檔、私鑰檔的路徑 | 選已有憑證檔 | 憑證要用含中繼憑證的 fullchain。路徑的寫法和匯出檔一樣 | 例如 `/etc/ssl/certs/oj.crt`、`/etc/ssl/private/oj.key` |
| 要用 apt 安裝 nginx／certbot 嗎 | 主機上還沒有時 | 安裝腳本需要它們 | 是 |

電腦教室模式不問寄信和憑證：自動產生給那個 IP 的自簽憑證，學生帳號由教師直接建立。

### 執行時的選項

| 選項 | 說明 |
|--|--|
| `--dry-run` | 只問問題、列出會做的步驟，什麼都不改。正式安裝前先跑一次確認答案 |
| `--plain` | 不用選單畫面，改成一行一行輸入。透過某些遠端連線畫面亂掉時用 |
| `INSTALL_DIR=…` | 安裝位置，預設 `/opt/caat-oj` |
| `OJ_USER=…` | 執行網站的系統帳號，預設 `oj` |

例如：`INSTALL_DIR=/srv/caat-oj scripts/install.sh --dry-run`。


## 附錄：可能會用到的 Linux 指令

### 把匯出檔傳進虛擬機 {#copy-dump-to-vm}

使用 VM 安裝 caat-ojsys 時，若需要傳入的資料庫 dump 仍在主機上，可以使用下面的指令傳進虛擬機。
放在虛擬機的 `~/caat-oj-backups/`，安裝腳本問「匯出檔的路徑」時會自動填入最新的一份，直接按 Enter 即可。

**macOS（Multipass）**，在 Mac 的終端機執行，`oj` 是虛擬機的名字：

```bash
multipass exec oj -- mkdir -p caat-oj-backups
multipass transfer ~/caat-oj-backups/oj-20261213-103653.dump oj:caat-oj-backups/
```

**Windows（Hyper-V）**，在主機的 PowerShell 執行：

```bash
ssh 管理員帳號@虛擬機的 IP "mkdir -p caat-oj-backups"
scp ./oj-20261213-103653.dump 管理員帳號@虛擬機的 IP:caat-oj-backups/
```
- 傳完在虛擬機裡用 `ls -l ~/caat-oj-backups` 確認，大小要和主機上的一樣。
