import { randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import { hashAccessCode, verifyAccessCode } from "./access-code";
import { AudioRateQuota, DailyAudioBudget } from "./quota";
import { ConcurrencyLimiter, MemoryRateLimiter } from "./rate-limit";
import { clientIp, originAllowed, parseCookies } from "./request";
import { TokenService } from "./tokens";

const clock = (start = 1_700_000_000_000) => {
  let t = start;
  return { now: () => t, advance: (ms: number) => (t += ms) };
};

describe("access code hashing", () => {
  const cheap = { N: 2 ** 10, r: 8, p: 1 };

  it("verifies the right code and rejects others", async () => {
    const hash = await hashAccessCode("open sesame", cheap);
    expect(hash).toMatch(/^scrypt:1024:8:1:[A-Za-z0-9+/=]+:[A-Za-z0-9+/=]+$/);
    expect(hash).not.toContain("$");
    expect(await verifyAccessCode("open sesame", hash)).toBe(true);
    expect(await verifyAccessCode("open sesame ", hash)).toBe(false);
    expect(await verifyAccessCode("", hash)).toBe(false);
  });

  it("uses a random salt", async () => {
    expect(await hashAccessCode("x".repeat(10), cheap)).not.toBe(await hashAccessCode("x".repeat(10), cheap));
  });

  it("normalizes Unicode so composed and decomposed input match", async () => {
    const hash = await hashAccessCode("café-code", cheap);
    expect(await verifyAccessCode("café-code", hash)).toBe(true);
  });

  it.each(["", "scrypt:1:2", "bcrypt:1:1:1:aa:bb", "scrypt:99999999:8:1:AAAA:BBBB", "scrypt:1024:8:1:AAAA:short"])(
    "returns false for a malformed stored hash %j",
    async (stored) => {
      expect(await verifyAccessCode("anything", stored)).toBe(false);
    },
  );

  it("refuses oversized input before hashing", async () => {
    const hash = await hashAccessCode("short-code", cheap);
    expect(await verifyAccessCode("a".repeat(257), hash)).toBe(false);
  });
});

describe("TokenService", () => {
  const secret = randomBytes(32);

  it("issues grants that verify until they expire", () => {
    const c = clock();
    const t = new TokenService(secret, c.now);
    const { token } = t.issueGrant(60);
    expect(t.verifyGrant(token).ok).toBe(true);
    c.advance(60_001);
    expect(t.verifyGrant(token)).toEqual({ ok: false, reason: "expired" });
  });

  it("keeps token kinds separate", () => {
    const t = new TokenService(secret);
    const grant = t.issueGrant(60).token;
    const session = t.issueSession("gid", "1.2.3.4", 60).token;
    expect(t.verifyGrant(session).ok).toBe(false);
    expect(t.consumeSession(grant, "1.2.3.4")).toEqual({ ok: false, reason: "signature" });
  });

  it("makes session tokens single use and IP bound", () => {
    const t = new TokenService(secret);
    const a = t.issueSession("gid", "1.2.3.4", 60).token;
    expect(t.consumeSession(a, "5.6.7.8")).toEqual({ ok: false, reason: "ip-mismatch" });
    expect(t.consumeSession(a, "1.2.3.4").ok).toBe(true);
    expect(t.consumeSession(a, "1.2.3.4")).toEqual({ ok: false, reason: "replayed" });
  });

  it("rejects tampered payloads and foreign secrets", () => {
    const t = new TokenService(secret);
    const { token } = t.issueGrant(60);
    const [body, sig] = token.split(".") as [string, string];
    const forged = Buffer.from(JSON.stringify({ jti: "x", exp: Date.now() + 1e9 })).toString("base64url");
    expect(t.verifyGrant(`${forged}.${sig}`)).toEqual({ ok: false, reason: "signature" });
    expect(new TokenService(randomBytes(32)).verifyGrant(token)).toEqual({ ok: false, reason: "signature" });
    expect(t.verifyGrant(`${body}.${sig}.extra`)).toEqual({ ok: false, reason: "malformed" });
    expect(t.verifyGrant("")).toEqual({ ok: false, reason: "malformed" });
    expect(t.verifyGrant("a".repeat(2000))).toEqual({ ok: false, reason: "malformed" });
  });

  it("requires a 32-byte secret", () => {
    expect(() => new TokenService(randomBytes(16))).toThrow();
  });
});

describe("rate limiting", () => {
  it("allows a burst then refills at the sustained rate", () => {
    const c = clock();
    const l = new MemoryRateLimiter(3, 1, c.now);
    expect([l.take("ip"), l.take("ip"), l.take("ip"), l.take("ip")]).toEqual([true, true, true, false]);
    expect(l.take("other")).toBe(true);
    c.advance(1000);
    expect(l.take("ip")).toBe(true);
    expect(l.take("ip")).toBe(false);
  });

  it("evicts idle buckets so memory is bounded", () => {
    const c = clock();
    const l = new MemoryRateLimiter(2, 1, c.now);
    for (let i = 0; i < 100; i++) l.take(`k${i}`);
    c.advance(60_000);
    l.take("fresh");
    expect(l.size).toBe(1);
  });

  it("caps concurrency per key and globally, and releases once", () => {
    const l = new ConcurrencyLimiter(2, 3);
    const a = l.acquire("ip1");
    const b = l.acquire("ip1");
    expect(l.acquire("ip1")).toBe("per-key");
    const c = l.acquire("ip2");
    expect(l.acquire("ip3")).toBe("total");
    expect(typeof a).toBe("function");
    (a as () => void)();
    (a as () => void)();
    expect(l.active).toBe(2);
    expect(typeof l.acquire("ip1")).toBe("function");
    void b;
    void c;
  });
});

describe("audio quotas", () => {
  it("caps bytes over a sliding minute", () => {
    const c = clock();
    const q = new AudioRateQuota(10_000, c.now);
    expect(q.add(6000)).toBe(true);
    expect(q.add(5000)).toBe(false);
    c.advance(30_000);
    expect(q.add(4000)).toBe(true);
    c.advance(30_500);
    // The first 6000 bytes left the window; 4000 remain.
    expect(q.add(6000)).toBe(true);
    expect(q.add(1)).toBe(false);
  });

  it("allows real-time audio at the default cap for a full minute", () => {
    const c = clock();
    const q = new AudioRateQuota(2_200_000, c.now);
    for (let i = 0; i < 600; i++) {
      expect(q.add(3204)).toBe(true);
      c.advance(100);
    }
  });

  it("tracks a daily budget that resets at UTC midnight", () => {
    const c = clock(Date.UTC(2026, 10, 20, 23, 59, 0));
    const b = new DailyAudioBudget(1, c.now);
    expect(b.chargeBytes(16_000 * 2 * 59)).toBe(true);
    expect(b.remaining()).toBeCloseTo(1, 5);
    expect(b.chargeBytes(16_000 * 2 * 2)).toBe(false);
    expect(b.exhausted()).toBe(true);
    c.advance(60_000);
    expect(b.exhausted()).toBe(false);
  });

  it("treats a zero budget as disabled", () => {
    const b = new DailyAudioBudget(0);
    expect(b.chargeBytes(1e12)).toBe(true);
    expect(b.remaining()).toBe(Number.POSITIVE_INFINITY);
  });
});

describe("request helpers", () => {
  it("trusts exactly the configured number of proxy hops", () => {
    const h = { "x-forwarded-for": "6.6.6.6, 203.0.113.7" };
    expect(clientIp(h, "10.0.0.2", 0)).toBe("10.0.0.2");
    expect(clientIp(h, "10.0.0.2", 1)).toBe("203.0.113.7");
    expect(clientIp(h, "10.0.0.2", 2)).toBe("6.6.6.6");
    expect(clientIp({}, "10.0.0.2", 1)).toBe("10.0.0.2");
    expect(clientIp({ "x-forwarded-for": "not-an-ip" }, "10.0.0.2", 1)).toBe("10.0.0.2");
    expect(clientIp({}, "::ffff:192.0.2.1", 0)).toBe("192.0.2.1");
    expect(clientIp({}, "::1", 0)).toBe("loopback");
    expect(clientIp({}, "::ffff:127.0.0.1", 0)).toBe("loopback");
  });

  it("matches origins exactly", () => {
    const allow = ["https://live.example.com", "http://localhost:3000"];
    expect(originAllowed("https://live.example.com", allow)).toBe(true);
    expect(originAllowed("HTTPS://LIVE.example.com", allow)).toBe(true);
    expect(originAllowed("https://live.example.com:443", allow)).toBe(true);
    expect(originAllowed("https://live.example.com.evil.io", allow)).toBe(false);
    expect(originAllowed("http://live.example.com", allow)).toBe(false);
    expect(originAllowed("http://localhost:3001", allow)).toBe(false);
    expect(originAllowed("null", allow)).toBe(false);
    expect(originAllowed(undefined, allow)).toBe(false);
    expect(originAllowed("not a url", allow)).toBe(false);
  });

  it("parses cookies and ignores oversized headers", () => {
    expect(parseCookies("a=1; lt_grant=x.y; a=2").get("a")).toBe("1");
    expect(parseCookies("a=1; lt_grant=x.y").get("lt_grant")).toBe("x.y");
    expect(parseCookies("x".repeat(9000)).size).toBe(0);
  });
});
