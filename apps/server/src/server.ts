import Fastify, { type FastifyInstance, LogController } from "fastify";
import type { Config } from "./config";
import { registerRoutes } from "./http/routes";
import { buildRegistry } from "./providers/registry";
import type { ProviderRegistry } from "./routing/router";
import { DailyAudioBudget } from "./security/quota";
import { ConcurrencyLimiter } from "./security/rate-limit";
import { TokenService } from "./security/tokens";
import { attachGateway } from "./ws/gateway";

export interface ServerOverrides {
  registry?: ProviderRegistry;
}

/** Builds the HTTP API and WebSocket gateway without listening, so tests can drive it. */
export async function buildServer(config: Config, overrides: ServerOverrides = {}): Promise<FastifyInstance> {
  const app = Fastify({
    logger: {
      level: config.LOG_LEVEL,
      // Never log cookies, tokens, request bodies or raw IPs; request logs carry method and path.
      redact: ["req.headers.cookie", "req.headers.authorization", "res.headers['set-cookie']"],
      serializers: {
        req: (req) => ({ method: req.method, url: (req.url ?? "").split("?")[0] ?? "" }),
        res: (res) => ({ statusCode: res.statusCode }),
      },
    },
    bodyLimit: 2048,
    // Client IPs are derived by our own trusted-hop logic, not by Fastify's trustProxy.
    trustProxy: false,
    // Per-request lines are noise in production; health checks are never logged.
    logController: new LogController({
      disableRequestLogging: (req) => config.NODE_ENV === "production" || req.url === "/api/health",
    }),
    return503OnClosing: true,
  });

  // API responses are data, never documents: lock everything down.
  app.addHook("onSend", async (_req, reply, payload) => {
    reply.header("cache-control", "no-store");
    reply.header("x-content-type-options", "nosniff");
    reply.header("content-security-policy", "default-src 'none'; frame-ancestors 'none'");
    reply.header("referrer-policy", "no-referrer");
    reply.header("cross-origin-resource-policy", "same-origin");
    reply.header("x-frame-options", "DENY");
    return payload;
  });

  const tokens = new TokenService(config.tokenSecret);
  const budget = new DailyAudioBudget(config.DAILY_AUDIO_MINUTES_BUDGET);
  const concurrency = new ConcurrencyLimiter(config.MAX_CONCURRENT_SESSIONS_PER_IP, config.MAX_CONCURRENT_SESSIONS);
  const registry = overrides.registry ?? buildRegistry(config, (msg) => app.log.info(msg));

  registerRoutes(app, { config, tokens, budget, registry });

  const gateway = attachGateway(app.server, { config, tokens, registry, budget, concurrency, log: app.log });
  app.addHook("preClose", async () => gateway.close());

  return app;
}
