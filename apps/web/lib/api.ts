/**
 * Calls to the backend HTTP API. All requests are same-origin: behind Caddy the API is served
 * from the same host, and in `pnpm dev` Next rewrites /api to the backend. The grant cookie is
 * HttpOnly, so page script never sees it.
 */
export class ApiError extends Error {
  override readonly name = "ApiError";
  constructor(
    readonly status: number,
    readonly code: string,
  ) {
    super(code);
  }
}

async function call<T>(method: "GET" | "POST" | "DELETE", path: string, body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(path, {
      method,
      credentials: "same-origin",
      cache: "no-store",
      headers: body === undefined ? {} : { "content-type": "application/json" },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  } catch {
    throw new ApiError(0, "network");
  }
  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) throw new ApiError(res.status, typeof data.error === "string" ? data.error : "http-error");
  return data as T;
}

export interface ServiceInfo {
  providers: { id: string; name: string; thirdParty: boolean; privacyUrl: string | null }[];
  limits: { maxSessionSeconds: number };
}

export interface Capabilities {
  sources: string[];
  autoDetect: boolean;
  targets: string[];
}

export const api = {
  capabilities: () => call<Capabilities>("GET", "/api/capabilities"),
  info: () => call<ServiceInfo>("GET", "/api/info"),
  accessStatus: () => call<{ granted: boolean }>("GET", "/api/access"),
  redeemCode: (accessCode: string) => call<{ granted: true }>("POST", "/api/access", { accessCode }),
  forget: () => call<{ granted: false }>("DELETE", "/api/access"),
  sessionToken: () => call<{ token: string; expiresAt: number; wsPath: string }>("POST", "/api/session", {}),
};

const LOOPBACK = new Set(["localhost", "127.0.0.1", "[::1]"]);

/**
 * WebSocket URL. In `pnpm dev` the backend has its own port (NEXT_PUBLIC_WS_URL). When the page
 * is opened through a proxy on another host (a phone via the Caddy phone profile), a loopback
 * backend URL would point at the phone itself, so the same origin is used instead.
 */
export function websocketUrl(path = "/ws"): string {
  const explicit = process.env.NEXT_PUBLIC_WS_URL;
  const pageHost = window.location.hostname;
  if (explicit) {
    try {
      const target = new URL(explicit);
      if (!(LOOPBACK.has(target.hostname) && !LOOPBACK.has(pageHost))) return explicit;
    } catch {
      // Fall through to same origin.
    }
  }
  const proto = window.location.protocol === "https:" ? "wss:" : "ws:";
  return `${proto}//${window.location.host}${path}`;
}
