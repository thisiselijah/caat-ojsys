import { defineConfig } from "vitepress";

// CAAT OJ documentation. `npm run dev` here to write, `npm run build` for the
// static site in .vitepress/dist (see deploy/docs.md for serving it).
export default defineConfig({
  lang: "zh-Hant-TW",
  title: "CAAT OJ",
  description: "CAAT Lab 線上評測系統文件",
  // Served under a path (GitHub Pages: "/caat-ojsys/", set by docs.yml; the OJ host: "/docs/")? Set base to it.
  base: process.env.DOCS_BASE ?? "/",
  cleanUrls: true,
  // http://localhost:… (Mailpit, the dev server) only exist on the developer's machine.
  ignoreDeadLinks: "localhostLinks",
  lastUpdated: false,
  // This site documents internals (deployment, known weaknesses): keep search engines out.
  head: [["meta", { name: "robots", content: "noindex, nofollow" }]],
  markdown: { lineNumbers: false },
  themeConfig: {
    nav: [
      { text: "使用與功能", link: "/guide/", activeMatch: "^/guide/" },
      { text: "部署與維運", link: "/deploy/", activeMatch: "^/deploy/" },
      { text: "開發", link: "/dev/", activeMatch: "^/dev/" },
    ],
    sidebar: {
      "/guide/": [
        {
          text: "使用與功能",
          items: [
            { text: "系統概覽", link: "/guide/" },
            { text: "帳號與登入", link: "/guide/accounts" },
            { text: "權限", link: "/guide/permissions" },
            { text: "學生註冊：課程邀請連結", link: "/guide/enrollment" },
            { text: "學生端：課程、作業與題目", link: "/guide/student" },
            { text: "題目管理（題庫）", link: "/guide/problems" },
            { text: "作業與考試", link: "/guide/assignments" },
            { text: "考試模式", link: "/guide/exam" },
            { text: "提交與評測", link: "/guide/submissions" },
            { text: "成績與提交紀錄", link: "/guide/grades" },
            { text: "系統公告", link: "/guide/announcements" },
            { text: "系統監控", link: "/guide/monitor" },
          ],
        },
      ],
      "/deploy/": [
        {
          text: "部署與維運",
          items: [
            { text: "架構與需求", link: "/deploy/" },
            { text: "第一次安裝", link: "/deploy/install" },
            { text: "主機是 Windows 或 macOS", link: "/deploy/vm-host" },
            { text: "日常維運", link: "/deploy/operations" },
            { text: "更新與解除安裝", link: "/deploy/update" },
            { text: "搬家與重新安裝", link: "/deploy/migrate" },
            { text: "架設這份文件", link: "/deploy/docs" },
          ],
        },
      ],
      "/dev/": [
        {
          text: "開發",
          items: [
            { text: "開發環境", link: "/dev/" },
            { text: "評測 worker（Rust）", link: "/dev/worker" },
            { text: "測試與形式化驗證", link: "/dev/testing" },
            { text: "資料表設計", link: "/dev/schema" },
            { text: "功能實作筆記", link: "/dev/features" },
            { text: "在虛擬機測試部署", link: "/dev/vm" },
          ],
        },
        {
          text: "Next.js 與資料庫",
          items: [
            { text: "Next.js 快速複習", link: "/dev/nextjs" },
            { text: "資料庫（PostgreSQL + Drizzle）", link: "/dev/database" },
            { text: "速查表", link: "/dev/cheatsheet" },
          ],
        },
      ],
    },
    outline: { level: [2, 3], label: "本頁目錄" },
    search: {
      provider: "local",
      options: {
        // Chinese has no spaces: index it in overlapping pairs of characters (考試模式 →
        // 考試 試模 模式), words otherwise. Shipped to the browser as source, so self-contained.
        miniSearch: {
          options: {
            tokenize: (text) => {
              const out = [];
              for (const [w] of text.toLowerCase().matchAll(/\p{Script=Han}+|(?:(?!\p{Script=Han})[\p{L}\p{N}_])+/gu)) {
                if (!/\p{Script=Han}/u.test(w) || w.length < 2) out.push(w);
                else for (let i = 0; i + 1 < w.length; i++) out.push(w.slice(i, i + 2));
              }
              return out;
            },
          },
          searchOptions: { combineWith: "AND", prefix: true, fuzzy: false },
        },
        translations: {
          button: { buttonText: "搜尋", buttonAriaLabel: "搜尋" },
          modal: {
            noResultsText: "找不到結果",
            resetButtonTitle: "清除",
            footer: { selectText: "選擇", navigateText: "切換", closeText: "關閉" },
          },
        },
      },
    },
    docFooter: { prev: "上一頁", next: "下一頁" },
    darkModeSwitchLabel: "外觀",
    lightModeSwitchTitle: "切換到淺色",
    darkModeSwitchTitle: "切換到深色",
    sidebarMenuLabel: "目錄",
    returnToTopLabel: "回到頂端",
    notFound: { title: "找不到這一頁", quote: "網址可能打錯了，或這一頁已經搬走。", linkText: "回首頁" },
  },
});
