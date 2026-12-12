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

Windows Server，或 Windows 10／11 的 Pro、Enterprise、Education 版都可以。
在系統管理員的 PowerShell 打開 Hyper-V，會重新開機：

```powershell
# Windows Server
Install-WindowsFeature -Name Hyper-V -IncludeManagementTools -Restart
# Windows 10／11
Enable-WindowsOptionalFeature -Online -FeatureName Microsoft-Hyper-V -All
```

建立接到學校網路的外部交換器，再建立虛擬機。下載 [Ubuntu Server 24.04](https://ubuntu.com/download/server) 的 ISO，路徑換成你的：

```powershell
Get-NetAdapter                       # 找出接學校網路的網路卡名稱，例如「乙太網路」
New-VMSwitch -Name External -NetAdapterName "乙太網路" -AllowManagementOS $true

New-VM -Name oj -Generation 2 -MemoryStartupBytes 16GB -SwitchName External `
  -NewVHDPath C:\VMs\oj.vhdx -NewVHDSizeBytes 50GB
Set-VMProcessor -VMName oj -Count 8
Set-VMMemory -VMName oj -DynamicMemoryEnabled $false
Set-VMFirmware -VMName oj -SecureBootTemplate MicrosoftUEFICertificateAuthority   # 預設的 Windows 範本開不了 Ubuntu
Add-VMDvdDrive -VMName oj -Path C:\VMs\ubuntu-24.04-live-server-amd64.iso
Set-VMFirmware -VMName oj -FirstBootDevice (Get-VMDvdDrive -VMName oj)
# 實體機開機時啟動虛擬機；實體機關機時讓 Ubuntu 正常關機
Set-VM -Name oj -AutomaticStartAction Start -AutomaticStopAction ShutDown
Start-VM -Name oj
```

- 在 Hyper-V 管理員對 `oj` 按「連線」，裝 Ubuntu：勾選 **Install OpenSSH server**，網路可以在這裡設固定 IP。之後用 `ssh` 連進去安裝 OJ。
- `-AllowManagementOS $true` 讓 Windows 自己也繼續用這張網路卡上網。建立交換器時網路會斷幾秒，從遠端桌面操作時要有心理準備。
- Windows Update 會在使用時段之外自動重新開機。虛擬機會跟著關機、再自動啟動，但 OJ 會中斷幾分鐘：把使用時段設在上課時間，考試期間暫停更新。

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
