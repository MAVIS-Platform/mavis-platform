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
  async headers() {
    const cspReportOnly = [
      "default-src 'self'",
      "script-src 'self' 'unsafe-inline' https://accounts.google.com/gsi/client",
      "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com https://accounts.google.com/gsi/style",
      "font-src 'self' https://fonts.gstatic.com data:",
      "img-src 'self' data: blob: https:",
      "media-src 'self' data: blob:",
      "worker-src 'self' blob:",
      "connect-src 'self' https://accounts.google.com https://api.github.com",
      "frame-src 'self' https://accounts.google.com https://embed.diagrams.net https://app.diagrams.net",
      "frame-ancestors 'self'",
      "object-src 'none'",
      "base-uri 'self'",
    ].join("; ");
    return [
      {
        source: "/:path*",
        headers: [
          { key: "Strict-Transport-Security", value: "max-age=31536000; includeSubDomains" },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "X-Frame-Options", value: "SAMEORIGIN" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          {
            key: "Permissions-Policy",
            value: "camera=(), microphone=(), geolocation=(), payment=(), usb=()",
          },
          { key: "Content-Security-Policy-Report-Only", value: cspReportOnly },
        ],
      },
    ];
  },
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
