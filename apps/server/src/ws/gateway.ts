import { STATUS_CODES, type IncomingMessage, type Server } from "node:http";
import type { Duplex } from "node:stream";
import type { FastifyBaseLogger } from "fastify";
import { WebSocketServer } from "ws";
import { FRAME_BYTES } from "@lt/shared/audio";
import { MAX_TEXT_MESSAGE_BYTES } from "@lt/shared/protocol";
import type { Config } from "../config";
import type { ProviderRegistry } from "../routing/router";
import type { DailyAudioBudget } from "../security/quota";
import { type ConcurrencyLimiter, MemoryRateLimiter } from "../security/rate-limit";
import { clientIp, originAllowed } from "../security/request";
import type { TokenService } from "../security/tokens";
import { Connection } from "./connection";

export const WS_PATH = "/ws";

export interface GatewayDeps {
  config: Config;
  tokens: TokenService;
  registry: ProviderRegistry;
  budget: DailyAudioBudget;
  concurrency: ConcurrencyLimiter;
  log: FastifyBaseLogger;
}

/**
 * Handles HTTP upgrades on /ws. Cheap checks run before the WebSocket handshake completes, so
 * rejected clients never get a socket: path, Origin allowlist, connect rate per IP, and
 * concurrent sessions per IP and globally. Authentication happens in the first message.
 */
export function attachGateway(server: Server, deps: GatewayDeps): { close: () => Promise<void> } {
  const { config, tokens, log } = deps;
  const connectLimiter = MemoryRateLimiter.perMinute(config.WS_CONNECTS_PER_MINUTE_PER_IP);

  const wss = new WebSocketServer({
    noServer: true,
    // One audio frame or one control message; anything larger is a protocol violation.
    maxPayload: Math.max(FRAME_BYTES, MAX_TEXT_MESSAGE_BYTES) + 64,
    // Audio is incompressible and compression adds CPU and memory per socket.
    perMessageDeflate: false,
    clientTracking: true,
  });

  const onUpgrade = (req: IncomingMessage, socket: Duplex, head: Buffer) => {
    socket.on("error", () => socket.destroy());
    const path = (req.url ?? "").split("?")[0];
    if (path !== WS_PATH) return reject(socket, 404);

    const ip = clientIp(req.headers, req.socket.remoteAddress, config.TRUST_PROXY_HOPS);
    const ipHash = tokens.ipHash(ip);
    if (!originAllowed(req.headers.origin, config.allowedOrigins)) {
      log.info({ iph: ipHash }, "ws upgrade rejected: origin");
      return reject(socket, 403);
    }
    if (!connectLimiter.take(ipHash)) return reject(socket, 429);
    const release = deps.concurrency.acquire(ipHash);
    if (typeof release === "string") return reject(socket, release === "total" ? 503 : 429);

    wss.handleUpgrade(req, socket, head, (ws) => {
      new Connection(ws, { ...deps, ip, ipHash, release }).run();
    });
  };

  server.on("upgrade", onUpgrade);

  return {
    close: async () => {
      server.off("upgrade", onUpgrade);
      for (const ws of wss.clients) ws.close(1001, "server shutting down");
      await new Promise<void>((resolve) => wss.close(() => resolve()));
    },
  };
}

function reject(socket: Duplex, status: number): void {
  if (!socket.writable) return void socket.destroy();
  socket.end(`HTTP/1.1 ${status} ${STATUS_CODES[status] ?? ""}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
  socket.destroy();
}
