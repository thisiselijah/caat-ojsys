# 日常維運

## 腳本

`scripts/` 底下的腳本把常做的事包起來，從哪個目錄執行都可以（都有 `--help`）。用可以 sudo 的管理員帳號執行（不是 root，也不是 `oj`）：
docker 和 systemctl 透過 sudo，git、npm 以擁有程式目錄的 `oj` 執行（見[帳號](./#需要準備)）。

| 腳本 | 做什麼 |
|--|--|
| `scripts/install.sh` | 第一次安裝的互動式工具，見[第一次安裝](./install#用安裝工具)。`--dry-run` 只問問題並列出步驟 |
| `scripts/deploy.sh` | 第一次部署與每次更新，見[更新](#更新)。`--dry-run` 只檢查設定並列出步驟 |
| `scripts/export.sh` | 匯出資料庫到 `~/caat-oj-backups/oj-<日期>-<時間>.dump`（權限 600，匯出後會驗證能讀回）；`-o 檔案` 指定位置，`--sql` 匯出成 SQL |
| `scripts/clean.sh` | 清空所有資料（帳號、課程、題目、提交…），保留資料表結構與 migration 紀錄，id 從 1 重新開始。會先自動備份，並要求輸入資料庫名稱確認；`--keep-settings` 保留系統設定。清空後要用 `sudo -u oj -H npm run user:create` 重建教師帳號 |
| `scripts/destroy.sh` | 解除安裝，先匯出資料庫，見[解除安裝](#解除安裝) |

## 更新

會停機幾分鐘：

```bash
cd /opt/caat-oj
sudo -u oj git pull       # 或 sudo -u oj git pull <bundle> <分支>
scripts/deploy.sh
```

repo 是私人的，`git pull` 會要 GitHub 帳號與 personal access token。不想讓 `oj` 存 token 時改用 bundle：
在有權限的機器上 `git bundle create caat-oj.bundle main`，複製到主機後 `sudo -u oj git pull /tmp/caat-oj.bundle main`。

`deploy.sh` 依序：

1. 檢查設定：Node 版本、兩個設定檔的資料庫密碼一致、程式目錄沒有未 commit 的修改、連得到 Google Fonts。有問題就停在這裡，網站不受影響。
2. 啟動資料庫與沙箱（映像有改才重建），然後備份資料庫。
3. 停網站與 worker → `npm ci`、build、migration → 重建並啟動 worker → 啟動網站 → 確認網站有回應。

第 3 步任何一步失敗，網站和 worker 會停著，腳本會說明失敗在哪、怎麼重跑，或怎麼回到上一次部署成功的版本（記在 `.git/caat-oj-deployed`）。

::: details 不用腳本時，手動的步驟
```bash
cd /opt/caat-oj
scripts/export.sh                                    # 1. 備份
sudo systemctl stop caat-oj && sudo docker compose stop worker   # 2. 停網站和 worker
sudo -u oj git pull                                  # 3. 取得新版
cd web && sudo -u oj -H sh -c 'npm ci --include=dev && npm run build && npm run db:migrate' && cd ..   # 4. 安裝、建置、migration
sudo docker compose up -d --build worker             # 5. 重建並啟動 worker
sudo systemctl start caat-oj                         # 6. 啟動網站
```
:::

## 備份與還原

匯出檔含帳號的密碼雜湊和系統設定（SMTP 密碼在內）：權限保持 600，不要放在程式目錄裡，並複製一份到另一台機器。
資料庫密碼和 `SESSION_SECRET` 不在匯出檔裡。

### 每天備份

`export.sh` 可以交給 root 的 cron 執行（管理員的 sudo 要密碼，cron 沒辦法輸入）。`sudo crontab -e` 加上：

```bash
# 每天 03:00 匯出，保留 30 天
0 3 * * * BACKUP_DIR=/var/backups/caat-oj /opt/caat-oj/scripts/export.sh >/dev/null && find /var/backups/caat-oj -name 'oj-*.dump' -mtime +30 -delete
```

複製到另一台機器的方式依學校環境而定（`rsync`、掛載的網路磁碟…）。系統不會通知備份失敗，偶爾看一下資料夾裡有沒有新的檔案。

### 還原到正在運作的系統

用備份蓋掉現在的資料（例如誤刪了東西）。先停網站和 worker：

```bash
cd /opt/caat-oj
sudo systemctl stop caat-oj && sudo docker compose stop worker
sudo docker compose exec -T db sh -c 'pg_restore -U "$POSTGRES_USER" -d "$POSTGRES_DB" --clean --if-exists --single-transaction' < <備份檔>
sudo docker compose start worker && sudo systemctl start caat-oj
```

`--single-transaction`：還原中途失敗會整批回復，資料維持還原前的樣子。

### 重新安裝後使用原本的資料 {#重新安裝後使用原本的資料}

[解除安裝](#解除安裝)後重新裝回來，或搬到另一台主機時，把匯出檔還原進**全新、空的**資料庫，再部署：

1. 照[第一次安裝](./install)做到「啟動」的 systemd 服務為止，**先不要執行 `deploy.sh`**。
   - 同一台主機解除安裝後：程式目錄和設定檔都還在，只要重新建立 systemd 服務（「啟動」）和 Nginx 站台（「HTTPS 與 Nginx」；Let's Encrypt 的憑證也還在）。
   - 新主機：`.env` 和 `web/.env.local` 重新產生即可，不用沿用舊的密碼。換了 `SESSION_SECRET`，所有人要重新登入一次。
2. 只啟動資料庫，把匯出檔還原進去：

   ```bash
   cd /opt/caat-oj
   sudo docker compose up -d --wait db
   sudo docker compose exec -T db sh -c 'pg_restore -U "$POSTGRES_USER" -d "$POSTGRES_DB" --no-owner --single-transaction' \
     < ~/caat-oj-backups/oj-<日期>-<時間>-uninstall.dump
   ```

   資料庫不是空的（例如已經跑過 `deploy.sh`）會失敗並整批回復；這時改用上面「還原到正在運作的系統」的指令。
3. 部署：`scripts/deploy.sh`。只會套用比匯出檔新的 migration。帳號都在，**不用再 `user:create`**。
4. 照[上線驗收](./install#上線驗收)檢查一遍。換了網域的話，到「系統設定」改「網站網址」（或清空，改用 `APP_URL`）：
   系統設定是跟著匯出檔回來的。

程式的版本要和匯出時**相同或更新**：比匯出檔舊的程式不認得較新的資料表。同一台主機上，解除安裝前最後部署的版本記在
`/opt/caat-oj/.git/caat-oj-deployed`。`--sql` 匯出的 SQL 檔改用 `psql`：
`sudo docker compose exec -T db sh -c 'psql -X -v ON_ERROR_STOP=1 --single-transaction -U "$POSTGRES_USER" -d "$POSTGRES_DB"' < <檔案>.sql`。

## 解除安裝

```bash
cd /opt/caat-oj
scripts/destroy.sh
```

1. 列出會刪除的東西，要輸入專案名稱（`caat-ojsys`）確認。
2. 把資料庫匯出到 `~/caat-oj-backups/oj-<日期>-<時間>-uninstall.dump`。**匯出失敗就什麼都不刪。**
3. 移除網站的 systemd 服務、Nginx 站台（`nginx -t` 通過才 reload）。
4. 移除容器、網路、在這台主機建置的映像檔，以及資料庫 volume。

留著不動：程式目錄與設定檔、`oj` 帳號、匯出檔、從 Docker Hub 下載的映像檔（`postgres`、`mailpit`），最後會列出刪除的指令。
之後要用回這些資料，見[重新安裝後使用原本的資料](#重新安裝後使用原本的資料)。

**不要自己執行 `docker compose down -v`**：它會直接刪掉資料庫的 volume，不會先匯出。

## 資料量

系統不會自動刪除舊資料：提交、評測結果和帳號會一年年累積。我們用「一門 70 人的課、每學期 15 份作業 × 3 題、每題 20 筆測資、每人每題交 5 次，連續 20 年不清理」的假資料量過：

- 資料庫約 2 GB：提交 63 萬筆（含程式碼，約 1 GB），評測結果 1080 萬筆。
- 學生會用到的頁面都在 20 ms 內，只看當學期的資料，不受歷年資料影響。
- 最慢的是「帳號」頁（約 0.2 秒），因為它一次列出所有帳號（20 年約 2800 個）。
- 替換一題的全部測資約 0.04 秒。
- migration 0023 在這份資料上建索引約 2 秒，期間會擋住寫入，請在停機更新時執行。

要讓它繼續撐得住，改程式時注意：會隨「歷年總量」變大的查詢（例如對所有提交做 `count … group by`），一定要有索引能用；不要讓頁面掃整張 `submissions`，它的每一列都帶著程式碼。

## 給學生使用前

- **登入只依帳號限流**（每個帳號 15 分鐘 10 次），網站本身沒有依 IP 的限制：依 IP 的限流在 Nginx，照[安裝的設定](./install#nginx)就有。
  校內常有整間教室共用一個對外 IP，門檻不要調得太低。
- **函式題的 Judge main 不要放答案或機密**：學生的程式編譯時讀不到它的原始碼，但兩者編譯成同一個程式，裡面的常數仍可能被學生程式取出。
- **特權沙箱與資料庫在同一台主機**。網路已隔離，但正式考試建議把 go-judge 拆到另一台 VM。
- **截止前湧入時會排隊**：預設同時評測 2 份，簡單題約每分鐘 60 份，可視 CPU 調高 `WORKER_CONCURRENCY`。
- 沒有內建告警，請自行監看「系統監控」或主機資源。
