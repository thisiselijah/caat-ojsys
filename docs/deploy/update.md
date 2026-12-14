# 更新與解除安裝

## 更新到新版

同一台主機換成新的程式版本。帳號、課程、題目、提交都會保留，但**會停機幾分鐘**：挑學生不在用的時間，考試前後幾天不要動。

```bash
cd /opt/caat-oj
sudo -u oj git log --oneline -1   # 記下目前的版本，要退回時用
sudo -u oj git pull               # 或用 bundle，見下面
scripts/deploy.sh
```

完成後照[快速檢查](./install#快速檢查)看一遍。

::: tip 2026-12 之前安裝的主機
新版多了畫 TikZ 圖的容器（`tikz`）。`deploy.sh` 會提醒 `compose.prod.yaml` 裡沒有它：照[設定](./install#設定)裡的內容，在 `services` 加 `tikz: { networks: [tikz], logging: *logging }`、在 `networks` 加 `tikz:`，再執行 `sudo docker compose up -d tikz`。
沒加也能用（它單獨在預設網路上，碰不到資料庫），只是 log 不限大小。
:::

`deploy.sh` 依序：

1. 檢查設定：Node 版本、兩個設定檔的資料庫密碼一致、程式目錄沒有未 commit 的修改、連得到 Google Fonts（還沒建過畫圖的容器時，也檢查連得到 TeX Live 的下載點）。有問題就停在這裡，網站不受影響。
2. 啟動資料庫、沙箱與畫 TikZ 圖的容器（映像有改才重建；畫圖的容器第一次要下載 TeX Live，多花一兩分鐘），然後備份資料庫到執行者家目錄的 `~/caat-oj-backups/oj-<日期>-<時間>-before-<版本>.dump`。
3. 停網站與 worker → `npm ci`、build、migration → 重建並啟動 worker → 啟動網站 → 確認網站有回應。

::: details 不用腳本時，手動的步驟
```bash
cd /opt/caat-oj
scripts/export.sh                                    # 1. 備份
sudo systemctl stop caat-oj && sudo docker compose stop worker   # 2. 停網站和 worker
sudo -u oj git pull                                  # 3. 取得新版
cd web && sudo -u oj -H sh -c 'npm ci --include=dev && npm run build && npm run db:migrate' && cd ..   # 4. 安裝、建置、migration
sudo docker compose up -d --build worker tikz        # 5. 重建並啟動 worker 與畫圖的容器
sudo systemctl start caat-oj                         # 6. 啟動網站
```
:::

### 失敗或要退回

- **`deploy.sh` 中途失敗**：網站和 worker 會停著。畫面上會說明失敗在哪一步，以及怎麼重跑，或怎麼回到上一次部署成功的版本
  （記在 `/opt/caat-oj/.git/caat-oj-deployed`）。
- **更新完才發現要退回**：資料庫結構可能已經更新，先用這次的備份蓋回去（[還原到正在運作的系統](./operations#還原到正在運作的系統)），
  再切回舊版部署：

  ```bash
  cd /opt/caat-oj
  sudo -u oj git checkout <舊版本> && scripts/deploy.sh --no-backup
  ```

  備份之後的新資料（提交、成績）會跟著消失。

## 解除安裝

```bash
cd /opt/caat-oj
scripts/destroy.sh
```

要在安裝目錄執行：在別的 clone（例如執行安裝工具的那一份）執行時，它會直接停下來，什麼都不刪。

1. 列出會刪除的東西，要輸入專案名稱（`caat-ojsys`）確認。
2. 把資料庫匯出到 `~/caat-oj-backups/oj-<日期>-<時間>-uninstall.dump`。**匯出失敗就什麼都不刪。**
3. 移除網站的 systemd 服務、Nginx 站台（`nginx -t` 通過才 reload）。
4. 移除容器、網路、在這台主機建置的映像檔，以及資料庫 volume。

留著不動：程式目錄與設定檔、`oj` 帳號、匯出檔、從 Docker Hub 下載的映像檔（`postgres`、`mailpit`），最後會列出刪除的指令。
之後要用回這些資料，見[搬家與重新安裝](./migrate)。

**不要自己執行 `docker compose down -v`**：它會直接刪掉資料庫的 volume，不會先匯出。
