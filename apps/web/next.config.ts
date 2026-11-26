import path from "node:path";
import type { NextConfig } from "next";
import createNextIntlPlugin from "next-intl/plugin";

const withNextIntl = createNextIntlPlugin("./i18n/request.ts");

// Extra hosts allowed to load dev resources, e.g. a LAN IP or a tunnel host for phone testing.
const devOrigins = (process.env.DEV_ALLOWED_ORIGINS ?? "")
  .split(",")
  .map((s) => s.trim())
  .filter(Boolean);

// Where /api requests go when the app is not behind Caddy (pnpm dev). Server-side only.
const apiOrigin = process.env.API_ORIGIN ?? "http://localhost:8080";

// Static baseline headers. The per-request nonce CSP is set in proxy.ts; HSTS is set by Caddy,
// since it only means something over HTTPS.
const securityHeaders = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "no-referrer" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
  { key: "Cross-Origin-Resource-Policy", value: "same-origin" },
  {
    key: "Permissions-Policy",
    value: "microphone=(self), camera=(), geolocation=(), payment=(), usb=(), interest-cohort=()",
  },
];

const config: NextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  output: "standalone",
  // Trace files from the monorepo root so the standalone build includes packages/shared.
  outputFileTracingRoot: path.resolve(process.cwd(), "../.."),
  transpilePackages: ["@lt/shared"],
  allowedDevOrigins: devOrigins,
  agentRules: false,
  async headers() {
    return [{ source: "/:path*", headers: securityHeaders }];
  },
  async rewrites() {
    return [{ source: "/api/:path*", destination: `${apiOrigin}/api/:path*` }];
  },
};

export default withNextIntl(config);
