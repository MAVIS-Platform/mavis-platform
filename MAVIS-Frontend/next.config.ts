import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  reactStrictMode: true,
  ...(process.env["MAVIS_DOCKER_STANDALONE"] === "1" ? { output: "standalone" as const } : {}),
  serverExternalPackages: ["elkjs"],
  experimental: {
    optimizePackageImports: ["lucide-react", "recharts", "date-fns"],
  },
  outputFileTracingIncludes: {
    "/api/mavis/*": ["./node_modules/elkjs/lib/elk.bundled.js"],
    "/api/diagram-engine/*": [
      "./node_modules/@plantuml/core/*.js",
      "./node_modules/elkjs/lib/elk-worker.min.js",
    ],
  },
  distDir: process.env["MAVIS_NEXT_DIST_DIR"] ?? ".next",
  async redirects() {
    // Redirect bare /administration to /administration/health at HTTP layer to avoid streamed RSC redirect hook mismatch.
    return [
      {
        source: "/administration",
        destination: "/administration/health",
        permanent: false,
      },
      // Bookmarks from before the public homepage include project or class context.
      ...["project", "workspace"].map((key) => ({
        source: "/",
        has: [{ type: "query" as const, key, value: ".+" }],
        destination: "/courses",
        permanent: false,
      })),
    ];
  },
  eslint: {
    ignoreDuringBuilds: true,
  },
};

export default nextConfig;
