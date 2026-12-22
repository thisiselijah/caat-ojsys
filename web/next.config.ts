import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  /* config options here */
  cacheComponents: true,
  // Turns /_next/image off (404): nothing here uses next/image, and the optimizer has had
  // several holes, remote code execution included.
  images: { unoptimized: true },
  partialPrefetching: true,
  experimental: {
    serverActions: {
      // Test case uploads (each side up to 3 MB, see dashboard/problems/constants.ts).
      bodySizeLimit: "8mb",
    },
  },
  // Login now lives in the homepage TUI. Keeps old links working; the query
  // string (e.g. ?joined=1) is passed through.
  async redirects() {
    return [{ source: "/login", destination: "/", permanent: false }];
  },
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
