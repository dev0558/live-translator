import { z } from "zod";

const bool = z
  .enum(["true", "false", "1", "0"])
  .transform((v) => v === "true" || v === "1");

const int = (def: number, min = 1, max = Number.MAX_SAFE_INTEGER) =>
  z.coerce.number().int().min(min).max(max).default(def);

const list = (def = "") =>
  z
    .string()
    .default(def)
    .transform((s) =>
      s
        .split(",")
        .map((x) => x.trim())
        .filter(Boolean),
    );

const envSchema = z.object({
  NODE_ENV: z.enum(["development", "production", "test"]).default("development"),
  HOST: z.string().default("0.0.0.0"),
  PORT: int(8080, 1, 65535),
  LOG_LEVEL: z.enum(["fatal", "error", "warn", "info", "debug", "trace", "silent"]).default("info"),

  /** Exact browser origins allowed to call the API and open sockets, comma separated. */
  ALLOWED_ORIGINS: list().refine((l) => l.length > 0, "At least one allowed origin is required"),
  /** Number of reverse proxies in front of the server whose X-Forwarded-For entries are trusted. */
  TRUST_PROXY_HOPS: int(0, 0, 5),

  /** scrypt hash of the shared access code; generate with `pnpm --filter @lt/server hash-code`. */
  ACCESS_CODE_HASH: z.string().regex(/^scrypt:\d+:\d+:\d+:[A-Za-z0-9+/=]+:[A-Za-z0-9+/=]+$/, {
    message: "Expected scrypt:N:r:p:salt:hash (use the hash-code script)",
  }),
  /** HMAC key for access grants and session tokens: at least 32 random bytes, base64 or hex. */
  TOKEN_SECRET: z.string().min(43, "TOKEN_SECRET must be at least 32 random bytes (base64 or hex)"),
  /** Mark cookies Secure. Must be true behind HTTPS; can be false for plain http://localhost dev. */
  COOKIE_SECURE: bool.optional(),
  ACCESS_GRANT_TTL_SECONDS: int(12 * 3600, 60, 7 * 24 * 3600),
  SESSION_TOKEN_TTL_SECONDS: int(60, 5, 600),

  // Abuse and cost controls
  ACCESS_ATTEMPTS_PER_MINUTE_PER_IP: int(5),
  SESSION_TOKENS_PER_MINUTE_PER_IP: int(20),
  WS_CONNECTS_PER_MINUTE_PER_IP: int(20),
  MAX_CONCURRENT_SESSIONS_PER_IP: int(3),
  MAX_CONCURRENT_SESSIONS: int(50),
  /** Text and binary messages per second per socket (audio is 10/s). */
  WS_MESSAGES_PER_SECOND: int(30),
  /** 16 kHz x 2 bytes x 60 s = 1,920,000 plus frame headers and headroom. */
  MAX_AUDIO_BYTES_PER_MINUTE: int(2_200_000),
  MAX_SESSION_SECONDS: int(90 * 60),
  HELLO_TIMEOUT_MS: int(3000, 100, 60_000),
  IDLE_TIMEOUT_SECONDS: int(120),
  /** Global audio minutes per UTC day across all sessions. 0 disables the budget. */
  DAILY_AUDIO_MINUTES_BUDGET: int(600, 0),

  /** Ordered routes; first that supports the language pair wins. */
  ROUTE_PRIORITY: list("echo,echo-stt+echo-translator"),
  /** Echo provider: which fixture languages to rotate through when source is auto. */
  ECHO_LANGUAGES: list("ar-AE,zh-CN,ja-JP,hi-IN,es-ES,de-DE"),
  /** whisper.cpp server for the "whisper" recognizer. */
  WHISPER_URL: z.string().url().default("http://127.0.0.1:8178"),
  /** Optional whisper-server with a larger model, used for final captions only. */
  WHISPER_FINAL_URL: z.string().url().optional(),
  /** Languages whose finals use WHISPER_FINAL_URL ("all", or a comma list); default South Asian. */
  WHISPER_FINAL_LANGUAGES: z.string().optional(),
  /** How often a partial (grey) caption is requested while someone speaks. Raise on CPU-only servers. */
  WHISPER_PARTIAL_INTERVAL_MS: int(1000, 250, 10_000),
  /** Per-request timeout for whisper-server. CPU-only servers need longer than the GPU default. */
  WHISPER_TIMEOUT_MS: int(30_000, 1000, 300_000),
  /** Hugging Face model id and cache for the "nllb" translator (relative to the repo root). */
  NLLB_MODEL: z.string().default("Xenova/nllb-200-distilled-600M"),
  NLLB_DTYPE: z.enum(["q8", "fp32", "fp16", "q4"]).default("q8"),
  LOCAL_MODELS_DIR: z.string().default("models/hf"),
  /** Per-caption translation timeout on split routes. Local CPU translation needs several seconds. */
  TRANSLATE_TIMEOUT_MS: int(15_000, 500, 120_000),
  /** Development only: make the combined echo route fail after N finals to test fallback. */
  ECHO_FAIL_AFTER_FINALS: int(0, 0),
});

export type Config = ReturnType<typeof loadConfig>;

export function loadConfig(env: NodeJS.ProcessEnv = process.env) {
  const parsed = envSchema.safeParse(env);
  if (!parsed.success) {
    const lines = parsed.error.issues.map((i) => `  ${i.path.join(".")}: ${i.message}`);
    throw new Error(`Invalid server configuration:\n${lines.join("\n")}`);
  }
  const c = parsed.data;
  const secret = decodeSecret(c.TOKEN_SECRET);
  if (secret.length < 32) throw new Error("TOKEN_SECRET must decode to at least 32 bytes");
  return {
    ...c,
    tokenSecret: secret,
    cookieSecure: c.COOKIE_SECURE ?? c.NODE_ENV === "production",
    allowedOrigins: c.ALLOWED_ORIGINS.map(normalizeOrigin),
  };
}

function decodeSecret(s: string): Buffer {
  if (/^[0-9a-f]+$/i.test(s) && s.length % 2 === 0) return Buffer.from(s, "hex");
  return Buffer.from(s, "base64");
}

/** Lower-case scheme and host, drop default ports and any trailing slash. */
export function normalizeOrigin(origin: string): string {
  try {
    return new URL(origin).origin.toLowerCase();
  } catch {
    throw new Error(`Invalid origin in ALLOWED_ORIGINS: ${origin}`);
  }
}
