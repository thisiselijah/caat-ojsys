# 升級與搬家

已經在用的系統要換新版，或搬到另一台主機時照這一頁做。兩種做法都會先匯出資料庫，帳號、課程、題目、提交都會保留。

會停機：挑學生不在用的時間，**考試前後幾天不要動**。

## 升級到新版

同一台主機，換成新的程式版本：

```bash
cd /opt/caat-oj
sudo -u oj git log --oneline -1   # 記下目前的版本
sudo -u oj git pull               # 或用 bundle，見「日常維運」的「更新」
scripts/deploy.sh
```

1. `deploy.sh` 先檢查設定，有問題就停下來，網站不受影響。
2. 備份資料庫到執行者家目錄的 `~/caat-oj-backups/oj-<日期>-<時間>-before-<版本>.dump`。
3. 停網站幾分鐘：建置新版、更新資料庫結構，再啟動。
4. 完成後照[快速檢查](./install#快速檢查)看一遍。

每一步做什麼、手動怎麼做，見[日常維運的「更新」](./operations#更新)。

### 失敗或要退回

- **`deploy.sh` 中途失敗**：網站和 worker 會停著。畫面上會說明失敗在哪一步，以及怎麼重跑，或怎麼回到上一次部署成功的版本
  （記在 `/opt/caat-oj/.git/caat-oj-deployed`）。
- **升級完才發現要退回**：資料庫結構可能已經更新，先用這次的備份蓋回去（[還原到正在運作的系統](./operations#還原到正在運作的系統)），
  再切回舊版部署：

  ```bash
  cd /opt/caat-oj
  sudo -u oj git checkout <舊版本> && scripts/deploy.sh --no-backup
  ```

  備份之後的新資料（提交、成績）會跟著消失。

## 搬到另一台主機

用 `export.sh` 匯出，在新主機用安裝工具還原。新主機的程式版本要和舊主機**相同或更新**：
還原後部署時，資料庫會照新版的結構更新。

### 1. 舊主機：停止使用並匯出

```bash
cd /opt/caat-oj
sudo systemctl stop caat-oj && sudo docker compose stop worker   # 停網站和 worker，之後不會再有新的提交
scripts/export.sh                                                # 匯出到 ~/caat-oj-backups/oj-<日期>-<時間>.dump
```

資料庫還在跑，匯出才做得了。**舊主機先不要解除安裝**，等新主機確認沒問題再說。

匯出檔含帳號的密碼雜湊和系統設定（SMTP 密碼在內）。用 `scp` 複製到新主機管理員帳號的 `~/caat-oj-backups/`，權限保持 600：

```bash
scp ~/caat-oj-backups/oj-<日期>-<時間>.dump <管理員>@<新主機>:caat-oj-backups/
```

### 2. 網域指到新主機

沿用同一個網域時，先請網管把 DNS 改指到新主機的 IP。用 Let's Encrypt 時一定要先改：申請憑證時，
Let's Encrypt 會連到網域指向的主機確認。DNS 生效要一段時間，用 `dig +short <網域>` 確認已經是新的 IP。

換新網域的話，照[需要準備](./#需要準備)準備新的網域與憑證。

### 3. 新主機：安裝並還原

照[第一次安裝](./install#用安裝工具)準備好主機，執行安裝工具：

```bash
scripts/install.sh
```

- 「資料」選 **使用之前匯出的資料**，匯出檔的路徑預設是 `~/caat-oj-backups` 裡最新的一個。
- 安裝工具會把匯出檔還原進全新的資料庫，再部署。不會建立教師帳號：用原本的帳號登入。
- 新主機會產生新的設定檔與密碼，所有人要重新登入一次。
- 學校信箱網域、SMTP 等系統設定跟著匯出檔回來，以「系統設定」頁面上的為準。
- **換了網域**時，到「系統設定」把「網站網址」改成新的（或清空，改用安裝時填的網址）。

### 4. 確認後收尾

1. 照[快速檢查](./install#快速檢查)看一遍，並確認舊的題目、作業、提交都在。
2. 照[每天備份](./operations#每天備份)在新主機設定備份。
3. 確定不再需要舊主機後，在舊主機執行 `scripts/destroy.sh`（會再匯出一次才刪除），並刪掉複製到新主機的匯出檔暫存。

### 不用安裝工具時 {#重新安裝後使用原本的資料}

[解除安裝](./operations#解除安裝)後重新裝回來，或搬到另一台主機時，也可以手動把匯出檔還原進**全新、空的**資料庫，再部署：

1. 照[第一次安裝](./install#手動安裝)做到「啟動」的 systemd 服務為止，**先不要執行 `deploy.sh`**。
   - 同一台主機解除安裝後：程式目錄和設定檔都還在，只要重新建立 systemd 服務（「啟動」）和 Nginx 站台（「HTTPS 與 Nginx」；Let's Encrypt 的憑證也還在）。
   - 新主機：`.env` 和 `web/.env.local` 重新產生即可，不用沿用舊的密碼。換了 `SESSION_SECRET`，所有人要重新登入一次。
2. 只啟動資料庫，把匯出檔還原進去：

   ```bash
   cd /opt/caat-oj
   sudo docker compose up -d --wait db
   sudo docker compose exec -T db sh -c 'pg_restore -U "$POSTGRES_USER" -d "$POSTGRES_DB" --no-owner --single-transaction' \
     < ~/caat-oj-backups/oj-<日期>-<時間>.dump
   ```

   資料庫不是空的（例如已經跑過 `deploy.sh`）會失敗並整批回復；這時改用[還原到正在運作的系統](./operations#還原到正在運作的系統)的指令。
3. 部署：`scripts/deploy.sh`。帳號都在，**不用再 `user:create`**。
4. 照[快速檢查](./install#快速檢查)檢查一遍。換了網域的話，到「系統設定」改「網站網址」。

同一台主機上，解除安裝前最後部署的版本記在 `/opt/caat-oj/.git/caat-oj-deployed`。`--sql` 匯出的 SQL 檔改用 `psql`：
`sudo docker compose exec -T db sh -c 'psql -X -v ON_ERROR_STOP=1 --single-transaction -U "$POSTGRES_USER" -d "$POSTGRES_DB"' < <檔案>.sql`。
