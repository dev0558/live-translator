import type {
  ProviderError,
  RecognitionOptions,
  RecognitionStream,
  SpeechToText,
  SpeechTranslation,
  SpeechTranslationOptions,
  Translator,
} from "@lt/shared/interfaces";
import type { ServerMessageInput } from "@lt/shared/protocol";
import { describe, expect, it } from "vitest";
import type { Route } from "../routing/router";
import { TranslationSession } from "./session";

/** A provider whose stream the test drives by hand. */
function controllable(id: string) {
  const streams: { opts: RecognitionOptions; aborted: boolean }[] = [];
  const start = async (opts: RecognitionOptions): Promise<RecognitionStream> => {
    const entry = { opts, aborted: false };
    streams.push(entry);
    return { write() {}, async end() {}, abort: () => void (entry.aborted = true) };
  };
  const caps = { languages: ["ar-AE"], openDetection: true, maxCandidates: 10, phraseHints: false };
  const speechTranslation: SpeechTranslation = {
    id,
    capabilities: () => ({ ...caps, targets: ["en"], maxTargets: 1 }),
    start: (o: SpeechTranslationOptions) => start(o),
  };
  const recognizer: SpeechToText = { id, capabilities: () => caps, start };
  return { speechTranslation, recognizer, streams };
}

const translatorOf = (id: string, impl: (text: string) => Promise<string>): Translator => ({
  id,
  capabilities: () => ({ sources: ["ar"], targets: ["en"], glossary: false }),
  translate: (r) => impl(r.text),
});

function harness(routes: Route[]) {
  const sent: ServerMessageInput[] = [];
  const fatal: ProviderError[] = [];
  const session = new TranslationSession({
    routes,
    send: (m) => sent.push(m),
    onFatal: (e) => fatal.push(e),
    translateTimeoutMs: 200,
  });
  return { session, sent, fatal };
}

const seg = (id: string, kind: "partial" | "final" = "final") => ({
  kind,
  segmentId: id,
  text: "مرحبا",
  lang: "ar-AE",
  offsetMs: 0,
  durationMs: 500,
  translations: { en: "hello" },
});

const tick = () => new Promise((r) => setTimeout(r, 20));

describe("TranslationSession fallback", () => {
  it("switches to the next route on a retriable error and tells the client", async () => {
    const a = controllable("primary");
    const b = controllable("backup");
    const { session, sent, fatal } = harness([
      { kind: "combined", provider: a.speechTranslation, languages: { mode: "auto" }, target: "en" },
      {
        kind: "split",
        stt: b.recognizer,
        translators: [{ translator: translatorOf("tr", async () => "hello (split)"), target: "en" }],
        languages: { mode: "auto" },
        target: "en",
      },
    ]);
    await session.start();
    a.streams[0]!.opts.onSegment(seg("1"));
    a.streams[0]!.opts.onError({ retriable: true, message: "boom" });
    await tick();

    expect(fatal).toEqual([]);
    expect(a.streams[0]!.aborted).toBe(true);
    expect(b.streams).toHaveLength(1);
    expect(sent).toContainEqual({ type: "route", route: { kind: "split", providers: ["backup", "tr"] }, reason: "fallback" });
    expect(session.routeDescription.providers).toEqual(["backup", "tr"]);

    // Late events from the dead primary stream are ignored.
    const before = sent.length;
    a.streams[0]!.opts.onSegment(seg("late"));
    expect(sent.length).toBe(before);

    b.streams[0]!.opts.onSegment({ ...seg("1"), translations: undefined } as never);
    await tick();
    const finals = sent.filter((m) => m.type === "final");
    // Segment ids differ across streams even though the provider reused "1".
    expect(new Set(finals.map((f) => (f as { segmentId: string }).segmentId)).size).toBe(2);
    expect(finals.at(-1)).toMatchObject({ translation: { lang: "en", text: "hello (split)" } });
  });

  it("is fatal for non-retriable errors and when no route is left", async () => {
    const a = controllable("only");
    const one = harness([{ kind: "combined", provider: a.speechTranslation, languages: { mode: "auto" }, target: "en" }]);
    await one.session.start();
    a.streams[0]!.opts.onError({ retriable: true, message: "no backup" });
    await tick();
    expect(one.fatal).toHaveLength(1);

    const c = controllable("primary");
    const d = controllable("backup");
    const two = harness([
      { kind: "combined", provider: c.speechTranslation, languages: { mode: "auto" }, target: "en" },
      { kind: "combined", provider: d.speechTranslation, languages: { mode: "auto" }, target: "en" },
    ]);
    await two.session.start();
    c.streams[0]!.opts.onError({ retriable: false, message: "bad key" });
    await tick();
    expect(two.fatal).toHaveLength(1);
    expect(d.streams).toHaveLength(0);
  });

  it("does not translate speech that is already in the caption language", async () => {
    const r = controllable("stt");
    let calls = 0;
    const counting = translatorOf("tr", async (t) => {
      calls++;
      return t;
    });
    const { session, sent } = harness([
      {
        kind: "split",
        stt: r.recognizer,
        translators: [{ translator: counting, target: "en" }],
        languages: { mode: "auto" },
        target: "en",
      },
    ]);
    await session.start();
    r.streams[0]!.opts.onSegment({ ...seg("1"), lang: "en-GB", text: "hello", translations: undefined } as never);
    await tick();
    expect(calls).toBe(0);
    expect(sent.filter((m) => m.type === "final")).toHaveLength(1);
  });

  it("falls back to the next translator for a caption, and reports if all fail", async () => {
    const r = controllable("stt");
    const failing = translatorOf("down", async () => {
      throw new Error("503");
    });
    const slow = translatorOf("slow", () => new Promise(() => undefined)); // never resolves; times out
    const good = translatorOf("good", async () => "hello");
    const { session, sent } = harness([
      {
        kind: "split",
        stt: r.recognizer,
        translators: [
          { translator: failing, target: "en" },
          { translator: slow, target: "en" },
          { translator: good, target: "en" },
        ],
        languages: { mode: "auto" },
        target: "en",
      },
    ]);
    await session.start();
    r.streams[0]!.opts.onSegment({ ...seg("1"), translations: undefined } as never);
    await new Promise((res) => setTimeout(res, 400));
    expect(sent.filter((m) => m.type === "final").at(-1)).toMatchObject({ translation: { text: "hello" } });

    const { session: s2, sent: sent2 } = harness([
      {
        kind: "split",
        stt: r.recognizer,
        translators: [{ translator: failing, target: "en" }],
        languages: { mode: "auto" },
        target: "en",
      },
    ]);
    await s2.start();
    r.streams[1]!.opts.onSegment({ ...seg("2"), translations: undefined } as never);
    await tick();
    expect(sent2).toContainEqual(expect.objectContaining({ type: "error", code: "provider-error", fatal: false }));
  });
});
