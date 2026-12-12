# 在虛擬機測試部署

`npm run dev` 和 e2e 測試涵蓋網站與評測，但**部署的那一層**在開發機上跑不起來：systemd、`oj` 帳號與 `sudo -u oj`、
Nginx 與 TLS、`scripts/` 的 `install.sh`、`deploy.sh`、`destroy.sh`。改了這些、或想在上正式主機前完整走一遍時，
開一台 Ubuntu 24.04 測試機，照[第一次安裝](/deploy/install)真的裝一次。

日常開發不需要它；它是給「部署流程」用的測試機。

測試機用 [Multipass](https://canonical.com/multipass) 開：Ubuntu 的開發商 Canonical 做的虛擬機工具，Mac、Windows、Linux 都有，指令都一樣。
開出來的是完整的虛擬機，用 Ubuntu 官方的雲端映像檔，和一般的雲端主機一樣。Multipass 在你的電腦上跑不起來時，見[其他選擇](#其他選擇)。

下面的指令標了在哪裡執行：**開發機**（Mac 的終端機、Windows 的 PowerShell）或**測試機**（Ubuntu 裡）。

## 建立測試機

先在開發機安裝 Multipass：

- **macOS**：`brew install --cask multipass`，安裝程式需要 Mac 的管理員密碼。
- **Windows**：Windows 10（1809 以上）或 11，Home、Pro、Enterprise 都可以。先開啟「[虛擬機器平台](https://support.microsoft.com/en-us/windows/experience/enable-virtualization-on-windows)」功能，
  再從 [Multipass 的下載頁](https://canonical.com/multipass/download/windows)下載安裝程式，用系統管理員權限安裝。之後的指令用一般帳號在 PowerShell 執行。

```bash
# 開發機
multipass launch 24.04 --name oj --cpus 4 --memory 6G --disk 30G
multipass shell oj                 # 進入測試機（帳號 ubuntu，可以 sudo、不用密碼）
```

- `multipass info oj` 看測試機的 IP。
- Apple Silicon 的 Mac 開出來的是 **arm64**，正式主機通常是 x86-64。開發環境本來就是 arm64，網站、worker、go-judge 都能跑；
  只是架構相關的問題（例如映像檔沒有 x86-64 版）在這裡測不出來。Intel、AMD 的 Windows 電腦開出來的是 x86-64，和正式主機一樣。
- 這份流程在 Mac 上完整測過：IP 在重開機、還原快照後不變。Windows 版從 Multipass 1.17 起改用新的 HCS 驅動，還沒實際測過；
  快照或網路不如預期時，改用[其他選擇](#其他選擇)。

## 安裝需要的軟體

在測試機裡照[需要準備](/deploy/#需要準備)裝好：

```bash
# 測試機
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

裝好後**先存一份乾淨的狀態**，之後每次都能從「軟體已裝好、還沒裝 OJ」重來（見[快照](#快照)）。

## 把程式放進去

repo 是私人的，測試機裡沒有 GitHub 的權限，用 git bundle 把**要測的分支**帶進去。`install.sh` 裝的是 clone 裡**已經 commit 的版本**，
所以先在開發機把要測的修改 commit 到分支（還不用 push），在 repo 裡打包：

```bash
# 開發機，在 repo 裡（終端機、PowerShell 都可以）
git bundle create $HOME/caat-oj.bundle <分支>
```

再把 `caat-oj.bundle` 放到測試機的家目錄：

::: code-group

```bash [Multipass]
# 開發機
multipass transfer $HOME/caat-oj.bundle oj:/home/ubuntu/caat-oj.bundle
```

```powershell [Hyper-V]
# 開發機
scp $HOME\caat-oj.bundle <帳號>@<測試機 IP>:~/
```

```bash [WSL2]
# 測試機：Windows 的 C: 在 /mnt/c
cp /mnt/c/Users/<Windows 的帳號>/caat-oj.bundle ~/
```

:::

```bash
# 測試機
git clone -b <分支> ~/caat-oj.bundle ~/caat-ojsys
```

## 憑證與寄信

測試機沒有公開的網域，Let's Encrypt 申請不到，改用自簽憑證；寄信用 Mailpit 接住，不會真的寄出去。網域用 `oj.test`：

```bash
# 測試機
sudo openssl req -x509 -newkey rsa:2048 -nodes -days 365 -subj /CN=oj.test \
  -addext subjectAltName=DNS:oj.test -keyout /etc/ssl/private/oj.key -out /etc/ssl/certs/oj.crt
# 8025 是 Mailpit 的網頁，綁在所有介面，開發機才連得到
sudo docker run -d --name mailpit --restart unless-stopped \
  -p 127.0.0.1:1025:1025 -p 8025:8025 axllent/mailpit:v1.34.0
```

8025 綁在所有介面，但區域網路的其他電腦本來就連不進來：Multipass 的虛擬機網路只有這台開發機看得到，
Hyper-V 的 Default Switch 是 NAT，WSL2 預設開著 Hyper-V 防火牆。

## 安裝

```bash
# 測試機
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

## 從開發機連進去

在開發機的 hosts 檔加一行，讓 `oj.test` 指到測試機。Mac 是 `/etc/hosts`；Windows 是 `C:\Windows\System32\drivers\etc\hosts`，要用系統管理員身分編輯。

| 測試機 | hosts 加的那一行 | Mailpit |
|--|--|--|
| Multipass | `<測試機 IP>  oj.test`（`multipass info oj` 的 IPv4） | `http://<測試機 IP>:8025` |
| Hyper-V | `<測試機 IP>  oj.test` | `http://<測試機 IP>:8025` |
| WSL2，鏡像網路 | `127.0.0.1  oj.test` | `http://localhost:8025` |

- 網站：<https://oj.test>，瀏覽器會警告憑證不受信任，略過即可。**一定要用網域**：用 IP 連線會被 Nginx 拒絕（這是刻意的設定）。
- Mailpit 收得到所有寄出的信（邀請、忘記密碼、測試信）。
- 不想改 hosts 時，在測試機裡用 `curl --resolve oj.test:443:127.0.0.1 https://oj.test/` 測試。

學生帳號照平常的方式建立：教師在課程裡產生邀請連結，學生註冊後的驗證信會出現在 Mailpit。

## 測試更新

改了程式之後，照[日常維運的「更新」](/deploy/operations#更新)走一遍，用 bundle 取代 `git pull` 的來源。
在開發機 commit 後重新打包，照[把程式放進去](#把程式放進去)的方式複製到測試機，但放到 `/tmp`，再：

```bash
# 測試機
chmod 644 /tmp/caat-oj.bundle                 # oj 要讀得到
cd /opt/caat-oj
sudo -u oj git pull /tmp/caat-oj.bundle <分支>
scripts/deploy.sh
```

## 測試解除安裝與重新安裝

```bash
# 測試機
cd /opt/caat-oj && scripts/destroy.sh          # 先匯出到 ~/caat-oj-backups/，再移除
# 模擬全新的主機：連程式目錄和帳號一起刪掉
sudo rm -rf /opt/caat-oj && sudo userdel --remove oj
~/caat-ojsys/scripts/install.sh                # 選「使用之前匯出的資料」，選剛才的 .dump
```

重新安裝會產生新的資料庫密碼與 `SESSION_SECRET`；還原後原本的帳號要能用原本的密碼登入，舊的提交與成績都要在。

## 快照

先停下測試機再存，例如 `clean`（只裝好軟體）、`installed`（裝好 OJ）。都在開發機執行：

::: code-group

```bash [Multipass]
multipass stop oj
multipass snapshot oj --name clean             # 存
multipass list --snapshots                     # 列出
multipass restore --destructive oj.clean       # 回到那個狀態；--destructive：不先另存目前的狀態
multipass start oj
```

```powershell [Hyper-V]
Stop-VM -Name oj
Checkpoint-VM -Name oj -SnapshotName clean                       # 存
Get-VMCheckpoint -VMName oj                                      # 列出
Restore-VMCheckpoint -VMName oj -Name clean -Confirm:$false      # 回到那個狀態
Start-VM -Name oj
```

```powershell [WSL2]
# 匯出成一個檔案；還原是刪掉發行版再匯入
wsl --shutdown
wsl --export Ubuntu-24.04 $HOME\oj-clean.tar                     # 存
wsl --unregister Ubuntu-24.04                                    # 刪掉目前的狀態，無法復原
wsl --import Ubuntu-24.04 $HOME\wsl\Ubuntu-24.04 $HOME\oj-clean.tar
```

:::

WSL2 匯入後預設用 root 登入。要用原本的帳號，在測試機的 `/etc/wsl.conf` 加上 `[user]`、`default=<帳號>`，再 `wsl --shutdown`。
存快照前先加好，之後匯出的檔案就會帶著這個設定。

## 不用的時候

::: code-group

```bash [Multipass]
multipass stop oj             # 釋放 CPU 與記憶體；multipass start oj 回來，OJ 會自己啟動
multipass delete --purge oj   # 整台刪掉（快照一起刪）
```

```powershell [Hyper-V]
Stop-VM -Name oj     # Start-VM -Name oj 回來，OJ 會自己啟動
Remove-VM -Name oj   # 只刪虛擬機的設定，虛擬磁碟（.vhdx）要另外刪
```

```powershell [WSL2]
wsl --terminate Ubuntu-24.04    # 停掉；下次進入 Ubuntu 時，OJ 會自己啟動
wsl --unregister Ubuntu-24.04   # 整個發行版刪掉，無法復原
```

:::

## 其他選擇

Multipass 在 Windows 上跑不起來時，還可以用下面兩種。之後的步驟都一樣，只有傳檔、hosts、快照和關機的指令不同，上面各段的分頁裡都有。

### Hyper-V

需要 Windows 10／11 的 Pro、Enterprise 或 Education 版。在系統管理員的 PowerShell 打開 Hyper-V，重新開機：

```powershell
# 開發機（系統管理員）
Enable-WindowsOptionalFeature -Online -FeatureName Microsoft-Hyper-V -All
```

下載 [Ubuntu Server 24.04](https://ubuntu.com/download/server) 的 ISO，在 Hyper-V 管理員新增虛擬機，名稱用 `oj`：

- **第 2 代**；記憶體 6 GB、4 個處理器、磁碟 30 GB；網路選 **Default Switch**。
- 建立後到「設定 → 安全性」，安全開機的範本改成 **Microsoft UEFI Certificate Authority**；預設的 Windows 範本開不了 Ubuntu。
- 安裝 Ubuntu 時勾選 **Install OpenSSH server**，之後從開發機用 `ssh` 連進去，比 Hyper-V 的主控台好用（可以複製貼上）。

```powershell
# 開發機
ssh <帳號>@<測試機 IP>              # IP 在測試機裡用 hostname -I 看
```

Default Switch 的 IP 在 Windows 重新開機後可能會變，變了就照新的 IP 改 [hosts](#從開發機連進去)。

### WSL2，鏡像網路

需要 Windows 11 22H2 以上。鏡像網路讓 Windows 用 `127.0.0.1` 就連得到 WSL 裡的服務，跟連本機一樣。

在 `%UserProfile%\.wslconfig` 寫入（沒有這個檔就新增）：

```ini
[wsl2]
networkingMode=mirrored
processors=4
memory=6GB
```

```powershell
# 開發機
wsl --list --online                  # 確認 Ubuntu 24.04 的名稱
wsl --install -d Ubuntu-24.04        # 會要求設定 Ubuntu 的帳號與密碼
```

進入 Ubuntu 後確認 systemd 有開：`/etc/wsl.conf` 要有下面兩行，沒有就加上，再在 PowerShell 執行 `wsl --shutdown` 後重新進入。

```ini
[boot]
systemd=true
```

- **Docker 裝在 Ubuntu 裡**（[安裝需要的軟體](#安裝需要的軟體)），不要用 Docker Desktop。已經裝了 Docker Desktop 的話，在它的設定裡關掉這個發行版的 WSL integration。
- 鏡像網路下，Ubuntu 裡的 Nginx 直接佔用 Windows 的 80、443 port。Windows 上已經有服務用這兩個 port（例如 IIS）時要先停掉。
- WSL 在沒有開著的 WSL 視窗一段時間後，可能會把整個 Ubuntu 停掉，OJ 也跟著停。測試時保留一個 WSL 視窗開著。
- WSL 用的是 Microsoft 的核心，cgroup、網路的行為和正式主機不完全一樣。要確認這類問題時改用 Hyper-V。
