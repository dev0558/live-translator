import {
  CloseCode,
  type ConfigMessageInput,
  parseServerMessage,
  PROTOCOL_VERSION,
  type ServerMessage,
} from "@lt/shared/protocol";
import { LatencyStats, SendClock } from "../latency";

/** Session settings sent in the config message (the socket adds the message type). */
export type SessionConfig = Omit<ConfigMessageInput, "type">;

export type SocketState = "idle" | "connecting" | "ready" | "reconnecting" | "closed";

export interface CloseInfo {
  code: number;
  /** Server-provided error code from the last fatal error message, if any. */
  error: string | null;
  /** Whether the socket will reconnect on its own. */
  retrying: boolean;
}

export interface SocketEvents {
  onMessage: (msg: ServerMessage) => void;
  onState: (state: SocketState) => void;
  onClose: (info: CloseInfo) => void;
}

export interface SocketOptions {
  url: string;
  /** Mints a fresh single-use session token for each (re)connect. */
  getToken: () => Promise<string>;
  config: SessionConfig;
  events: SocketEvents;
}

/** Stop queueing audio when this much is waiting to be sent (about 8 s of audio). */
const MAX_BUFFERED_BYTES = 256 * 1024;
const READY_TIMEOUT_MS = 10_000;
const PING_INTERVAL_MS = 5000;
const RETRY_DELAYS_MS = [1000, 2000, 4000];
/** Close codes after which reconnecting cannot help. */
const NO_RETRY = new Set<number>([
  CloseCode.Normal,
  CloseCode.BadMessage,
  CloseCode.Unauthorized,
  CloseCode.Timeout,
  CloseCode.RateLimited,
  1009,
]);

export interface SocketStats {
  framesSent: number;
  framesDropped: number;
  bytesSent: number;
  reconnects: number;
  rttMs: number | null;
  partialLatency: LatencyStats;
  finalLatency: LatencyStats;
}

/**
 * Caption WebSocket. Sends hello then config on every connect, streams audio frames once the
 * server is ready, validates every server message, and measures speech-to-caption latency from
 * the audioEndSeq on each caption.
 */
export class CaptionSocket {
  private ws: WebSocket | null = null;
  private state: SocketState = "idle";
  private userClosed = false;
  private attempts = 0;
  private lastError: string | null = null;
  private pingTimer: ReturnType<typeof setInterval> | null = null;
  private readonly clock = new SendClock();
  private config: SessionConfig;

  readonly stats: SocketStats = {
    framesSent: 0,
    framesDropped: 0,
    bytesSent: 0,
    reconnects: 0,
    rttMs: null,
    partialLatency: new LatencyStats(),
    finalLatency: new LatencyStats(),
  };

  constructor(private readonly opts: SocketOptions) {
    this.config = opts.config;
  }

  get ready(): boolean {
    return this.state === "ready";
  }

  /** Connect and wait until the server reports ready (or fails). */
  async connect(): Promise<Extract<ServerMessage, { type: "ready" }>> {
    this.userClosed = false;
    this.setState(this.attempts > 0 ? "reconnecting" : "connecting");
    const token = await this.opts.getToken();
    const ws = new WebSocket(this.opts.url);
    ws.binaryType = "arraybuffer";
    this.ws = ws;
    this.lastError = null;

    return new Promise((resolve, reject) => {
      let settled = false;
      const timeout = setTimeout(() => {
        if (!settled) {
          settled = true;
          reject(new Error("timeout"));
          ws.close();
        }
      }, READY_TIMEOUT_MS);

      ws.onopen = () => {
        ws.send(JSON.stringify({ type: "hello", protocol: PROTOCOL_VERSION, token }));
        ws.send(JSON.stringify({ type: "config", ...this.config }));
      };

      ws.onmessage = (ev: MessageEvent) => {
        if (typeof ev.data !== "string") return;
        const parsed = parseServerMessage(ev.data);
        if (!parsed.ok) return; // Ignore anything that does not match the protocol.
        const msg = parsed.value;
        this.track(msg);
        if (msg.type === "error" && msg.fatal) this.lastError = msg.code;
        if (msg.type === "error" && !msg.fatal && !settled && msg.code === "unsupported-language") {
          settled = true;
          clearTimeout(timeout);
          reject(new Error(msg.code));
        }
        if (msg.type === "ready" && !settled) {
          settled = true;
          clearTimeout(timeout);
          this.attempts = 0;
          this.setState("ready");
          this.startPing();
          resolve(msg);
        }
        this.opts.events.onMessage(msg);
      };

      ws.onclose = (ev: CloseEvent) => {
        clearTimeout(timeout);
        this.stopPing();
        if (this.ws !== ws) return;
        this.ws = null;
        const retrying = !this.userClosed && !NO_RETRY.has(ev.code) && this.attempts < RETRY_DELAYS_MS.length;
        if (!settled) {
          settled = true;
          reject(new Error(this.lastError ?? `closed-${ev.code}`));
        }
        this.setState(retrying ? "reconnecting" : "closed");
        this.opts.events.onClose({ code: ev.code, error: this.lastError, retrying });
        if (retrying) this.scheduleRetry();
      };
    });
  }

  sendAudio(seq: number, data: ArrayBuffer): void {
    const ws = this.ws;
    if (!ws || this.state !== "ready" || ws.readyState !== WebSocket.OPEN) return;
    if (ws.bufferedAmount > MAX_BUFFERED_BYTES) {
      // The network cannot keep up; dropping is better than ever-growing caption delay.
      this.stats.framesDropped++;
      return;
    }
    this.clock.mark(seq, performance.now());
    ws.send(data);
    this.stats.framesSent++;
    this.stats.bytesSent += data.byteLength;
  }

  reconfigure(config: SessionConfig): void {
    this.config = config;
    this.sendJson({ type: "config", ...config });
  }

  pause(): void {
    this.sendJson({ type: "pause" });
  }

  resume(): void {
    this.sendJson({ type: "resume" });
  }

  /** Ask the server to flush final captions and end the session cleanly. */
  end(): void {
    this.userClosed = true;
    if (this.ws?.readyState === WebSocket.OPEN) this.sendJson({ type: "end" });
    else this.close();
  }

  close(): void {
    this.userClosed = true;
    this.ws?.close(CloseCode.Normal);
  }

  private track(msg: ServerMessage): void {
    const now = performance.now();
    if (msg.type === "partial" || msg.type === "final") {
      const elapsed = this.clock.elapsed(msg.audioEndSeq, now);
      if (elapsed !== null) (msg.type === "final" ? this.stats.finalLatency : this.stats.partialLatency).add(elapsed);
    } else if (msg.type === "pong") {
      this.stats.rttMs = now - msg.t;
    }
  }

  private scheduleRetry(): void {
    const delay = RETRY_DELAYS_MS[this.attempts] ?? 4000;
    this.attempts++;
    this.stats.reconnects++;
    setTimeout(() => {
      if (this.userClosed) return;
      this.connect().catch(() => undefined);
    }, delay);
  }

  private startPing(): void {
    this.stopPing();
    this.pingTimer = setInterval(() => this.sendJson({ type: "ping", t: performance.now() }), PING_INTERVAL_MS);
  }

  private stopPing(): void {
    if (this.pingTimer !== null) clearInterval(this.pingTimer);
    this.pingTimer = null;
  }

  private sendJson(msg: unknown): void {
    if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(msg));
  }

  private setState(state: SocketState): void {
    this.state = state;
    this.opts.events.onState(state);
  }
}
