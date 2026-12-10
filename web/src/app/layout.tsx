import type { Metadata } from "next";
import { Suspense } from "react";
import { Geist, Geist_Mono } from "next/font/google";
import { IdleLogoutGate } from "@/components/idle-logout-gate";
import { themeScript } from "@/lib/theme";
import "./globals.css";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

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
      className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`}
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
      </body>
    </html>
  );
}
