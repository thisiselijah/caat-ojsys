# 系統概覽

CAAT OJ 是 CAAT Lab 的線上評測系統，支援 C11、C++17 與 Python 3.12（函式題可以只開放其中幾種）。

## 組成

| 目錄 | 內容 |
|--|--|
| `web/` | Next.js 網站：學生端、管理後台、「測試」API |
| `worker/` | Rust 評測 worker，以 `submissions` 表當佇列，在 go-judge 沙箱裡編譯與執行 |
| `e2e/` | 端對端測試 |
| `verification/` | 關鍵邏輯的 Z3 檢查 |
| `scripts/` | 部署、備份、清空資料、解除安裝的腳本 |
| `docs/` | 這份文件（VitePress） |
| `compose.yaml` | 開發環境：PostgreSQL、Mailpit、go-judge、worker |

```
瀏覽器 ──提交──▶ Next.js ──INSERT submissions (PENDING)──▶ PostgreSQL
                                     trigger: NOTIFY submissions │
                                      worker: LISTEN + SKIP LOCKED ◀┘
                                                   │  POST /run（編譯一次，逐筆測資執行）
                                                   ▼
                                            go-judge（Docker，GCC、Python）
```

## 角色

- **教師**：全域身分，管理所有課程、帳號、系統設定與監控。
- **助教**：某門課的角色，管理那門課的作業、學生與成績；題庫由所有助教共用。
- **學生**：透過課程邀請連結加入課程，寫作業、考試。

詳細的權限表見[權限](./permissions)。

## 從哪裡開始

- 學生怎麼加入課程、交作業：[學生註冊](./enrollment)、[學生端](./student)、[提交與評測](./submissions)
- 助教怎麼出題、開作業：[題目管理](./problems)、[作業與考試](./assignments)、[考試模式](./exam)
- 分數怎麼算：[成績與提交紀錄](./grades)
