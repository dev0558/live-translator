import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

/**
 * Two kinds of signed tokens, both HMAC-SHA256 with domain separation:
 *
 *  - Access grant: issued after a correct access code, stored in an HttpOnly cookie, valid for
 *    hours. It never reaches page JavaScript.
 *  - Session token: minted from a grant for each WebSocket connection. Short-lived (60 s by
 *    default), single use, bound to a hash of the client IP, sent in the first socket message
 *    so it never appears in URLs or access logs.
 *
 * Format: base64url(JSON payload) "." base64url(HMAC(kind || "." || payload))
 */
export type TokenKind = "grant" | "session";

interface Payload {
  /** Unique id; for session tokens it is also the single-use key. */
  jti: string;
  exp: number;
  /** Truncated keyed hash of the client IP (session tokens only). */
  iph?: string;
  /** Grant the session token was minted from. */
  gid?: string;
}

export type VerifyResult =
  | { ok: true; payload: Payload }
  | { ok: false; reason: "malformed" | "signature" | "expired" | "ip-mismatch" | "replayed" };

export class TokenService {
  private readonly secret: Buffer;
  private readonly used = new Map<string, number>();
  private readonly now: () => number;

  constructor(secret: Buffer, now: () => number = Date.now) {
    if (secret.length < 32) throw new Error("Token secret must be at least 32 bytes");
    this.secret = secret;
    this.now = now;
  }

  issueGrant(ttlSeconds: number): { token: string; jti: string; expiresAt: number } {
    const jti = randomId();
    const exp = this.now() + ttlSeconds * 1000;
    return { token: this.sign("grant", { jti, exp }), jti, expiresAt: exp };
  }

  issueSession(grantId: string, ip: string, ttlSeconds: number): { token: string; expiresAt: number } {
    const exp = this.now() + ttlSeconds * 1000;
    return { token: this.sign("session", { jti: randomId(), exp, iph: this.ipHash(ip), gid: grantId }), expiresAt: exp };
  }

  verifyGrant(token: string): VerifyResult {
    return this.verify("grant", token);
  }

  /** Verifies and consumes a session token; a second use of the same token fails. */
  consumeSession(token: string, ip: string): VerifyResult {
    const result = this.verify("session", token);
    if (!result.ok) return result;
    const { payload } = result;
    if (!payload.iph || !safeEqual(payload.iph, this.ipHash(ip))) return { ok: false, reason: "ip-mismatch" };
    this.sweep();
    if (this.used.has(payload.jti)) return { ok: false, reason: "replayed" };
    this.used.set(payload.jti, payload.exp);
    return result;
  }

  /** Keyed IP hash for logs and token binding, so raw IPs are not needed downstream. */
  ipHash(ip: string): string {
    return createHmac("sha256", this.secret).update("ip.").update(ip).digest("base64url").slice(0, 16);
  }

  private sign(kind: TokenKind, payload: Payload): string {
    const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
    return `${body}.${this.mac(kind, body)}`;
  }

  private verify(kind: TokenKind, token: string): VerifyResult {
    if (typeof token !== "string" || token.length > 1024) return { ok: false, reason: "malformed" };
    const dot = token.indexOf(".");
    if (dot <= 0 || dot !== token.lastIndexOf(".")) return { ok: false, reason: "malformed" };
    const body = token.slice(0, dot);
    const sig = token.slice(dot + 1);
    if (!safeEqual(sig, this.mac(kind, body))) return { ok: false, reason: "signature" };

    let payload: unknown;
    try {
      payload = JSON.parse(Buffer.from(body, "base64url").toString("utf8"));
    } catch {
      return { ok: false, reason: "malformed" };
    }
    if (!isPayload(payload)) return { ok: false, reason: "malformed" };
    if (payload.exp <= this.now()) return { ok: false, reason: "expired" };
    return { ok: true, payload };
  }

  private mac(kind: TokenKind, body: string): string {
    return createHmac("sha256", this.secret).update(`${kind}.`).update(body).digest("base64url");
  }

  private sweep(): void {
    const now = this.now();
    for (const [jti, exp] of this.used) if (exp <= now) this.used.delete(jti);
  }
}

function isPayload(p: unknown): p is Payload {
  if (typeof p !== "object" || p === null) return false;
  const o = p as Record<string, unknown>;
  return (
    typeof o.jti === "string" &&
    typeof o.exp === "number" &&
    (o.iph === undefined || typeof o.iph === "string") &&
    (o.gid === undefined || typeof o.gid === "string")
  );
}

function safeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  return ab.length === bb.length && timingSafeEqual(ab, bb);
}

function randomId(): string {
  return randomBytes(16).toString("base64url");
}
