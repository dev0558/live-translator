import { decodeFrame } from "@lt/shared/audio";
import type { RecognitionSegment } from "@lt/shared/interfaces";
import { describe, expect, it } from "vitest";
import { syntheticFrames } from "../../testing/fixtures";
import { speechTranslationContract } from "../../testing/speech-translation-contract";
import { EchoSpeechTranslation, reveal } from "./echo";

describe("EchoSpeechTranslation contract", () => {
  speechTranslationContract(() => new EchoSpeechTranslation());
});

async function run(rotation: string[], targets: string[], bursts = 3, fixed?: string) {
  const segments: RecognitionSegment[] = [];
  const stream = await new EchoSpeechTranslation({ rotation }).start({
    sampleRate: 16_000,
    languages: fixed ? { mode: "fixed", language: fixed } : { mode: "auto" },
    targets,
    onSegment: (s) => segments.push(s),
    onError: () => undefined,
  });
  for (const f of syntheticFrames({ bursts })) stream.write(decodeFrame(f.data).pcm);
  await stream.end();
  return segments;
}

describe("EchoSpeechTranslation behaviour", () => {
  it("rotates detected languages per utterance when auto-detecting", async () => {
    const finals = (await run(["ar-AE", "ja-JP"], ["en-US"])).filter((s) => s.kind === "final");
    expect(finals.map((f) => f.lang)).toEqual(["ar-AE", "ja-JP", "ar-AE"]);
    expect(finals[0]?.text).toContain("مرحبا");
    expect(finals[0]?.translations?.["en-US"]).toBe("Welcome everyone to this year's developer conference.");
  });

  it("uses the fixed language when one is configured", async () => {
    const finals = (await run(["ar-AE"], ["de-DE"], 1, "hi")).filter((s) => s.kind === "final");
    expect(finals[0]?.lang).toBe("hi-IN");
    expect(finals[0]?.translations?.["de-DE"]).toContain("Entwicklerkonferenz");
  });

  it("reports utterance timing from the start of the stream", async () => {
    const finals = (await run(["es-ES"], ["en-US"], 2)).filter((s) => s.kind === "final");
    // 1500 ms tone + 1000 ms silence per burst.
    expect(finals[0]?.offsetMs).toBe(0);
    expect(finals[0]?.durationMs).toBe(1500);
    expect(finals[1]?.offsetMs).toBe(2500);
  });

  it("grows partial text toward the final", async () => {
    const segs = (await run(["de-DE"], ["en-US"], 1)).filter((s) => s.segmentId === "echo-0");
    const partials = segs.filter((s) => s.kind === "partial").map((s) => s.text.length);
    expect(partials.length).toBeGreaterThan(2);
    expect([...partials].sort((a, b) => a - b)).toEqual(partials);
    expect(segs.at(-1)?.kind).toBe("final");
  });
});

describe("reveal", () => {
  it("cuts on word boundaries for spaced and unspaced scripts", () => {
    expect(reveal("one two three four", "en", 0.5)).toBe("one two");
    const zh = reveal("欢迎大家来到今年的开发者大会。", "zh", 0.3);
    expect(zh.length).toBeGreaterThan(0);
    expect("欢迎大家来到今年的开发者大会。".startsWith(zh)).toBe(true);
    expect(reveal("abc", "en", 1)).toBe("abc");
  });
});

describe("echo fixtures", () => {
  it("are written in the script their language tag implies", async () => {
    const { ECHO_SENTENCES } = await import("./fixtures");
    const { resolveScript } = await import("@lt/shared/script");
    const { scriptOf } = await import("@lt/shared/bcp47");
    for (const [lang, sentences] of Object.entries(ECHO_SENTENCES)) {
      expect(sentences).toHaveLength(3);
      for (const s of sentences) expect(resolveScript(lang, s), `${lang}: ${s}`).toBe(scriptOf(lang));
    }
  });

  it("distinguishes Assamese from Bengali by its letters", async () => {
    const { ECHO_SENTENCES } = await import("./fixtures");
    // Assamese uses RA U+09F0 and WA U+09F1; Bengali uses RA U+09B0.
    expect(ECHO_SENTENCES["as-IN"]!.join("")).toMatch(/[ৰৱ]/);
    expect(ECHO_SENTENCES["bn-IN"]!.join("")).not.toMatch(/[ৰৱ]/);
  });
});

describe("echo split route pieces", () => {
  it("translates fixture sentences and labels pseudo-translations", async () => {
    const { EchoTranslator } = await import("./echo");
    const t = new EchoTranslator(0);
    expect(await t.translate({ text: "مرحبا بكم جميعا في مؤتمر المطورين لهذا العام.", from: "ar-AE", to: "de-DE" })).toBe(
      "Willkommen alle zur diesjährigen Entwicklerkonferenz.",
    );
    expect(await t.translate({ text: "مرحبا بكم جميعا في مؤتمر المطورين لهذا العام.", from: "ar-AE", to: "fr-FR" })).toBe(
      "[fr-FR] Welcome everyone to this year's developer conference.",
    );
    expect(t.capabilities().targets).toContain("fr-FR");
  });

  it("recognizes without translations and can simulate a failure on the combined route", async () => {
    const { EchoSpeechToText, EchoSpeechTranslation } = await import("./echo");
    const segments: RecognitionSegment[] = [];
    const stream = await new EchoSpeechToText().start({
      sampleRate: 16_000,
      languages: { mode: "auto" },
      onSegment: (s) => segments.push(s),
      onError: () => undefined,
    });
    for (const f of syntheticFrames()) stream.write(decodeFrame(f.data).pcm);
    await stream.end();
    expect(segments.some((s) => s.kind === "final")).toBe(true);
    expect(segments.every((s) => s.translations === undefined)).toBe(true);

    const errors: unknown[] = [];
    const finals: RecognitionSegment[] = [];
    const failing = await new EchoSpeechTranslation({ failAfterFinals: 1 }).start({
      sampleRate: 16_000,
      languages: { mode: "auto" },
      targets: ["en"],
      onSegment: (s) => s.kind === "final" && finals.push(s),
      onError: (e) => errors.push(e),
    });
    for (const f of syntheticFrames({ bursts: 3 })) failing.write(decodeFrame(f.data).pcm);
    expect(finals).toHaveLength(1);
    expect(errors).toEqual([{ retriable: true, message: "Simulated provider failure" }]);
  });
});
