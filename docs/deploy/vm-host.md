# 主機是 Windows 或 macOS

OJ 系統要跑在 Linux 上。如果欲部署的機器不是 Linux 時，在上面開一台 Ubuntu 24.04 虛擬機，把它當成主機，再照[第一次安裝](./install)把 OJ 裝在虛擬機裡。

和[開發用的測試機](/dev/vm)不同，正式用的虛擬機要做到三件事：

1. **區域網路連得到**：用橋接網路，讓虛擬機在學校網路上有自己的 IP，網域指向這個 IP
   （[電腦教室，一次性部署](./install#classroom)時直接用這個 IP 連線）。
   預設的 NAT 網路（Multipass 的預設、Hyper-V 的 Default Switch）只有這台電腦自己連得到。
   橋接網路下，Nginx 也看得到學生電腦的真實 IP，考試的 IP 限制才會有用。
2. **實體機重開後自己回來**：開機時自動啟動虛擬機；OJ 在虛擬機裡本來就會自己啟動。
3. **實體機不睡眠**，停電復電後自己開機。

Note：

- 虛擬機的資源照[需要準備](./#需要準備)的建議給（8 vCPU／16 GB RAM／50 GB 磁碟），實體機還要再留給自己用的部分。
- 長期使用時向網管要一個固定 IP：網域指向這個 IP，IP 變了網域就連不到。可以用虛擬機網路卡的 MAC 位址（在虛擬機裡 `ip link` 看）設定 DHCP 保留，
  或在安裝 Ubuntu 時直接設固定 IP。虛擬機刪掉重建後 MAC 會變，DHCP 保留要跟著改。
  [電腦教室，一次性部署](./install#classroom)不需要：使用當天 IP 不變就好。
- 建議不要用 WSL2 或 Docker Desktop 直接跑：部署需要完整的 Linux（systemd、Nginx），WSL2 沒有開著的視窗時還可能被停掉。
- 虛擬機的快照不能取代備份：照[備份與還原](./operations#備份與還原)每天匯出，並複製到另一台機器。

## Windows：Hyper-V

Windows Server，或 Windows 10／11 的 Pro、Enterprise、Education 版都可以（家用版沒有 Hyper-V）。

### 1. 打開 Hyper-V

如果是 **Windows 10／11**：按 Win + R，輸入 optionalfeatures

<center>
  <img src="./assets/win_1.png"/>
</center>

 勾選 **Hyper-V**（底下的「Hyper-V 管理工具」和「Hyper-V 平台」都要勾）→ 確定 → 重新開機。

<center>
  <img src="./assets/win_2.png"/>
</center>

如果是 **Windows Server**：伺服器管理員 → 管理 → **新增角色及功能** → 一路「下一步」到「伺服器角色」，勾選 **Hyper-V**，
  跳出的視窗按「新增功能」。精靈裡的其他頁照下表選，最後勾「必要時自動重新啟動目的地伺服器」→ 安裝。

  | 頁面 | 建議 |
  |--|--|
  | 虛擬交換器 | 先不勾，下一步再建，比較好控制 |
  | 虛擬機器移轉 | 不勾：只有一台主機 |
  | 預設存放區 | 改成 `C:\VMs`（或空間大的磁碟），虛擬硬碟會放在這裡 |

裝好後，開始選單打開 **Hyper-V 管理員**（Hyper-V Manager），左邊選這台電腦的名字。

### 2. 建立接到學校網路的交換器

右邊「動作」→ **虛擬交換器管理員**（Virtual Switch Manager）：

1. 在左邊找到「新增虛擬網路交換器」
   
<center>
  <img src="./assets/win_3.png"/>
</center>

2. 類型選 **外部**（External）→ 建立虛擬交換器。

<center>
  <img src="./assets/win_4.png"/>
</center>

3. 名稱填 `External`。「連線類型」選 **外部網路**，下拉選接學校網路的那張實體網路卡（盡量用有線網路，Wi-Fi 常不能橋接）。勾選 **允許管理作業系統共用此網路介面卡**（Allow management operating system to share this network adapter）ps. 不勾的話 Windows 自己就沒有網路了。

<center>
  <img src="./assets/win_5.png"/>
</center>

5. 確定。網路會斷幾秒。

### 3. 建立虛擬機器

先下載 [Ubuntu Server 24.04 LTS](https://ubuntu.com/download/server) 的 ISO（檔名像 `ubuntu-24.04.x-live-server-amd64.iso`）。
右邊「動作」→ 新增 → **虛擬機器**，照下表一頁頁選：

| 精靈的頁面 | 選什麼 | 為什麼 |
|--|--|--|
| 在您開始前 | 下一步 | |
| 指定名稱和位置 | 名稱 `oj`；勾「將虛擬機器儲存在不同的位置」，選 `C:\VMs` | 放在空間夠的磁碟 |
| 指定世代 | **第 2 代**（Generation 2） | 新版 Ubuntu 用 UEFI 開機 |
| 指派記憶體 | `16384` MB；**取消勾選**「針對此虛擬機器使用動態記憶體」 | 評測要固定的記憶體，動態記憶體會被 Windows 收回 |
| 設定網路 | 連線：`External` | 上一步建的交換器 |
| 連線虛擬硬碟 | 建立虛擬硬碟，大小 `50` GB | |
| 安裝選項 | 從可開機的映像檔安裝作業系統 → 選剛下載的 ISO | |
| 摘要 | 完成 | |

**先不要開機**。對 `oj` 按右鍵 → **設定**，改這幾項：

<center>
  <img src="./assets/win_6.png"/>
</center>

| 設定頁 | 改成 | 為什麼 |
|--|--|--|
| 安全性 | 安全開機保持勾選，範本選 **Microsoft UEFI 憑證授權單位**（Microsoft UEFI Certificate Authority） | 預設的「Microsoft Windows」範本開不了 Ubuntu，會卡在開機畫面 |
| 處理器 | 虛擬處理器數目 `8` | 依[需要準備](./#需要準備)，實體機要再留給自己 |
| 檢查點 | **取消勾選**「使用自動檢查點」 | 自動檢查點會讓虛擬硬碟越長越大，而且不能取代備份 |
| 自動啟動動作 | **永遠自動啟動這部虛擬機器**，延遲 `60` 秒 | 實體機重開後 OJ 自己回來 |
| 自動停止動作 | **關閉客體作業系統** | 實體機關機時讓 Ubuntu 正常關機，資料庫不會被硬切 |

<center>
  <img src="./assets/win_7.png"/>
</center>

確定後，對 `oj` 按「連線」→「啟動」，進入 Ubuntu 的安裝畫面。

### 4. 安裝 Ubuntu Server

安裝程式用鍵盤操作：方向鍵移動、空白鍵勾選、Enter 確定。每個畫面照下表選：

| 畫面 | 建議 | 說明 |
|--|--|--|
| 開機選單 | **Try or Install Ubuntu Server** | |
| Language | **English** | 主控台不支援中文字，錯誤訊息用英文也比較好查 |
| Installer update available | 有網路就選 **Update to the new installer**，失敗就選 Continue without updating | |
| Keyboard configuration | Layout、Variant 都選 **English (US)** | 台灣的鍵盤就是這個 |
| Choose the type of installation | **Ubuntu Server**（不要選 minimized）；「Search for third-party drivers」不勾 | minimized 少了很多除錯會用到的工具；虛擬機不需要額外驅動程式 |
| Network configuration | 長期使用：選網路卡 → Edit IPv4 → **Manual**，填網管給的固定 IP（見下）；或用 DHCP，再請網管做 DHCP 保留。一次性的電腦教室：DHCP 即可 | 記下畫面上的 IP，之後要用它連線 |
| Proxy configuration | 留空 | 學校要求上網要經過 proxy 時才填 |
| Ubuntu archive mirror configuration | 用預設值，等它測試通過再按 Done | 安裝程式會自己挑台灣的鏡像站 |
| Guided storage configuration | **Use an entire disk**；勾 **Set up this disk as an LVM group**；**不要勾** Encrypt the LVM group | 加密的話每次開機都要有人輸入密碼，虛擬機就不會自己回來 |
| Storage configuration | 看 `ubuntu-lv` 的大小：比整顆硬碟小很多時，選 `ubuntu-lv` → Edit → Size 填到最大 → Save | 安裝程式預設常只用一部分空間，題目測資和提交很快會塞滿 |
| Confirm destructive action | Continue | 只會清掉這顆新的虛擬硬碟 |
| Profile configuration | Your name 隨意；Your server's name `oj`；**Pick a username 不要用 `oj`**，例如 `ojadmin`；密碼用長一點的 | `oj` 是安裝腳本要建立的系統帳號，撞名會裝不起來；這個帳號是可以 sudo 的管理員 |
| Upgrade to Ubuntu Pro | **Skip for now** | 不需要 |
| SSH configuration | **勾 Install OpenSSH server**；Allow password authentication over SSH 保持勾選 | 之後從 Windows 用 `ssh` 連進去操作，複製貼上比較方便。有 GitHub 帳號的話也可以用 Import SSH key 匯入金鑰 |
| Featured server snaps | **全部不勾**，特別是 docker | 安裝腳本會用 Docker 官方的套件裝 Docker；snap 版的 Docker 會和它衝突 |
| Installing system | 等它跑完，出現 **Reboot Now** 再按 | 約 5–10 分鐘 |

固定 IP 要填的欄位（向網管要）：

| 欄位 | 範例 |
|--|--|
| Subnet | `192.168.1.0/24` |
| Address | `192.168.1.10` |
| Gateway | `192.168.1.1` |
| Name servers | 學校的 DNS，例如 `192.168.1.1`，多個用逗號分開 |
| Search domains | 留空 |

重新開機時如果出現「Please remove the installation medium」，直接按 Enter。
要是又進入安裝畫面，就把虛擬機關機，到「設定 → SCSI 控制器 → DVD 光碟機」把媒體改成「無」，再啟動。

### 5. 第一次登入

在虛擬機的視窗用剛設的帳號登入，執行：

```bash
ip -4 addr                                          # 確認 IP（eth0 那一行）
sudo apt update && sudo apt full-upgrade -y         # 更新到最新
sudo timedatectl set-timezone Asia/Taipei           # 時區（可選：只影響紀錄檔的時間）
```

之後在 Windows 的 PowerShell 用 `ssh ojadmin@192.168.1.10`（換成你的帳號和 IP）連進去，照[第一次安裝](./install)裝 OJ。
Docker、Node.js 不用先裝，安裝腳本會問要不要幫你裝。

### 6. 讓實體機一直開著

- 設定 → 系統 → 電源：螢幕可以關，**睡眠設成「永不」**。
- BIOS／UEFI 裡把斷電後的動作（AC Power Recovery、Restore on AC Power Loss）設成 **Power On**，停電復電後自己開機。
- Windows Update 會在使用時段之外自動重新開機。虛擬機會跟著關機、再自動啟動，但 OJ 會中斷幾分鐘：
  把使用時段設在上課時間，考試期間暫停更新（設定 → Windows Update → 暫停更新）。

::: details 用 PowerShell 一次做完（步驟 1–3）

在系統管理員的 PowerShell 執行，ISO 路徑和網路卡名稱換成你的：

```powershell
# 打開 Hyper-V（會重新開機）
Install-WindowsFeature -Name Hyper-V -IncludeManagementTools -Restart        # Windows Server
Enable-WindowsOptionalFeature -Online -FeatureName Microsoft-Hyper-V -All    # Windows 10／11

Get-NetAdapter                       # 找出接學校網路的網路卡名稱，例如「乙太網路」
New-VMSwitch -Name External -NetAdapterName "乙太網路" -AllowManagementOS $true

New-VM -Name oj -Generation 2 -MemoryStartupBytes 16GB -SwitchName External `
  -NewVHDPath C:\VMs\oj.vhdx -NewVHDSizeBytes 50GB
Set-VMProcessor -VMName oj -Count 8
Set-VMMemory -VMName oj -DynamicMemoryEnabled $false
Set-VMFirmware -VMName oj -SecureBootTemplate MicrosoftUEFICertificateAuthority
Add-VMDvdDrive -VMName oj -Path C:\VMs\ubuntu-24.04-live-server-amd64.iso
Set-VMFirmware -VMName oj -FirstBootDevice (Get-VMDvdDrive -VMName oj)
Set-VM -Name oj -AutomaticCheckpointsEnabled $false -AutomaticStartAction Start -AutomaticStartDelay 60 -AutomaticStopAction ShutDown
Start-VM -Name oj
```

:::

## macOS：Multipass

Apple Silicon 的 Mac 只能開 **arm64** 的虛擬機。網站、worker、go-judge 在 arm64 上都能跑（開發環境就是 arm64），
但正式環境只在 x86-64 上跑過；Intel 的 Mac 開出來的是 x86-64。

安裝 Multipass（`brew install --cask multipass`），用 `--network` 接上學校網路：

```bash
multipass networks                   # 找出接學校網路的介面，例如 en0（盡量用有線網路）
multipass launch 24.04 --name oj --cpus 8 --memory 16G --disk 50G --network en0
multipass info oj                    # 會有兩個 IPv4：區域網路上的那個是對外的 IP
multipass shell oj                   # 進去照第一次安裝裝 OJ
```

Multipass 的服務在 Mac 開機時就會啟動，不用登入；但它不會自動啟動虛擬機。加一個開機時執行的 launchd 服務：

```bash
sudo tee /Library/LaunchDaemons/caat-oj-vm.plist >/dev/null <<'EOF'
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>caat-oj-vm</string>
  <key>ProgramArguments</key>
  <array>
    <string>/bin/sh</string><string>-c</string>
    <!-- Multipass 的服務剛開機時可能還沒好，失敗就 10 秒後再試 -->
    <string>until /usr/local/bin/multipass start oj; do sleep 10; done</string>
  </array>
  <key>RunAtLoad</key><true/>
</dict>
</plist>
EOF
sudo launchctl bootstrap system /Library/LaunchDaemons/caat-oj-vm.plist
```

讓 Mac 不睡眠、停電復電後自己開機，並關掉 macOS 的自動安裝更新（在「系統設定 → 一般 → 軟體更新」），改成自己挑時間更新：

```bash
sudo pmset -a sleep 0 autorestart 1
```
