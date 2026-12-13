# CAAT OJ

CAAT Lab 的線上評測系統，支援 C11、C++17 與 Python 3.12（函式題可以只開放其中幾種）。

| 目錄 | 內容 |
|--|--|
| `web/` | Next.js 網站：學生端、管理後台、「測試」API |
| `worker/` | Rust 評測 worker，以 `submissions` 表當佇列 |
| `e2e/` | 端對端測試 |
| `verification/` | 關鍵邏輯的 Z3 檢查 |
| `scripts/` | 部署、備份、清空資料、解除安裝的腳本 |
| `docs/` | 文件（VitePress） |
| `compose.yaml` | 開發環境：PostgreSQL、Mailpit、go-judge、worker |

## 文件

所有說明都在 [`docs/`](docs/)，可以直接在 GitHub 上讀 Markdown，或建成網站：

```bash
cd docs && npm ci && npm run dev   # http://localhost:5173
```

| 想知道 | 看哪裡 |
|--|--|
| 功能與規則（權限、作業、考試、計分…） | [`docs/guide/`](docs/guide/index.md) |
| 怎麼部署、備份、更新 | [`docs/deploy/`](docs/deploy/index.md) |
| 怎麼開發、測試 | [`docs/dev/`](docs/dev/index.md) |

## Quick Start for Development

需要 Docker 與 Node.js 22.18 以上（開發與測試用 26）。逐步說明、匯入其他資料庫見 [`docs/dev/index.md`](docs/dev/index.md)。

```bash
docker compose up -d --build       # PostgreSQL、Mailpit、go-judge、worker
cd web
# 建立 .env.local，內容見 docs/dev/index.md 的「環境變數」
npm install
npm run db:migrate
npm run user:create -- <帳號> teacher
npm run dev                        # http://localhost:3000，信件在 http://localhost:8025
```
