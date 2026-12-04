import type { NextConfig } from "next";

// cacheComponents and partialPrefetching are off on purpose (ADR-004 §6 step 7):
// with Cache Components, GET route handlers that read SQLite without runtime data
// would be prerendered at build time. Every route here must read fresh data.
const nextConfig: NextConfig = {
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
