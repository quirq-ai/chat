import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  output: "standalone",
  poweredByHeader: false,
  // Clerk's proxy (src/proxy.ts) runs before every API route, and Next keeps only the first 10 MB of a body
  // that passes through it. A clip upload can be up to 32 MB (lib/media-limits).
  experimental: { proxyClientMaxBodySize: "40mb" },
  // The service worker is checked for updates on every visit, so a new release reaches installed apps at once.
  async headers() {
    return [
      {
        source: "/sw.js",
        headers: [
          { key: "Cache-Control", value: "no-cache, no-store, must-revalidate" },
          { key: "Content-Type", value: "application/javascript; charset=utf-8" },
        ],
      },
    ];
  },
};

export default nextConfig;
