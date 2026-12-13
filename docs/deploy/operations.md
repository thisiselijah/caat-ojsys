# 日常維運

## 腳本

`scripts/` 底下的腳本把常做的事包起來，從哪個目錄執行都可以（都有 `--help`）。用可以 sudo 的管理員帳號執行（不是 root，也不是 `oj`）：
docker 和 systemctl 透過 sudo，git、npm 以擁有程式目錄的 `oj` 執行（見[帳號](./#需要準備)）。

| 腳本 | 做什麼 |
|--|--|
| `scripts/install.sh` | 第一次安裝的互動式工具，見[第一次安裝](./install#用安裝工具)。`--dry-run` 只問問題並列出步驟 |
| `scripts/deploy.sh` | 第一次部署與每次更新，見[更新到新版](./update#更新到新版)。`--dry-run` 只檢查設定並列出步驟 |
| `scripts/export.sh` | 匯出資料庫到 `~/caat-oj-backups/oj-<日期>-<時間>.dump`（權限 600，匯出後會驗證能讀回）；`-o 檔案` 指定位置，`--sql` 匯出成 SQL |
| `scripts/clean.sh` | 清空所有資料（帳號、課程、題目、提交…），保留資料表結構與 migration 紀錄，id 從 1 重新開始。會先自動備份，並要求輸入資料庫名稱確認；`--keep-settings` 保留系統設定。清空後要用 `sudo -u oj -H npm run user:create` 重建教師帳號 |
| `scripts/destroy.sh` | 解除安裝，先匯出資料庫，見[解除安裝](./update#解除安裝) |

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

### 重新安裝或搬家

把匯出檔還原到重新安裝的系統或另一台主機，見[搬家與重新安裝](./migrate)。

## 資料量

系統不會自動刪除舊資料：提交、評測結果和帳號會一年年累積。我們用「一門 70 人的課、每學期 15 份作業 × 3 題、每題 20 筆測資、每人每題交 5 次，連續 20 年不清理」的假資料量過：

- 資料庫約 2 GB：提交 63 萬筆（含程式碼，約 1 GB），評測結果 1080 萬筆。
- 學生會用到的頁面都在 20 ms 內，只看當學期的資料，不受歷年資料影響。
- 最慢的是「帳號」頁（約 0.2 秒），因為它一次列出所有帳號（20 年約 2800 個）。
- 替換一題的全部測資約 0.04 秒。
- migration 0023 在這份資料上建索引約 2 秒，期間會擋住寫入，請在停機更新時執行。

要讓它繼續撐得住，改程式時注意：會隨「歷年總量」變大的查詢（例如對所有提交做 `count … group by`），一定要有索引能用；不要讓頁面掃整張 `submissions`，它的每一列都帶著程式碼。

## 給學生使用前

- **流量限制在 Nginx**，照[安裝的設定](./install#nginx)就有，已考慮整間教室共用一個對外 IP。
  2026-12 之前安裝的主機用的是舊設定，同一間教室的學生會互相拖累，請照[流量限制的門檻](./install#流量限制的門檻)更新。
- **函式題的 Judge main 不要放答案或機密**：學生的程式編譯時讀不到它的原始碼，但兩者編譯成同一個程式，裡面的常數仍可能被學生程式取出。
- **特權沙箱與資料庫在同一台主機**。網路已隔離，但正式考試建議把 go-judge 拆到另一台 VM。
- **截止前湧入時會排隊**：4 顆 CPU 的主機，一般作業題大約每分鐘能評 70 份。人更多時要加 CPU，或把 go-judge 放到另一台主機。
  2026-12 之前安裝的主機同時只評 1 份：把 `.env` 的 `WORKER_CONCURRENCY` 改成 CPU 數減 1，再執行 `sudo docker compose up -d worker`。
- 沒有內建的警示通知，請自行監看「系統監控」或主機資源。
