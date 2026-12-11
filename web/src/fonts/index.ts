import localFont from "next/font/local";
import { Noto_Serif_TC } from "next/font/google";

// Licences and sources: README.md. The stacks are in app/globals.css.
//
// No preload: it would fetch all four styles on every page. A style is
// downloaded when the page first uses it, then cached as an immutable asset.

export const textFont = localFont({
  src: [
    { path: "./new-computer-modern-10/NewCM10-Book.otf", weight: "400", style: "normal" },
    { path: "./new-computer-modern-10/NewCM10-BookItalic.otf", weight: "400", style: "italic" },
    { path: "./new-computer-modern-10/NewCM10-Bold.otf", weight: "700", style: "normal" },
    { path: "./new-computer-modern-10/NewCM10-BoldItalic.otf", weight: "700", style: "italic" },
  ],
  variable: "--font-newcm",
  display: "swap",
  preload: false,
  adjustFontFallback: "Times New Roman",
});

export const codeFont = localFont({
  src: [
    { path: "./jetbrains-mono-nl-nerd/JetBrainsMonoNLNerdFont-Regular.ttf", weight: "400", style: "normal" },
    { path: "./jetbrains-mono-nl-nerd/JetBrainsMonoNLNerdFont-Italic.ttf", weight: "400", style: "italic" },
    { path: "./jetbrains-mono-nl-nerd/JetBrainsMonoNLNerdFont-Bold.ttf", weight: "700", style: "normal" },
    { path: "./jetbrains-mono-nl-nerd/JetBrainsMonoNLNerdFont-BoldItalic.ttf", weight: "700", style: "italic" },
  ],
  variable: "--font-jetbrains-mono",
  display: "swap",
  preload: false,
  adjustFontFallback: false, // the adjusted fallback would be proportional
});

// Chinese, after the Latin font in the stack. next/font downloads it at build time and
// serves it from this site, cut by Google into ~100 unicode-range slices per weight: a
// page fetches only the slices holding its characters.
export const chineseFont = Noto_Serif_TC({
  weight: ["400", "700"],
  variable: "--font-noto-serif-tc",
  display: "swap",
  preload: false,
  adjustFontFallback: false,
});
