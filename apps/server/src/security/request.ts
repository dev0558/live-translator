import type { IncomingHttpHeaders } from "node:http";
import { isIP } from "node:net";

/**
 * Client IP from the socket address and X-Forwarded-For, trusting exactly `trustedHops`
 * proxies. Each trusted proxy (Caddy) appends the address it saw, so the client is the entry
 * `trustedHops` positions from the right. Entries further left are client-controlled and ignored.
 */
export function clientIp(headers: IncomingHttpHeaders, remoteAddress: string | undefined, trustedHops: number): string {
  const remote = normalizeIp(remoteAddress ?? "unknown");
  if (trustedHops <= 0) return remote;
  const raw = headers["x-forwarded-for"];
  const xff = (Array.isArray(raw) ? raw.join(",") : (raw ?? ""))
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  const chain = [...xff, remote];
  const candidate = chain[chain.length - 1 - trustedHops];
  return candidate && isIP(stripMappedV4(candidate)) ? normalizeIp(candidate) : remote;
}

/**
 * Loopback addresses are one host. Normalizing them keeps session tokens valid in local dev,
 * where the API arrives through the Next.js rewrite and the socket arrives directly, possibly
 * over IPv4 for one and IPv6 for the other.
 */
export function normalizeIp(ip: string): string {
  const v = stripMappedV4(ip);
  return v === "::1" || v.startsWith("127.") ? "loopback" : v;
}

function stripMappedV4(ip: string): string {
  return ip.startsWith("::ffff:") && isIP(ip.slice(7)) === 4 ? ip.slice(7) : ip;
}

/** Exact match of the Origin header against the allowlist. A missing Origin is rejected. */
export function originAllowed(origin: string | undefined, allowlist: readonly string[]): boolean {
  if (!origin || origin === "null") return false;
  let normalized: string;
  try {
    normalized = new URL(origin).origin.toLowerCase();
  } catch {
    return false;
  }
  return allowlist.includes(normalized);
}

export function parseCookies(header: string | undefined): Map<string, string> {
  const out = new Map<string, string>();
  if (!header || header.length > 8192) return out;
  for (const part of header.split(";")) {
    const eq = part.indexOf("=");
    if (eq <= 0) continue;
    const name = part.slice(0, eq).trim();
    const value = part.slice(eq + 1).trim();
    if (name && !out.has(name)) out.set(name, value);
  }
  return out;
}
