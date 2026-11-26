import { type NextRequest, NextResponse } from "next/server";

/**
 * Per-request Content-Security-Policy with a fresh nonce.
 *
 * - script-src: 'self' plus the nonce. 'strict-dynamic' is deliberately not used: it makes
 *   browsers ignore 'self', and AudioWorklet.addModule() loads are not reliably covered by
 *   strict-dynamic trust propagation across engines.
 * - style-src: nonce-only in production. In development, Next's tooling injects <style> tags
 *   without a nonce, and browsers ignore 'unsafe-inline' whenever a nonce is present, so dev
 *   uses 'unsafe-inline' alone. The e2e suite fails on any CSP violation in either mode.
 * - style-src-attr 'unsafe-inline': React style={{}} props (meter widths, caption fonts). Style
 *   attributes cannot execute script; <style> elements still need the nonce in production.
 * - connect-src: same origin, plus the WebSocket backend when it lives on another origin (dev).
 */
function websocketOrigin(): string | null {
  const url = process.env.NEXT_PUBLIC_WS_URL;
  if (!url) return null;
  try {
    const u = new URL(url);
    return `${u.protocol}//${u.host}`;
  } catch {
    return null;
  }
}

export function proxy(request: NextRequest) {
  const nonce = Buffer.from(crypto.randomUUID()).toString("base64");
  const dev = process.env.NODE_ENV === "development";
  const ws = websocketOrigin();

  const directives = [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}'${dev ? " 'unsafe-eval'" : ""}`,
    dev ? "style-src 'self' 'unsafe-inline'" : `style-src 'self' 'nonce-${nonce}'`,
    "style-src-attr 'unsafe-inline'",
    `connect-src 'self'${ws ? ` ${ws}` : ""}`,
    "worker-src 'self'",
    "img-src 'self' data: blob:",
    "media-src 'self' blob:",
    "font-src 'self'",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'self'",
    "frame-ancestors 'none'",
    "manifest-src 'self'",
    ...(dev ? [] : ["upgrade-insecure-requests"]),
  ];
  const csp = directives.join("; ");

  const requestHeaders = new Headers(request.headers);
  requestHeaders.set("x-nonce", nonce);
  requestHeaders.set("Content-Security-Policy", csp);

  const response = NextResponse.next({ request: { headers: requestHeaders } });
  response.headers.set("Content-Security-Policy", csp);
  return response;
}

export const config = {
  matcher: [
    {
      source: "/((?!api|_next/static|_next/image|worklets|favicon.ico).*)",
      missing: [
        { type: "header", key: "next-router-prefetch" },
        { type: "header", key: "purpose", value: "prefetch" },
      ],
    },
  ],
};
