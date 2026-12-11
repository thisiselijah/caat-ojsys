# 日常維運

## 腳本

`scripts/` 底下的腳本把下面的步驟包起來，從哪個目錄執行都可以（都有 `--help`）。用擁有程式目錄的 `oj` 帳號執行；
`oj` 不在 docker 群組時加上 `DOCKER="sudo docker"`。

| 腳本 | 做什麼 |
|--|--|
| `scripts/deploy.sh` | 第一次設定完成後的部署與每次更新：檢查設定 → 備份 → 起資料庫與沙箱 → 停網站與 worker → `npm ci`、build、migration → 重建 worker → 啟動網站 → 確認有回應。`--dry-run` 只檢查設定並列出步驟 |
| `scripts/export.sh` | 匯出資料庫到 `~/caat-oj-backups/oj-<日期>-<時間>.dump`（權限 600，匯出後會驗證能讀回）；`-o 檔案` 指定位置，`--sql` 匯出成 SQL |
| `scripts/clean.sh` | 清空所有資料（帳號、課程、題目、提交…），保留資料表結構與 migration 紀錄，id 從 1 重新開始。會先自動備份，並要求輸入資料庫名稱確認；`--keep-settings` 保留系統設定。清空後要用 `npm run user:create` 重建教師帳號 |

更新時：`git pull` 之後執行 `scripts/deploy.sh`。

## 備份與還原

```bash
cd /opt/caat-oj

# 備份：建議每天執行並複製到另一台機器。內容含密碼雜湊和 SMTP 設定，不要放在 repo 目錄裡
scripts/export.sh        # 等同：(umask 077; sudo docker compose exec -T db pg_dump -U oj -Fc oj > ~/oj-$(date +%F).dump)

# 還原：先停網站和 worker
sudo systemctl stop caat-oj && sudo docker compose stop worker
sudo docker compose exec -T db pg_restore -U oj -d oj --clean --if-exists --single-transaction < <備份檔>
sudo docker compose start worker && sudo systemctl start caat-oj
```

**不要執行 `docker compose down -v`**，那會刪掉資料庫的 volume。

## 更新

會停機幾分鐘，依序執行：

```bash
cd /opt/caat-oj
# 1. 備份（見上）
# 2. 停網站和 worker
sudo systemctl stop caat-oj && sudo docker compose stop worker
# 3. 取得新版（oj）
git pull                      # 或 git pull <bundle> <分支>
# 4. 安裝、建置、migration（oj）
cd web && npm ci && npm run build && npm run db:migrate && cd ..
# 5. 重建並啟動 worker、啟動網站（管理員）
sudo docker compose up -d --build worker
sudo systemctl start caat-oj
```

## 資料量

系統不會自動刪除舊資料：提交、評測結果和帳號會一年年累積。我們用「一門 70 人的課、每學期 15 份作業 × 3 題、每題 20 筆測資、每人每題交 5 次，連續 20 年不清理」的假資料量過：

- 資料庫約 2 GB：提交 63 萬筆（含程式碼，約 1 GB），評測結果 1080 萬筆。
- 學生會用到的頁面都在 20 ms 內，只看當學期的資料，不受歷年資料影響。
- 最慢的是「帳號」頁（約 0.2 秒），因為它一次列出所有帳號（20 年約 2800 個）。
- 替換一題的全部測資約 0.04 秒。
- migration 0023 在這份資料上建索引約 2 秒，期間會擋住寫入，請在停機更新時執行。

要讓它繼續撐得住，改程式時注意：會隨「歷年總量」變大的查詢（例如對所有提交做 `count … group by`），一定要有索引能用；不要讓頁面掃整張 `submissions`，它的每一列都帶著程式碼。

## 給學生使用前


- **登入只依帳號限流**，沒有依 IP。請在 Nginx 加 `limit_req`，門檻要放寬，校內常有多人共用同一個對外 IP。
- **函式題的Judge main 不要放答案或機密**：學生的程式編譯時讀不到它的原始碼，但兩者編譯成同一個程式，裡面的常數仍可能被學生程式取出。
- **特權沙箱與資料庫在同一台主機**。網路已隔離，但正式考試建議把 go-judge 拆到另一台 VM。
- **截止前湧入時會排隊**：預設同時評測 2 份，簡單題約每分鐘 60 份，可視 CPU 調高 `WORKER_CONCURRENCY`。
- 沒有內建告警，請自行監看「系統監控」或主機資源。
