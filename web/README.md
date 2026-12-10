# CAAT OJ — 網站（Next.js）

學生端、管理後台與「測試」API。技術棧：Next.js 16（App Router）、React 19、TypeScript、Tailwind CSS v4、PostgreSQL + Drizzle ORM。

```bash
npm install
# 先建立 .env.local，內容見 docs/dev/index.md 的「環境變數」
npm run dev                  # http://localhost:3000
npm run lint
npm run test:e2e             # 端對端測試，見 docs/dev/testing.md
```

說明都在 repo 的 [`docs/`](../docs/)：

- 功能與規則：[`docs/guide/`](../docs/guide/index.md)
- 開發環境、環境變數：[`docs/dev/index.md`](../docs/dev/index.md)
- Next.js 與 Drizzle 的寫法：[`docs/dev/nextjs.md`](../docs/dev/nextjs.md)、[`docs/dev/database.md`](../docs/dev/database.md)

> 本專案使用 **Next.js 16.4**，部分 API 與舊版不同。官方文件隨套件安裝在 `node_modules/next/dist/docs/`。
