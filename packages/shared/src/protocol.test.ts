import { describe, expect, it } from "vitest";
import { MAX_TEXT_MESSAGE_BYTES, parseClientMessage, parseServerMessage } from "./protocol";

const json = (v: unknown) => JSON.stringify(v);
const token = "a".repeat(32) + ".sig_-";

describe("parseClientMessage", () => {
  it("accepts a valid hello", () => {
    const r = parseClientMessage(json({ type: "hello", protocol: 1, token }));
    expect(r.ok).toBe(true);
  });

  it("canonicalizes language tags in config and defaults tts to false", () => {
    const r = parseClientMessage(json({ type: "config", source: "auto", target: "zh-hans", candidates: ["AR-ae"] }));
    expect(r).toEqual({
      ok: true,
      value: { type: "config", source: "auto", target: "zh-Hans", candidates: ["ar-AE"], tts: false },
    });
  });

  it.each([
    ["malformed JSON", "{"],
    ["a JSON array", "[]"],
    ["a JSON string", '"hello"'],
    ["null", "null"],
    ["unknown type", json({ type: "shutdown" })],
    ["missing type", json({ token })],
    ["unknown field", json({ type: "hello", protocol: 1, token, admin: true })],
    ["prototype pollution key", '{"type":"pause","__proto__":{"polluted":true}}'],
    ["wrong protocol version", json({ type: "hello", protocol: 2, token })],
    ["token with illegal characters", json({ type: "hello", protocol: 1, token: "a".repeat(20) + "<>" })],
    ["short token", json({ type: "hello", protocol: 1, token: "abc" })],
    ["invalid target tag", json({ type: "config", source: "auto", target: "klingon!!" })],
    ["invalid source tag", json({ type: "config", source: "../../etc", target: "en" })],
    ["too many candidates", json({ type: "config", source: "auto", target: "en", candidates: Array(11).fill("en") })],
    ["control chars in phrase hint", json({ type: "config", source: "auto", target: "en", phraseHints: ["ok\u0000"] })],
    ["bidi override in phrase hint", json({ type: "config", source: "auto", target: "en", phraseHints: ["a‮b"] })],
    ["non-boolean tts", json({ type: "config", source: "auto", target: "en", tts: "yes" })],
    ["negative ping time", json({ type: "ping", t: -1 })],
    ["string ping time", json({ type: "ping", t: "1" })],
  ])("rejects %s", (_label, raw) => {
    expect(parseClientMessage(raw).ok).toBe(false);
  });

  it("rejects oversized messages before parsing", () => {
    const big = json({ type: "config", source: "auto", target: "en", phraseHints: ["x".repeat(MAX_TEXT_MESSAGE_BYTES)] });
    expect(parseClientMessage(big)).toEqual({ ok: false, error: "Message too large" });
  });

  it("counts multi-byte characters toward the size limit", () => {
    // 1500 three-byte characters are 4500 bytes even though the string length is 1500.
    const raw = json({ type: "config", source: "auto", target: "en", phraseHints: ["中".repeat(1500)] });
    expect(raw.length).toBeLessThan(MAX_TEXT_MESSAGE_BYTES);
    expect(parseClientMessage(raw)).toEqual({ ok: false, error: "Message too large" });
  });
});

describe("parseServerMessage", () => {
  it("accepts a final caption with a translation", () => {
    const r = parseServerMessage(
      json({
        type: "final",
        segmentId: "s1",
        text: "مرحبا",
        lang: "ar-AE",
        translation: { lang: "en", text: "Hello" },
        audioEndSeq: 12,
        offsetMs: 0,
        durationMs: 900,
      }),
    );
    expect(r.ok).toBe(true);
  });

  it("rejects an error message with an unknown code", () => {
    expect(parseServerMessage(json({ type: "error", code: "oops", message: "", fatal: true })).ok).toBe(false);
  });
});
