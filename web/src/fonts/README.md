# 字型

| 用途 | 字型 | 版本 | 授權 | 檔案 |
|---|---|---|---|---|
| 英文 | New Computer Modern 10（Book／Bold，含斜體） | 8.1.1，© Antonis Tsolomitis | GUST Font License | `new-computer-modern-10/` |
| 等寬 | JetBrainsMono NL Nerd Font（Regular／Bold，含斜體） | 2.304 + Nerd Fonts 3.4.0 | SIL OFL 1.1 | `jetbrains-mono-nl-nerd/` |
| 中文 | Noto Serif TC（Regular／Bold） | Google Fonts 上的版本（build 時下載） | SIL OFL 1.1 | 不在 repo，`next/font/google` 下載後由本站提供 |

- 字型檔是原檔，未轉檔、未修改；設定在 `index.ts`，字型堆疊在 `../app/globals.css`。
- Noto Serif TC 由 `next/font/google` 在 build 時下載（主機要連得到 Google Fonts），切成上百個 unicode-range
  檔案由本站提供，頁面只下載用到的字。載入前或載入失敗時依序改用 Noto Serif CJK TC、Songti TC、新細明體、系統的 serif。
