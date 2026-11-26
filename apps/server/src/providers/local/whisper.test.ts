import { decodeFrame, decodeWav } from "@lt/shared/audio";
import type { ProviderError, RecognitionSegment } from "@lt/shared/interfaces";
import { describe, expect, it } from "vitest";
import { syntheticFrames } from "../../testing/fixtures";
import {
  bcp47ToWhisperCode,
  chineseScriptTag,
  cleanTranscript,
  parseWhisperJson,
  WHISPER_TAGS,
  whisperCodeToBcp47,
  WhisperSpeechToText,
} from "./whisper";

describe("whisper helpers", () => {
  it("maps Whisper codes to canonical BCP-47 and back", () => {
    expect(WHISPER_TAGS.length).toBeGreaterThanOrEqual(99);
    expect(WHISPER_TAGS).toEqual(expect.arrayContaining(["ar", "zh", "ja", "hi", "es", "de", "as", "bn", "ur", "jv"]));
    expect(whisperCodeToBcp47("jw")).toBe("jv");
    expect(bcp47ToWhisperCode("zh-TW")).toBe("zh");
    expect(bcp47ToWhisperCode("ar-AE")).toBe("ar");
    expect(bcp47ToWhisperCode("jv")).toBe("jw");
    expect(bcp47ToWhisperCode("tlh")).toBeNull();
  });

  it("parses whisper-server JSON that contains raw control characters", () => {
    expect(parseWhisperJson('{"language":"german","text":"Hallo\nWelt\t!"}')).toEqual({ language: "german", text: "Hallo Welt !" });
  });

  it("drops silence hallucinations and non-speech", () => {
    expect(cleanTranscript(" Thank you. ")).toBe("");
    expect(cleanTranscript("Thanks for watching!")).toBe("");
    expect(cleanTranscript("ご視聴ありがとうございました")).toBe("");
    expect(cleanTranscript("[Music]")).toBe("");
    expect(cleanTranscript("...")).toBe("");
    expect(cleanTranscript("Thank you all for coming today.")).toBe("Thank you all for coming today.");
    expect(cleanTranscript("  Willkommen   zur Konferenz ")).toBe("Willkommen zur Konferenz");
  });

  it("tells Simplified from Traditional Chinese", () => {
    expect(chineseScriptTag("欢迎来到技术大会，今天我们将讨论人工智能")).toBe("zh-Hans");
    expect(chineseScriptTag("歡迎來到技術大會,今天我們將討論人工智能和雲計算")).toBe("zh-Hant");
  });
});

/** A stand-in for whisper-server that records requests and replies from a script. */
function fakeServer(reply: (form: FormData, n: number) => { status?: number; body: string } | Promise<never>) {
  const calls: FormData[] = [];
  const fetchImpl = (async (_url: string, init: RequestInit) => {
    const form = init.body as FormData;
    calls.push(form);
    const r = await reply(form, calls.length);
    return new Response(r.body, { status: r.status ?? 200 });
  }) as unknown as typeof fetch;
  return { calls, fetchImpl };
}

async function run(
  fetchImpl: typeof fetch,
  frames = syntheticFrames({ bursts: 2, toneMs: 2500, silenceMs: 1000 }),
  languages: { mode: "auto" } | { mode: "fixed"; language: string } = { mode: "auto" },
  phraseHints?: string[],
) {
  const segments: RecognitionSegment[] = [];
  const errors: ProviderError[] = [];
  const stream = await new WhisperSpeechToText({ url: "http://whisper", fetch: fetchImpl, partialIntervalMs: 500 }).start({
    sampleRate: 16_000,
    languages,
    ...(phraseHints ? { phraseHints } : {}),
    onSegment: (s) => segments.push(s),
    onError: (e) => errors.push(e),
  });
  for (const f of frames) {
    stream.write(decodeFrame(f.data).pcm);
    await new Promise((r) => setImmediate(r)); // let in-flight requests settle like real time would
  }
  await stream.end();
  return { segments, errors };
}

describe("WhisperSpeechToText", () => {
  it("emits partials and one final per utterance, with the detected language", async () => {
    const server = fakeServer(() => ({ body: '{"language":"arabic","text":"مرحبا بكم"}' }));
    const { segments, errors } = await run(server.fetchImpl);
    expect(errors).toEqual([]);
    const finals = segments.filter((s) => s.kind === "final");
    expect(finals.map((f) => f.segmentId)).toEqual(["w0", "w1"]);
    expect(finals.every((f) => f.lang === "ar" && f.text === "مرحبا بكم")).toBe(true);
    expect(segments.some((s) => s.kind === "partial")).toBe(true);
    // Utterance 2 starts about 3.5 s in (2.5 s tone + 1 s gap), minus the 300 ms pre-roll.
    expect(finals[1]!.offsetMs).toBeGreaterThan(3000);
    expect(finals[1]!.offsetMs).toBeLessThan(3600);
  });

  it("times partials by the audio they cover, not by when the answer came back", async () => {
    let release: (() => void) | null = null;
    const server = fakeServer(
      (_f, n) =>
        new Promise((resolve) => {
          const done = () => resolve({ body: '{"language":"german","text":"Hallo"}' } as never);
          // Hold the first (partial) request while more audio streams in.
          if (n === 1) release = done;
          else done();
        }) as never,
    );
    const segments: RecognitionSegment[] = [];
    const stream = await new WhisperSpeechToText({ url: "http://w", fetch: server.fetchImpl, partialIntervalMs: 500 }).start({
      sampleRate: 16_000,
      languages: { mode: "auto" },
      onSegment: (s) => segments.push(s),
      onError: () => undefined,
    });
    const frames = syntheticFrames({ bursts: 1, toneMs: 3000, silenceMs: 0 });
    for (const f of frames.slice(0, 10)) stream.write(decodeFrame(f.data).pcm);
    for (const f of frames.slice(10, 20)) stream.write(decodeFrame(f.data).pcm);
    (release as unknown as () => void)();
    await new Promise((r) => setTimeout(r, 10));
    const partial = segments.find((s) => s.kind === "partial");
    expect(partial).toBeDefined();
    // Sent after about 0.5 s of speech plus pre-roll; answered once 2 s had streamed in.
    expect(partial!.offsetMs + partial!.durationMs).toBeLessThan(1000);
    stream.abort();
  });

  it("sends a complete WAV and uses fast settings for partials, fallback for finals", async () => {
    const server = fakeServer(() => ({ body: '{"language":"german","text":"Hallo"}' }));
    await run(server.fetchImpl);
    const finalsInc = server.calls.filter((f) => f.get("temperature_inc") === "0.2");
    expect(finalsInc).toHaveLength(2);
    const wav = decodeWav(new Uint8Array(await (server.calls[0]!.get("file") as Blob).arrayBuffer()));
    expect(wav.sampleRate).toBe(16_000);
    expect(server.calls[0]!.get("language")).toBe("auto");
  });

  it("passes a fixed language and phrase hints", async () => {
    const server = fakeServer(() => ({ body: '{"language":"hindi","text":"नमस्ते"}' }));
    await run(server.fetchImpl, undefined, { mode: "fixed", language: "hi-IN" }, ["Kubernetes", "LLM"]);
    expect(server.calls[0]!.get("language")).toBe("hi");
    expect(server.calls[0]!.get("prompt")).toBe("Kubernetes, LLM");
  });

  it("sends an empty final to retract a hallucinated utterance", async () => {
    const server = fakeServer(() => ({ body: '{"language":"english","text":" Thank you."}' }));
    const { segments } = await run(server.fetchImpl, syntheticFrames({ bursts: 1 }));
    const finals = segments.filter((s) => s.kind === "final");
    expect(finals).toHaveLength(1);
    expect(finals[0]!.text).toBe("");
    expect(segments.some((s) => s.kind === "partial")).toBe(false);
  });

  it("labels Traditional Chinese output", async () => {
    const server = fakeServer(() => ({ body: '{"language":"chinese","text":"歡迎來到技術大會"}' }));
    const { segments } = await run(server.fetchImpl, syntheticFrames({ bursts: 1 }));
    expect(segments.find((s) => s.kind === "final")?.lang).toBe("zh-Hant");
  });

  it("reports one retriable error when the server is unreachable, then goes quiet", async () => {
    const fetchImpl = (async () => {
      throw new TypeError("fetch failed");
    }) as unknown as typeof fetch;
    const { segments, errors } = await run(fetchImpl);
    expect(errors).toHaveLength(1);
    expect(errors[0]).toMatchObject({ retriable: true });
    expect(segments.filter((s) => s.text !== "")).toEqual([]);
  });

  it("ignores audio quieter than the speech threshold", async () => {
    const server = fakeServer(() => ({ body: '{"language":"english","text":"x"}' }));
    const quiet = syntheticFrames({ bursts: 2 }).map((f) => {
      const { seq, pcm } = decodeFrame(f.data);
      const scaled = pcm.map((v) => Math.round(v / 1000)); // about -60 dBFS
      const buf = new ArrayBuffer(4 + scaled.length * 2);
      new DataView(buf).setUint32(0, seq, true);
      new Int16Array(buf, 4).set(scaled);
      return { ...f, data: buf };
    });
    await run(server.fetchImpl, quiet);
    expect(server.calls).toHaveLength(0);
  });
});
