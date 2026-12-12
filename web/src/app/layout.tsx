import type { Metadata } from "next";
import { Suspense } from "react";
import { IdleLogoutGate } from "@/components/idle-logout-gate";
import { PendingSubmissions } from "@/components/pending-submissions";
import { chineseFont, codeFont, textFont } from "@/fonts";
import { themeScript } from "@/lib/theme";
import "./globals.css";

export const metadata: Metadata = {
  title: "CAAT OJ",
  description: "Online judge system",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html
      // The script below sets the theme class before React runs.
      suppressHydrationWarning
      lang="zh-Hant-TW"
      className={`${textFont.variable} ${chineseFont.variable} ${codeFont.variable} h-full antialiased`}
    >
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeScript }} />
      </head>
      <body className="min-h-full flex flex-col">
        {children}
        {/* Logs out after 10 minutes without activity. */}
        <Suspense fallback={null}>
          <IdleLogoutGate />
        </Suspense>
        {/* Sends presses of 提交 the server hasn't answered yet, from any page. */}
        <PendingSubmissions />
      </body>
    </html>
  );
}
