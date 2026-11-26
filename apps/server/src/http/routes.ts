import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import type { Config } from "../config";
import { providerNotices } from "../providers/registry";
import { type ProviderRegistry, summarizeCapabilities } from "../routing/router";
import { verifyAccessCode } from "../security/access-code";
import type { DailyAudioBudget } from "../security/quota";
import { MemoryRateLimiter } from "../security/rate-limit";
import { clientIp, originAllowed, parseCookies } from "../security/request";
import type { TokenService } from "../security/tokens";

export const GRANT_COOKIE = "lt_grant";

export interface RouteDeps {
  config: Config;
  registry: ProviderRegistry;
  tokens: TokenService;
  budget: DailyAudioBudget;
}

const accessBody = z.strictObject({ accessCode: z.string().min(1).max(256) });

/**
 * HTTP API (all JSON, all under /api):
 *   GET    /api/health    liveness
 *   GET    /api/info      which providers receive audio (for the consent screen) and limits
 *   GET    /api/capabilities  languages the configured routes support (for the pickers)
 *   GET    /api/access    { granted } - whether this browser holds a valid grant cookie
 *   POST   /api/access    exchange the access code for an HttpOnly grant cookie
 *   DELETE /api/access    forget the grant
 *   POST   /api/session   mint a single-use WebSocket session token from the grant
 *
 * State-changing routes require an allowed Origin header in addition to SameSite=Strict
 * cookies, so they cannot be driven cross-site.
 */
export function registerRoutes(app: FastifyInstance, deps: RouteDeps): void {
  const { config, tokens, budget, registry } = deps;
  const accessLimiter = MemoryRateLimiter.perMinute(config.ACCESS_ATTEMPTS_PER_MINUTE_PER_IP);
  const sessionLimiter = MemoryRateLimiter.perMinute(config.SESSION_TOKENS_PER_MINUTE_PER_IP);

  const ipOf = (req: FastifyRequest) => clientIp(req.headers, req.socket.remoteAddress, config.TRUST_PROXY_HOPS);

  const requireOrigin = (req: FastifyRequest, reply: FastifyReply): boolean => {
    if (originAllowed(req.headers.origin, config.allowedOrigins)) return true;
    void reply.code(403).send({ error: "origin-not-allowed" });
    return false;
  };

  const grantFrom = (req: FastifyRequest) => {
    const raw = parseCookies(req.headers.cookie).get(GRANT_COOKIE);
    if (!raw) return null;
    const result = tokens.verifyGrant(raw);
    return result.ok ? result.payload : null;
  };

  const cookie = (value: string, maxAgeSeconds: number) =>
    [
      `${GRANT_COOKIE}=${value}`,
      "Path=/api",
      "HttpOnly",
      "SameSite=Strict",
      `Max-Age=${maxAgeSeconds}`,
      ...(config.cookieSecure ? ["Secure"] : []),
    ].join("; ");

  app.get("/api/health", async () => ({ ok: true }));

  const info = { providers: providerNotices(config), limits: { maxSessionSeconds: config.MAX_SESSION_SECONDS } };
  app.get("/api/info", async () => info);

  // Computed once: provider capabilities do not change while the server runs.
  const capabilities = summarizeCapabilities(registry, config.ROUTE_PRIORITY);
  app.get("/api/capabilities", async () => capabilities);

  app.get("/api/access", async (req) => ({ granted: grantFrom(req) !== null }));

  app.post("/api/access", async (req, reply) => {
    if (!requireOrigin(req, reply)) return;
    const ipHash = tokens.ipHash(ipOf(req));
    if (!accessLimiter.take(ipHash)) {
      return reply.code(429).header("retry-after", "60").send({ error: "rate-limited" });
    }
    const body = accessBody.safeParse(req.body);
    if (!body.success) return reply.code(400).send({ error: "bad-request" });

    if (!(await verifyAccessCode(body.data.accessCode, config.ACCESS_CODE_HASH))) {
      req.log.info({ iph: ipHash }, "access code rejected");
      return reply.code(401).send({ error: "invalid-code" });
    }
    const grant = tokens.issueGrant(config.ACCESS_GRANT_TTL_SECONDS);
    req.log.info({ iph: ipHash }, "access granted");
    return reply
      .header("set-cookie", cookie(grant.token, config.ACCESS_GRANT_TTL_SECONDS))
      .send({ granted: true, expiresAt: grant.expiresAt });
  });

  app.delete("/api/access", async (req, reply) => {
    if (!requireOrigin(req, reply)) return;
    return reply.header("set-cookie", cookie("", 0)).send({ granted: false });
  });

  app.post("/api/session", async (req, reply) => {
    if (!requireOrigin(req, reply)) return;
    const ip = ipOf(req);
    if (!sessionLimiter.take(tokens.ipHash(ip))) {
      return reply.code(429).header("retry-after", "60").send({ error: "rate-limited" });
    }
    const grant = grantFrom(req);
    if (!grant) return reply.code(401).send({ error: "no-grant" });
    if (budget.exhausted()) return reply.code(503).send({ error: "budget-exhausted" });

    const session = tokens.issueSession(grant.jti, ip, config.SESSION_TOKEN_TTL_SECONDS);
    return reply.send({ token: session.token, expiresAt: session.expiresAt, wsPath: "/ws" });
  });
}
