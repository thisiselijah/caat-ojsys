# 在虛擬機測試部署（Multipass）

`npm run dev` 和 e2e 測試涵蓋網站與評測，但**部署的那一層**在 Mac 上跑不起來：systemd、`oj` 帳號與 `sudo -u oj`、
Nginx 與 TLS、`scripts/` 的 `install.sh`、`deploy.sh`、`destroy.sh`。改了這些、或想在上正式主機前完整走一遍時，
用 [Multipass](https://canonical.com/multipass) 開一台 Ubuntu 24.04 虛擬機，照[第一次安裝](/deploy/install)真的裝一次。

日常開發不需要它；它是給「部署流程」用的測試機。

## 建立虛擬機

```bash
brew install --cask multipass      # 安裝程式需要 Mac 的管理員密碼
multipass launch 24.04 --name oj --cpus 4 --memory 6G --disk 30G
multipass shell oj                 # 進入虛擬機（帳號 ubuntu，可以 sudo、不用密碼）
```

- Apple Silicon 的 Mac 開出來的是 **arm64**，正式主機通常是 x86-64。開發環境本來就是 arm64，網站、worker、go-judge 都能跑；
  只是架構相關的問題（例如映像檔沒有 x86-64 版）在這裡測不出來。
- `multipass info oj` 看虛擬機的 IP；IP 在重開機、還原快照後不變。

## 安裝需要的軟體

在虛擬機裡照[需要準備](/deploy/#需要準備)裝好：

```bash
sudo apt-get update
sudo apt-get install -y ca-certificates curl git openssl nginx

# Docker Engine 與 Compose（Docker 官方的 apt 套件庫）
sudo install -m 0755 -d /etc/apt/keyrings
sudo curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/ubuntu $(. /etc/os-release && echo $VERSION_CODENAME) stable" |
  sudo tee /etc/apt/sources.list.d/docker.list
# Node.js 22（NodeSource，裝在 /usr/bin）
curl -fsSL https://deb.nodesource.com/gpgkey/nodesource-repo.gpg.key | sudo gpg --dearmor -o /etc/apt/keyrings/nodesource.gpg
echo "deb [signed-by=/etc/apt/keyrings/nodesource.gpg] https://deb.nodesource.com/node_22.x nodistro main" |
  sudo tee /etc/apt/sources.list.d/nodesource.list
sudo apt-get update
sudo apt-get install -y docker-ce docker-ce-cli containerd.io docker-compose-plugin nodejs
```

裝好後**先拍一張快照**，之後每次都能從「乾淨、軟體已裝好」的狀態重來（見[快照](#快照)）：

```bash
multipass stop oj && multipass snapshot oj --name clean && multipass start oj   # 在 Mac 上執行
```

## 把程式放進去

repo 是私人的，虛擬機裡沒有 GitHub 的權限，用 git bundle 把**要測的分支**帶進去。`install.sh` 裝的是 clone 裡**已經 commit 的版本**，
所以先在 Mac 上把要測的修改 commit 到分支（還不用 push）：

```bash
# Mac，在 repo 裡
git bundle create /tmp/caat-oj.bundle <分支>
multipass transfer /tmp/caat-oj.bundle oj:/home/ubuntu/caat-oj.bundle
```

```bash
# 虛擬機裡
git clone -b <分支> ~/caat-oj.bundle ~/caat-ojsys
```

## 憑證與寄信

虛擬機沒有公開的網域，Let's Encrypt 申請不到，改用自簽憑證；寄信用 Mailpit 接住，不會真的寄出去。網域用 `oj.test`：

```bash
# 虛擬機裡
sudo openssl req -x509 -newkey rsa:2048 -nodes -days 365 -subj /CN=oj.test \
  -addext subjectAltName=DNS:oj.test -keyout /etc/ssl/private/oj.key -out /etc/ssl/certs/oj.crt
# 8025 是 Mailpit 的網頁，綁在所有介面，Mac 才連得到（虛擬機的網路只有這台 Mac 看得到）
sudo docker run -d --name mailpit --restart unless-stopped \
  -p 127.0.0.1:1025:1025 -p 8025:8025 axllent/mailpit:v1.34.0
```

## 安裝

```bash
~/caat-ojsys/scripts/install.sh
```

照提示回答：

| 問題 | 回答 |
|--|--|
| 網站的網域 | `oj.test` |
| 學校信箱的網域 | 任何網域，例如 `example.edu.tw` |
| SMTP | 是；主機 `127.0.0.1`、連接埠 `1025`、帳號留空 |
| HTTPS 憑證 | 「已經有憑證檔」：`/etc/ssl/certs/oj.crt`、`/etc/ssl/private/oj.key` |

最後會說「回應正常，但這台主機不信任它的憑證」：自簽憑證本來就是這樣。

## 從 Mac 連進去

在 Mac 的 `/etc/hosts` 加一行（`<虛擬機 IP>` 換成 `multipass info oj` 的 IPv4）：

```
<虛擬機 IP>  oj.test
```

- 網站：<https://oj.test>，瀏覽器會警告憑證不受信任，略過即可。**一定要用網域**：用 IP 連線會被 Nginx 拒絕（這是刻意的設定）。
- 寄出的信（邀請、忘記密碼、測試信）：`http://<虛擬機 IP>:8025`。
- 不想改 `/etc/hosts` 時，在虛擬機裡用 `curl --resolve oj.test:443:127.0.0.1 https://oj.test/` 測試。

學生帳號照平常的方式建立：教師在課程裡產生邀請連結，學生註冊後的驗證信會出現在 Mailpit。

## 測試更新

改了程式之後，照[日常維運的「更新」](/deploy/operations#更新)走一遍，用 bundle 取代 `git pull` 的來源：

```bash
# Mac：commit 後重新打包
git bundle create /tmp/caat-oj.bundle <分支>
multipass transfer /tmp/caat-oj.bundle oj:/tmp/caat-oj.bundle
```

```bash
# 虛擬機裡
chmod 644 /tmp/caat-oj.bundle                 # oj 要讀得到
cd /opt/caat-oj
sudo -u oj git pull /tmp/caat-oj.bundle <分支>
scripts/deploy.sh
```

## 測試解除安裝與重新安裝

```bash
cd /opt/caat-oj && scripts/destroy.sh          # 先匯出到 ~/caat-oj-backups/，再移除
# 模擬全新的主機：連程式目錄和帳號一起刪掉
sudo rm -rf /opt/caat-oj && sudo userdel --remove oj
~/caat-ojsys/scripts/install.sh                # 選「使用之前匯出的資料」，選剛才的 .dump
```

重新安裝會產生新的資料庫密碼與 `SESSION_SECRET`；還原後原本的帳號要能用原本的密碼登入，舊的提交與成績都要在。

## 快照

快照要在虛擬機停止時拍與還原（都在 Mac 上執行）：

```bash
multipass stop oj
multipass snapshot oj --name <名稱>            # 例如 clean（只裝好軟體）、installed（裝好 OJ）
multipass list --snapshots
multipass restore --destructive oj.<名稱>      # 回到那個狀態；--destructive：不先另存目前的狀態
multipass start oj
```

## 不用的時候

```bash
multipass stop oj             # 暫停，釋放 CPU 與記憶體；multipass start oj 回來，OJ 會自己啟動
multipass delete --purge oj   # 整台刪掉（快照一起刪）
```
