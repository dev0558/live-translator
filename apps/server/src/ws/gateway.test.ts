import type { AddressInfo } from "node:net";
import { CloseCode, parseServerMessage, type ServerMessage } from "@lt/shared/protocol";
import type { FastifyInstance } from "fastify";
import { afterEach, describe, expect, it } from "vitest";
import WebSocket from "ws";
import { buildServer } from "../server";
import { syntheticFrames, TEST_CODE, TEST_ORIGIN, testConfig } from "../testing/fixtures";

let app: FastifyInstance | null = null;

afterEach(async () => {
  await app?.close();
  app = null;
});

async function start(env: Record<string, string> = {}) {
  app = await buildServer(await testConfig(env));
  await app.listen({ host: "127.0.0.1", port: 0 });
  const { port } = app.server.address() as AddressInfo;
  return { http: `http://127.0.0.1:${port}`, ws: `ws://127.0.0.1:${port}/ws` };
}

async function post(base: string, path: string, body: unknown, headers: Record<string, string> = {}) {
  return fetch(base + path, {
    method: "POST",
    headers: { "content-type": "application/json", origin: TEST_ORIGIN, ...headers },
    body: JSON.stringify(body),
  });
}

async function grantCookie(base: string): Promise<string> {
  const res = await post(base, "/api/access", { accessCode: TEST_CODE });
  expect(res.status).toBe(200);
  const cookie = res.headers.get("set-cookie") ?? "";
  expect(cookie).toMatch(/HttpOnly/);
  expect(cookie).toMatch(/SameSite=Strict/);
  expect(cookie).toMatch(/Path=\/api/);
  return cookie.split(";")[0] as string;
}

async function sessionToken(base: string, cookie?: string): Promise<string> {
  const res = await post(base, "/api/session", {}, { cookie: cookie ?? (await grantCookie(base)) });
  expect(res.status).toBe(200);
  return ((await res.json()) as { token: string }).token;
}

/** Collects parsed server messages and the close event for a client socket. */
class Client {
  readonly messages: ServerMessage[] = [];
  readonly closed: Promise<{ code: number; reason: string }>;
  readonly opened: Promise<void>;
  readonly ws: WebSocket;

  constructor(url: string, origin: string | null = TEST_ORIGIN) {
    this.ws = new WebSocket(url, origin ? { headers: { origin } } : {});
    this.ws.on("message", (data, isBinary) => {
      if (isBinary) throw new Error("server sent binary");
      const parsed = parseServerMessage(data.toString());
      if (!parsed.ok) throw new Error(`invalid server message: ${parsed.error}`);
      this.messages.push(parsed.value);
    });
    this.opened = new Promise((resolve, reject) => {
      this.ws.once("open", () => resolve());
      this.ws.once("unexpected-response", (_req, res) => reject(new Error(`HTTP ${res.statusCode}`)));
      this.ws.once("error", reject);
    });
    this.closed = new Promise((resolve) => this.ws.once("close", (code, reason) => resolve({ code, reason: reason.toString() })));
  }

  json(msg: unknown) {
    this.ws.send(JSON.stringify(msg));
  }

  async waitFor<T extends ServerMessage["type"]>(type: T, timeoutMs = 3000): Promise<Extract<ServerMessage, { type: T }>> {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      const hit = this.messages.find((m) => m.type === type);
      if (hit) return hit as Extract<ServerMessage, { type: T }>;
      await new Promise((r) => setTimeout(r, 10));
    }
    throw new Error(`timed out waiting for ${type}; got ${this.messages.map((m) => m.type).join(",")}`);
  }

  async ready(token: string, config: Record<string, unknown> = { source: "auto", target: "en" }) {
    await this.opened;
    this.json({ type: "hello", protocol: 1, token });
    this.json({ type: "config", ...config });
    return this.waitFor("ready");
  }
}

describe("HTTP access flow", () => {
  it("rejects a wrong access code and rate limits guessing", async () => {
    const s = await start({ ACCESS_ATTEMPTS_PER_MINUTE_PER_IP: "3" });
    const statuses: number[] = [];
    for (let i = 0; i < 4; i++) statuses.push((await post(s.http, "/api/access", { accessCode: "wrong" })).status);
    expect(statuses).toEqual([401, 401, 401, 429]);
  });

  it("requires an allowed Origin on state-changing routes", async () => {
    const s = await start();
    expect((await post(s.http, "/api/access", { accessCode: TEST_CODE }, { origin: "https://evil.example" })).status).toBe(403);
    const noOrigin = await fetch(`${s.http}/api/access`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ accessCode: TEST_CODE }),
    });
    expect(noOrigin.status).toBe(403);
  });

  it("rejects unexpected body fields and oversized bodies", async () => {
    const s = await start();
    expect((await post(s.http, "/api/access", { accessCode: TEST_CODE, admin: true })).status).toBe(400);
    expect((await post(s.http, "/api/access", { accessCode: "x".repeat(5000) })).status).toBe(413);
  });

  it("only mints session tokens for a valid grant", async () => {
    const s = await start();
    expect((await post(s.http, "/api/session", {})).status).toBe(401);
    expect((await post(s.http, "/api/session", {}, { cookie: "lt_grant=forged.token" })).status).toBe(401);
    expect(await sessionToken(s.http)).toMatch(/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/);
  });

  it("tells the consent screen which providers receive audio", async () => {
    const s = await start();
    const info = (await (await fetch(`${s.http}/api/info`)).json()) as { providers: { id: string; thirdParty: boolean }[] };
    expect(info.providers).toEqual([expect.objectContaining({ id: "echo", thirdParty: false })]);
  });

  it("sets defensive headers on API responses", async () => {
    const s = await start();
    const res = await fetch(`${s.http}/api/health`);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(res.headers.get("content-security-policy")).toContain("default-src 'none'");
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
  });
});

describe("WebSocket gateway", () => {
  it("rejects upgrades from disallowed or missing origins before the handshake", async () => {
    const s = await start();
    await expect(new Client(s.ws, "https://evil.example").opened).rejects.toThrow("HTTP 403");
    await expect(new Client(s.ws, null).opened).rejects.toThrow("HTTP 403");
    await expect(new Client(s.ws.replace("/ws", "/other")).opened).rejects.toThrow("HTTP 404");
  });

  it("closes sockets that never say hello", async () => {
    const s = await start({ HELLO_TIMEOUT_MS: "150" });
    const c = new Client(s.ws);
    await c.opened;
    expect((await c.closed).code).toBe(CloseCode.Unauthorized);
  });

  it("rejects forged and replayed session tokens", async () => {
    const s = await start();
    const bad = new Client(s.ws);
    await bad.opened;
    bad.json({ type: "hello", protocol: 1, token: "forged-token-value.signature" });
    expect((await bad.closed).code).toBe(CloseCode.Unauthorized);

    const token = await sessionToken(s.http);
    const first = new Client(s.ws);
    await first.ready(token);
    const replay = new Client(s.ws);
    await replay.opened;
    replay.json({ type: "hello", protocol: 1, token });
    expect((await replay.closed).code).toBe(CloseCode.Unauthorized);
    first.ws.close();
  });

  it("rejects audio before configuration and malformed messages", async () => {
    const s = await start();
    const early = new Client(s.ws);
    await early.opened;
    early.json({ type: "hello", protocol: 1, token: await sessionToken(s.http) });
    early.ws.send(syntheticFrames()[0]!.data);
    expect((await early.closed).code).toBe(CloseCode.BadMessage);

    const garbage = new Client(s.ws);
    await garbage.ready(await sessionToken(s.http));
    garbage.ws.send("{not json");
    expect((await garbage.closed).code).toBe(CloseCode.BadMessage);
    expect((await garbage.waitFor("error")).code).toBe("bad-message");
  });

  it("closes on frames larger than the protocol allows", async () => {
    const s = await start();
    const c = new Client(s.ws);
    await c.ready(await sessionToken(s.http));
    c.ws.send(Buffer.alloc(64 * 1024));
    expect((await c.closed).code).toBe(1009);
  });

  it("streams audio and returns partial and final captions with translations", async () => {
    const s = await start({ ECHO_LANGUAGES: "ar-AE,ja-JP" });
    const c = new Client(s.ws);
    const ready = await c.ready(await sessionToken(s.http), { source: "auto", target: "en-GB" });
    expect(ready.route).toEqual({ kind: "combined", providers: ["echo"] });

    const frames = syntheticFrames({ bursts: 2, startSeq: 100 });
    for (const f of frames) c.ws.send(f.data);
    c.json({ type: "end" });
    expect((await c.closed).code).toBe(CloseCode.Normal);

    const types = c.messages.map((m) => m.type);
    expect(types).toContain("partial");
    expect(types.at(-1)).toBe("ended");

    const finals = c.messages.filter((m) => m.type === "final");
    expect(finals.map((f) => f.lang)).toEqual(["ar-AE", "ja-JP"]);
    expect(finals[0]?.translation).toEqual({ lang: "en-US", text: "Welcome everyone to this year's developer conference." });
    // First utterance ends 1500 ms into the stream: frame 100 + 14 (15th frame, 0-based).
    expect(finals[0]?.audioEndSeq).toBe(114);
    expect(c.messages.filter((m) => m.type === "lang-detected").map((m) => m.lang)).toEqual(["ar-AE", "ja-JP"]);
  });

  it("reports unsupported languages without dropping the connection", async () => {
    const s = await start();
    const c = new Client(s.ws);
    await c.opened;
    c.json({ type: "hello", protocol: 1, token: await sessionToken(s.http) });
    c.json({ type: "config", source: "auto", target: "tlh" });
    const err = await c.waitFor("error");
    expect(err).toMatchObject({ code: "unsupported-language", fatal: false });
    c.json({ type: "config", source: "auto", target: "de" });
    expect((await c.waitFor("ready")).type).toBe("ready");
    c.ws.close();
  });

  it("answers pings and drops audio while paused", async () => {
    const s = await start();
    const c = new Client(s.ws);
    await c.ready(await sessionToken(s.http));
    c.json({ type: "ping", t: 42 });
    expect((await c.waitFor("pong")).t).toBe(42);
    c.json({ type: "pause" });
    for (const f of syntheticFrames()) c.ws.send(f.data);
    c.json({ type: "end" });
    await c.closed;
    expect(c.messages.some((m) => m.type === "final")).toBe(false);
  });

  it("closes sessions sending audio faster than the per-minute cap", async () => {
    const s = await start({ MAX_AUDIO_BYTES_PER_MINUTE: "10000" });
    const c = new Client(s.ws);
    await c.ready(await sessionToken(s.http));
    for (const f of syntheticFrames().slice(0, 5)) c.ws.send(f.data);
    expect((await c.closed).code).toBe(CloseCode.RateLimited);
    expect((await c.waitFor("error")).code).toBe("quota-exceeded");
  });

  it("closes sessions that flood messages", async () => {
    const s = await start({ WS_MESSAGES_PER_SECOND: "5" });
    const c = new Client(s.ws);
    await c.ready(await sessionToken(s.http));
    for (let i = 0; i < 30; i++) c.json({ type: "ping", t: i });
    expect((await c.closed).code).toBe(CloseCode.RateLimited);
  });

  it("limits concurrent sessions per IP", async () => {
    const s = await start({ MAX_CONCURRENT_SESSIONS_PER_IP: "1" });
    const first = new Client(s.ws);
    await first.opened;
    await expect(new Client(s.ws).opened).rejects.toThrow("HTTP 429");
    first.ws.close();
    await first.closed;
    const again = new Client(s.ws);
    await again.opened;
    again.ws.close();
  });

  it("stops issuing sessions once the daily budget is used up", async () => {
    // 1 minute budget; send a little over a minute of audio at full speed with a high rate cap.
    const s = await start({ DAILY_AUDIO_MINUTES_BUDGET: "1", MAX_AUDIO_BYTES_PER_MINUTE: "10000000", WS_MESSAGES_PER_SECOND: "10000" });
    const cookie = await grantCookie(s.http);
    const c = new Client(s.ws);
    await c.ready(await sessionToken(s.http, cookie));
    const frames = syntheticFrames({ bursts: 25, toneMs: 1500, silenceMs: 1000 });
    for (const f of frames) c.ws.send(f.data);
    expect((await c.closed).code).toBe(CloseCode.RateLimited);
    expect((await c.waitFor("error")).code).toBe("budget-exhausted");
    expect((await post(s.http, "/api/session", {}, { cookie })).status).toBe(503);
  });
});

describe("routing over the socket", () => {
  const twoRoutes = { ROUTE_PRIORITY: "echo,echo-stt+echo-translator", ECHO_LANGUAGES: "ar-AE,ja-JP" };

  it("publishes picker languages derived from the configured providers", async () => {
    const s = await start(twoRoutes);
    const caps = (await (await fetch(`${s.http}/api/capabilities`)).json()) as {
      sources: string[];
      targets: string[];
      autoDetect: boolean;
    };
    expect(caps.autoDetect).toBe(true);
    expect(caps.sources).toContain("ar-AE");
    // fr-FR is reachable only through the split route's translator.
    expect(caps.targets).toContain("fr-FR");
    expect(caps.targets).toContain("ja-JP");
  });

  it("uses the split route for targets the combined route lacks", async () => {
    const s = await start(twoRoutes);
    const c = new Client(s.ws);
    const ready = await c.ready(await sessionToken(s.http), { source: "auto", target: "fr" });
    expect(ready.route).toEqual({ kind: "split", providers: ["echo-stt", "echo-translator"] });
    for (const f of syntheticFrames()) c.ws.send(f.data);
    c.json({ type: "end" });
    await c.closed;
    const translated = c.messages.filter((m) => m.type === "final" && m.translation !== null);
    expect(translated[0]).toMatchObject({ translation: { lang: "fr-FR", text: "[fr-FR] Welcome everyone to this year's developer conference." } });
  });

  it("switches to the next route mid-session when a provider fails, keeping the socket open", async () => {
    // Audio is sent faster than real time here, so lift the per-socket message rate limit.
    const s = await start({ ...twoRoutes, ECHO_FAIL_AFTER_FINALS: "1", WS_MESSAGES_PER_SECOND: "1000" });
    const c = new Client(s.ws);
    const ready = await c.ready(await sessionToken(s.http), { source: "auto", target: "de" });
    expect(ready.route.kind).toBe("combined");

    for (const f of syntheticFrames({ bursts: 3 })) c.ws.send(f.data);
    await c.waitFor("route");
    // Give the split route time to produce captions for the remaining audio.
    await new Promise((r) => setTimeout(r, 300));
    c.json({ type: "end" });
    expect((await c.closed).code).toBe(CloseCode.Normal);

    expect(c.messages.find((m) => m.type === "route")).toEqual({
      type: "route",
      route: { kind: "split", providers: ["echo-stt", "echo-translator"] },
      reason: "fallback",
    });
    const finals = c.messages.filter((m) => m.type === "final" && m.translation !== null);
    expect(finals.length).toBeGreaterThanOrEqual(2);
    expect(c.messages.some((m) => m.type === "error" && m.fatal)).toBe(false);
  });

  it("changes target language mid-session without reusing caption ids", async () => {
    const s = await start(twoRoutes);
    const c = new Client(s.ws);
    await c.ready(await sessionToken(s.http), { source: "auto", target: "en" });
    for (const f of syntheticFrames()) c.ws.send(f.data);
    await c.waitFor("final");

    c.json({ type: "config", source: "auto", target: "ja" });
    const deadline = Date.now() + 3000;
    while (c.messages.filter((m) => m.type === "ready").length < 2 && Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 10));
    }
    for (const f of syntheticFrames({ startSeq: 100 })) c.ws.send(f.data);
    c.json({ type: "end" });
    await c.closed;

    const finals = c.messages.filter((m) => m.type === "final");
    expect(finals.map((f) => f.translation?.lang)).toEqual(["en-US", "ja-JP"]);
    expect(new Set(finals.map((f) => f.segmentId)).size).toBe(2);
  });
});
