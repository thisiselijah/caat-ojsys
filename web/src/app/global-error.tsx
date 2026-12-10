"use client";

import "./globals.css";
import { ErrorView } from "@/components/error-view";
import { themeScript } from "@/lib/theme";

/** When the root layout itself fails: it replaces the whole document, so it brings its own. */
export default function GlobalError(props: { error: unknown; retry: () => void }) {
  return (
    <html lang="zh-Hant-TW" suppressHydrationWarning>
      <head>
        <title>出錯了 | CAAT OJ</title>
        <script dangerouslySetInnerHTML={{ __html: themeScript }} />
      </head>
      <body className="flex min-h-screen flex-col justify-center">
        <ErrorView {...props} />
      </body>
    </html>
  );
}
