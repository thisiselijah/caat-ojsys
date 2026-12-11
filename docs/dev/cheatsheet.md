# 速查表

| 想做的事 | 用什麼 |
| --- | --- |
| 新增頁面 | `app/xxx/page.tsx` |
| 共用外框 | `layout.tsx` |
| 動態網址 | `[id]` 資料夾 + `await props.params` |
| 互動元件 | `"use client"` |
| 新增資料表／欄位 | 改 `src/db/schema.ts` → `db:generate` → `db:migrate` |
| 查 DB | `db.select().from(table).where(...)` |
| 寫 DB | `db.insert()` / `db.update()` / `db.delete()` / `db.transaction()` |
| 讀資料 | Server Component 中 `await` + `<Suspense>` |
| 快取資料 | `"use cache"` + `cacheLife` + `cacheTag` |
| 表單送出 / 改資料 | Server Action（`"use server"`） |
| 改完資料更新畫面 | `updateTag` / `revalidatePath` / `refresh` |
| 對外 API | `route.ts` |
| 請求前攔截 | `proxy.ts` |
| 載入 / 錯誤 / 404 | `loading.tsx` / `error.tsx` / `not-found.tsx` |
| 導頁 | `<Link>`、`redirect()`、`useRouter()` |

## 延伸閱讀

- Next.js 本機文件：`node_modules/next/dist/docs/01-app/01-getting-started/`（與本專案版本一致）
- Next.js 線上文件：<https://nextjs.org/docs>
- Drizzle ORM：<https://orm.drizzle.team/docs/overview>
- go-judge：<https://github.com/criyle/go-judge>
