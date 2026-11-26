import { randomBytes } from "node:crypto";
import { decodeFrame, FrameError } from "@lt/shared/audio";
import {
  CloseCode,
  type ConfigMessage,
  type ErrorCode,
  parseClientMessage,
  type ServerMessageInput,
} from "@lt/shared/protocol";
import type { FastifyBaseLogger } from "fastify";
import type { RawData, WebSocket } from "ws";
import type { Config } from "../config";
import { TranslationSession } from "../pipeline/session";
import { describeRoute, resolveRoutes, type ProviderRegistry } from "../routing/router";
import { AudioRateQuota, type DailyAudioBudget } from "../security/quota";
import { MemoryRateLimiter } from "../security/rate-limit";
import type { TokenService } from "../security/tokens";

export interface ConnectionContext {
  config: Config;
  tokens: TokenService;
  registry: ProviderRegistry;
  budget: DailyAudioBudget;
  ip: string;
  ipHash: string;
  log: FastifyBaseLogger;
  /** Releases this connection's concurrency slot. */
  release: () => void;
}

type State = "hello" | "config" | "streaming" | "paused" | "closed";

/** Drop partial captions (never finals) when the client is this far behind. */
const PARTIAL_BACKPRESSURE_BYTES = 256 * 1024;
const USAGE_INTERVAL_MS = 10_000;

/**
 * State machine for one socket:
 *   hello  -> (valid single-use token)  -> config
 *   config -> (valid config, route ok)  -> streaming <-> paused
 *   any    -> (error, limit, timeout)   -> closed
 *
 * Every inbound message is rate limited and schema validated before it is acted on. Audio is
 * accepted only in the streaming state and is metered per session and against the daily budget.
 */
export class Connection {
  readonly id = randomBytes(8).toString("hex");
  private state: State = "hello";
  private session: TranslationSession | null = null;
  private readonly limiter: MemoryRateLimiter;
  private readonly quota: AudioRateQuota;
  private readonly log: FastifyBaseLogger;
  private readonly startedAt = Date.now();
  private lastAudioAt = Date.now();
  private timers: NodeJS.Timeout[] = [];
  private busy: Promise<void> = Promise.resolve();

  constructor(
    private readonly ws: WebSocket,
    private readonly ctx: ConnectionContext,
  ) {
    const c = ctx.config;
    this.limiter = new MemoryRateLimiter(c.WS_MESSAGES_PER_SECOND * 2, c.WS_MESSAGES_PER_SECOND);
    this.quota = new AudioRateQuota(c.MAX_AUDIO_BYTES_PER_MINUTE);
    this.log = ctx.log.child({ conn: this.id, iph: ctx.ipHash });
  }

  run(): void {
    this.log.info("socket opened");
    this.timers.push(
      setTimeout(() => {
        if (this.state === "hello") this.fail("unauthorized", "No hello received", CloseCode.Unauthorized);
      }, this.ctx.config.HELLO_TIMEOUT_MS),
    );
    this.ws.on("message", (data, isBinary) => this.onMessage(data, isBinary));
    this.ws.on("close", (code) => this.cleanup(code));
    this.ws.on("error", (err) => this.log.warn({ err: err.message }, "socket error"));
  }

  private onMessage(data: RawData, isBinary: boolean): void {
    if (this.state === "closed") return;
    if (!this.limiter.take("m")) {
      this.fail("rate-limited", "Too many messages", CloseCode.RateLimited);
      return;
    }
    const buf = Array.isArray(data) ? Buffer.concat(data) : Buffer.isBuffer(data) ? data : Buffer.from(data);
    if (isBinary) this.onAudio(buf);
    else this.onText(buf.toString("utf8"));
  }

  private onAudio(buf: Buffer): void {
    if (this.state === "paused") return; // in-flight frames after pause are dropped, not errors
    if (this.state !== "streaming" || !this.session) {
      this.fail("bad-message", "Audio sent before configuration", CloseCode.BadMessage);
      return;
    }
    let frame;
    try {
      frame = decodeFrame(buf);
    } catch (err) {
      this.fail("bad-message", err instanceof FrameError ? err.message : "Bad audio frame", CloseCode.BadMessage);
      return;
    }
    if (!this.quota.add(buf.byteLength)) {
      this.fail("quota-exceeded", "Audio is arriving faster than real time", CloseCode.RateLimited);
      return;
    }
    if (!this.ctx.budget.chargeBytes(frame.pcm.byteLength)) {
      this.fail("budget-exhausted", "The daily audio budget for this service is used up", CloseCode.RateLimited);
      return;
    }
    this.lastAudioAt = Date.now();
    this.session.write(frame.seq, frame.pcm);
  }

  private onText(raw: string): void {
    const parsed = parseClientMessage(raw);
    if (!parsed.ok) {
      this.fail("bad-message", parsed.error, CloseCode.BadMessage);
      return;
    }
    const msg = parsed.value;

    if (this.state === "hello") {
      if (msg.type !== "hello") {
        this.fail("unauthorized", "Expected hello", CloseCode.Unauthorized);
        return;
      }
      const result = this.ctx.tokens.consumeSession(msg.token, this.ctx.ip);
      if (!result.ok) {
        this.log.info({ reason: result.reason }, "session token rejected");
        this.fail("unauthorized", "Invalid or expired session token", CloseCode.Unauthorized);
        return;
      }
      this.state = "config";
      return;
    }

    switch (msg.type) {
      case "hello":
        this.fail("bad-message", "Duplicate hello", CloseCode.BadMessage);
        return;
      case "ping":
        this.send({ type: "pong", t: msg.t });
        return;
      case "config":
        this.serial(() => this.configure(msg));
        return;
      case "pause":
        if (this.state !== "streaming") return;
        this.state = "paused";
        this.serial(async () => this.session?.pause());
        return;
      case "resume":
        if (this.state !== "paused") return;
        this.serial(async () => {
          await this.session?.resume();
          this.lastAudioAt = Date.now();
          if (this.state === "paused") this.state = "streaming";
        });
        return;
      case "end":
        this.serial(async () => {
          await this.session?.end();
          this.send({ type: "ended", reason: "client-ended" });
          this.close(CloseCode.Normal, "ended");
        });
        return;
    }
  }

  private async configure(msg: ConfigMessage): Promise<void> {
    if (this.state === "closed") return;
    const { routes, skipped } = resolveRoutes(
      { source: msg.source, target: msg.target, ...(msg.candidates ? { candidates: msg.candidates } : {}) },
      this.ctx.registry,
      this.ctx.config.ROUTE_PRIORITY,
    );
    const first = routes[0];
    if (!first) {
      this.log.info({ source: msg.source, target: msg.target, skipped }, "no route");
      // Not fatal: the client can pick another language and send config again.
      this.send({
        type: "error",
        code: "unsupported-language",
        message: `No route for ${msg.source} -> ${msg.target}`,
        fatal: false,
      });
      return;
    }

    // Reconfiguration replaces the pipeline; captions already shown stay on the client.
    if (this.session) await this.session.end();
    const session = new TranslationSession({
      routes,
      translateTimeoutMs: this.ctx.config.TRANSLATE_TIMEOUT_MS,
      ...(msg.phraseHints ? { phraseHints: msg.phraseHints } : {}),
      send: (m) => this.send(m),
      onFatal: (e) => {
        this.log.warn({ retriable: e.retriable }, "provider error");
        this.fail("provider-error", e.message, CloseCode.ProviderError);
      },
      onFallback: (from, to) => {
        this.log.warn({ from: describeRoute(from), to: describeRoute(to) }, "provider failed, switching route");
      },
    });
    try {
      await session.start();
    } catch (err) {
      this.log.error({ err: (err as Error).message }, "provider start failed");
      this.fail("provider-error", "Could not start speech recognition", CloseCode.ProviderError);
      return;
    }
    // The socket may have closed while the provider was starting.
    if ((this.state as State) === "closed") {
      session.abort();
      return;
    }
    const isFirst = this.session === null;
    this.session = session;
    this.state = "streaming";
    this.lastAudioAt = Date.now();
    this.log.info(
      { route: session.routeDescription, fallbacks: routes.length - 1, source: msg.source, target: first.target },
      "session configured",
    );

    this.send({
      type: "ready",
      sessionId: this.id,
      route: session.routeDescription,
      limits: {
        maxSessionSeconds: this.ctx.config.MAX_SESSION_SECONDS,
        maxAudioBytesPerMinute: this.ctx.config.MAX_AUDIO_BYTES_PER_MINUTE,
      },
    });
    if (isFirst) this.startTimers();
  }

  private startTimers(): void {
    const c = this.ctx.config;
    const elapsed = Date.now() - this.startedAt;
    this.timers.push(
      setTimeout(
        () => this.fail("session-expired", "Maximum session length reached", CloseCode.Timeout),
        Math.max(0, c.MAX_SESSION_SECONDS * 1000 - elapsed),
      ),
      setInterval(() => {
        if (this.state === "streaming" && Date.now() - this.lastAudioAt > c.IDLE_TIMEOUT_SECONDS * 1000) {
          this.fail("idle-timeout", "No audio received", CloseCode.Timeout);
        }
      }, 5000),
      setInterval(() => {
        const remaining = this.ctx.budget.remaining();
        this.send({
          type: "usage",
          audioSeconds: Math.round((this.session?.audioSeconds ?? 0) * 10) / 10,
          remainingSeconds: Number.isFinite(remaining) ? Math.round(remaining) : c.MAX_SESSION_SECONDS,
        });
      }, USAGE_INTERVAL_MS),
    );
  }

  /** Run async handlers one at a time so config/pause/resume/end cannot interleave. */
  private serial(task: () => Promise<unknown>): void {
    this.busy = this.busy
      .then(task)
      .then(() => undefined)
      .catch((err: unknown) => {
        this.log.error({ err: (err as Error).message }, "handler failed");
        this.fail("internal", "Internal error", CloseCode.Internal);
      });
  }

  private send(msg: ServerMessageInput): void {
    if (this.ws.readyState !== this.ws.OPEN) return;
    if (msg.type === "partial" && this.ws.bufferedAmount > PARTIAL_BACKPRESSURE_BYTES) return;
    this.ws.send(JSON.stringify(msg));
  }

  private fail(code: ErrorCode, message: string, closeCode: number): void {
    if (this.state === "closed") return;
    this.log.info({ code }, "closing with error");
    this.send({ type: "error", code, message, fatal: true });
    this.close(closeCode, code);
  }

  private close(code: number, reason: string): void {
    if (this.state === "closed") return;
    this.state = "closed";
    this.ws.close(code, reason.slice(0, 120));
    // Do not wait forever for a client that ignores the close handshake.
    setTimeout(() => this.ws.terminate(), 2000).unref();
  }

  private cleanup(code: number): void {
    this.state = "closed";
    for (const t of this.timers) clearTimeout(t);
    this.timers = [];
    this.session?.abort();
    this.ctx.release();
    this.log.info(
      {
        code,
        durationSeconds: Math.round((Date.now() - this.startedAt) / 1000),
        audioSeconds: Math.round(this.session?.audioSeconds ?? 0),
      },
      "socket closed",
    );
    this.session = null;
  }
}
