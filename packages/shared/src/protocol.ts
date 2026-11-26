import { z } from "zod";
import { canonicalizeTag } from "./bcp47";

/**
 * WebSocket protocol between the browser and the backend.
 *
 * Binary messages (client to server) carry audio frames, see audio/frame.ts.
 * Text messages are JSON objects with a "type" field, validated on both ends with these schemas.
 * Every object schema is strict: unknown fields are rejected, not ignored.
 */
export const PROTOCOL_VERSION = 1;

/** Upper bound for any JSON text message in either direction, checked before JSON.parse. */
export const MAX_TEXT_MESSAGE_BYTES = 4096;
export const MAX_SERVER_TEXT_MESSAGE_BYTES = 64 * 1024;

export const languageTag = z
  .string()
  .max(35)
  .transform((value, ctx) => {
    const tag = canonicalizeTag(value);
    if (!tag) {
      ctx.addIssue({ code: "custom", message: "Invalid BCP-47 language tag" });
      return z.NEVER;
    }
    return tag;
  });

export const sourceLanguage = z.union([z.literal("auto"), languageTag]);

const phraseHint = z
  .string()
  .min(1)
  .max(100)
  // Printable text only: no control characters.
  .regex(/^[^\p{Cc}\p{Cf}]+$/u, "Phrase hints must not contain control characters");

// Client to server ---------------------------------------------------------------------------

export const helloMessage = z.strictObject({
  type: z.literal("hello"),
  protocol: z.literal(PROTOCOL_VERSION),
  token: z.string().min(16).max(1024).regex(/^[A-Za-z0-9_.-]+$/),
});

export const configMessage = z.strictObject({
  type: z.literal("config"),
  source: sourceLanguage,
  target: languageTag,
  /** Likely spoken languages, used when the provider cannot detect without candidates. */
  candidates: z.array(languageTag).max(10).optional(),
  phraseHints: z.array(phraseHint).max(200).optional(),
  tts: z.boolean().default(false),
});

export const controlMessage = z.strictObject({
  type: z.enum(["pause", "resume", "end"]),
});

export const pingMessage = z.strictObject({
  type: z.literal("ping"),
  t: z.number().finite().nonnegative(),
});

export const clientMessage = z.discriminatedUnion("type", [
  helloMessage,
  configMessage,
  controlMessage,
  pingMessage,
]);

export type HelloMessage = z.infer<typeof helloMessage>;
export type ConfigMessage = z.infer<typeof configMessage>;
export type ConfigMessageInput = z.input<typeof configMessage>;
export type ClientMessage = z.infer<typeof clientMessage>;

// Server to client ---------------------------------------------------------------------------

export const errorCode = z.enum([
  "bad-message",
  "unauthorized",
  "rate-limited",
  "quota-exceeded",
  "budget-exhausted",
  "session-expired",
  "idle-timeout",
  "unsupported-language",
  "provider-error",
  "server-busy",
  "internal",
]);
export type ErrorCode = z.infer<typeof errorCode>;

const segmentFields = {
  segmentId: z.string().max(64),
  text: z.string().max(10_000),
  /** Detected (or configured) source language of this segment, or null if unknown yet. */
  lang: languageTag.nullable(),
  translation: z
    .strictObject({ lang: languageTag, text: z.string().max(10_000) })
    .nullable(),
  /** Sequence number of the client frame containing the end of this segment's audio. */
  audioEndSeq: z.number().int().nonnegative(),
  offsetMs: z.number().nonnegative(),
  durationMs: z.number().nonnegative(),
};

export const serverMessage = z.discriminatedUnion("type", [
  z.strictObject({
    type: z.literal("ready"),
    sessionId: z.string().max(64),
    route: z.strictObject({
      kind: z.enum(["combined", "split"]),
      providers: z.array(z.string().max(64)).max(4),
    }),
    limits: z.strictObject({
      maxSessionSeconds: z.number().int().positive(),
      maxAudioBytesPerMinute: z.number().int().positive(),
    }),
  }),
  z.strictObject({ type: z.literal("partial"), ...segmentFields }),
  z.strictObject({ type: z.literal("final"), ...segmentFields }),
  z.strictObject({ type: z.literal("lang-detected"), lang: languageTag }),
  /** The chosen speaker language does not match what is being spoken. */
  z.strictObject({ type: z.literal("lang-mismatch"), chosen: languageTag, heard: languageTag }),
  /** The session switched provider path mid-stream (a provider failed). */
  z.strictObject({
    type: z.literal("route"),
    route: z.strictObject({
      kind: z.enum(["combined", "split"]),
      providers: z.array(z.string().max(64)).max(4),
    }),
    reason: z.enum(["fallback"]),
  }),
  z.strictObject({
    type: z.literal("error"),
    code: errorCode,
    message: z.string().max(500),
    fatal: z.boolean(),
  }),
  z.strictObject({
    type: z.literal("usage"),
    audioSeconds: z.number().nonnegative(),
    remainingSeconds: z.number().nonnegative(),
  }),
  z.strictObject({ type: z.literal("pong"), t: z.number() }),
  z.strictObject({ type: z.literal("ended"), reason: z.string().max(64) }),
]);

export type ServerMessage = z.infer<typeof serverMessage>;
export type ServerMessageInput = z.input<typeof serverMessage>;
export type SegmentMessage = Extract<ServerMessage, { type: "partial" | "final" }>;

// Close codes (4000-4999 are reserved for applications by RFC 6455) --------------------------

export const CloseCode = {
  Normal: 1000,
  GoingAway: 1001,
  BadMessage: 4400,
  Unauthorized: 4401,
  Timeout: 4408,
  RateLimited: 4429,
  Internal: 4500,
  ProviderError: 4502,
  ServerBusy: 4503,
} as const;

// Parsing helpers ----------------------------------------------------------------------------

export type ParseResult<T> = { ok: true; value: T } | { ok: false; error: string };

function parseJson<T>(raw: string, schema: z.ZodType<T>, maxBytes: number): ParseResult<T> {
  // String length is a lower bound on UTF-8 bytes; check the cheap bound first.
  if (raw.length > maxBytes || utf8Length(raw) > maxBytes) {
    return { ok: false, error: "Message too large" };
  }
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return { ok: false, error: "Malformed JSON" };
  }
  const result = schema.safeParse(data);
  if (!result.success) {
    const issue = result.error.issues[0];
    const path = issue?.path.join(".") || "(root)";
    return { ok: false, error: `${path}: ${issue?.message ?? "invalid"}` };
  }
  return { ok: true, value: result.data };
}

export function parseClientMessage(raw: string): ParseResult<ClientMessage> {
  return parseJson(raw, clientMessage, MAX_TEXT_MESSAGE_BYTES);
}

export function parseServerMessage(raw: string): ParseResult<ServerMessage> {
  return parseJson(raw, serverMessage, MAX_SERVER_TEXT_MESSAGE_BYTES);
}

function utf8Length(s: string): number {
  let n = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c < 0x80) n += 1;
    else if (c < 0x800) n += 2;
    else if (c >= 0xd800 && c <= 0xdbff) {
      n += 4;
      i++;
    } else n += 3;
  }
  return n;
}
