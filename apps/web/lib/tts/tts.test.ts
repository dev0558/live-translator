import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CaptionSpeaker, type UtteranceLike } from "./speaker";
import { pickVoice, type VoiceLike } from "./voices";

const v = (name: string, lang: string, localService = true, isDefault = false): VoiceLike => ({
  name,
  lang,
  localService,
  default: isDefault,
});

describe("pickVoice", () => {
  const voices = [
    v("Google US English", "en-US", false, true),
    v("Samantha", "en-US"),
    v("Daniel", "en-GB", true, true),
    v("Majed", "ar-001"),
    v("Mei-Jia", "zh-TW"),
    v("Tingting", "zh_CN"),
    v("Lekha", "hi-IN"),
  ];

  it("prefers an exact on-device match", () => {
    expect(pickVoice(voices, "en-US")?.name).toBe("Samantha");
    expect(pickVoice(voices, "hi-IN")?.name).toBe("Lekha");
  });

  it("never picks network voices", () => {
    expect(pickVoice([v("Google Deutsch", "de-DE", false)], "de-DE")).toBeNull();
  });

  it("falls back to another region of the same language and script", () => {
    expect(pickVoice(voices, "en-AU")?.name).toBe("Daniel");
    expect(pickVoice(voices, "ar-AE")?.name).toBe("Majed");
    expect(pickVoice(voices, "zh-CN")?.name).toBe("Tingting");
  });

  it("does not read Traditional Chinese with a Simplified voice, or vice versa", () => {
    expect(pickVoice([v("Tingting", "zh-CN")], "zh-TW")).toBeNull();
  });

  it("returns null when there is no voice for the language", () => {
    expect(pickVoice(voices, "th-TH")).toBeNull();
    expect(pickVoice(voices, "not a tag")).toBeNull();
  });
});

describe("CaptionSpeaker", () => {
  let spoken: UtteranceLike[];
  let cancels: number;
  const voices = [v("Samantha", "en-US"), v("Anna", "de-DE")];
  const make = () =>
    new CaptionSpeaker(
      {
        getVoices: () => voices,
        speak: (u) => spoken.push(u),
        cancel: () => void cancels++,
      },
      (text) => ({ text, lang: "", voice: null, rate: 1, volume: 1, onend: null, onerror: null }),
      { maxQueue: 2 },
    );
  const finish = () => spoken.at(-1)?.onend?.();

  beforeEach(() => {
    spoken = [];
    cancels = 0;
    vi.useFakeTimers();
  });
  afterEach(() => vi.useRealTimers());

  it("is silent until enabled, and primes speech inside the enabling gesture", () => {
    const s = make();
    s.say("hello", "en-US");
    expect(spoken).toHaveLength(0);
    s.enable();
    expect(spoken[0]).toMatchObject({ text: " ", volume: 0 });
  });

  it("speaks one caption at a time, in order, with a matching voice", () => {
    const s = make();
    s.enable();
    spoken = [];
    s.say("one", "en-US");
    s.say("zwei", "de-DE");
    expect(spoken.map((u) => u.text)).toEqual(["one"]);
    expect(spoken[0]?.voice?.name).toBe("Samantha");
    finish();
    expect(spoken.map((u) => u.text)).toEqual(["one", "zwei"]);
    expect(spoken[1]?.voice?.name).toBe("Anna");
  });

  it("drops the oldest waiting captions when it falls behind", () => {
    const s = make();
    s.enable();
    spoken = [];
    for (const t of ["a", "b", "c", "d", "e"]) s.say(t, "en-US");
    expect(s.dropped).toBe(2);
    finish();
    finish();
    finish();
    expect(spoken.map((u) => u.text)).toEqual(["a", "d", "e"]);
  });

  it("skips captions in languages without a voice", () => {
    const s = make();
    s.enable();
    spoken = [];
    s.say("สวัสดี", "th-TH");
    s.say("hi", "en-US");
    expect(spoken.map((u) => u.text)).toEqual(["hi"]);
  });

  it("recovers if the engine never reports the end of an utterance", () => {
    const s = make();
    s.enable();
    spoken = [];
    s.say("lost", "en-US");
    s.say("next", "en-US");
    vi.advanceTimersByTime(10_000);
    expect(spoken.map((u) => u.text)).toEqual(["lost", "next"]);
  });

  it("contains engine errors instead of throwing into caption handling", () => {
    const s = new CaptionSpeaker(
      {
        getVoices: () => voices,
        speak: () => {
          throw new TypeError("engine failure");
        },
        cancel: () => undefined,
      },
      (text) => ({ text, lang: "", voice: null, rate: 1, volume: 1, onend: null, onerror: null }),
    );
    expect(() => s.enable()).not.toThrow();
    expect(() => s.say("one", "en-US")).not.toThrow();
    expect(() => s.say("two", "en-US")).not.toThrow();
    expect(s.failures).toBe(3);
  });

  it("stops and clears the queue when disabled", () => {
    const s = make();
    s.enable();
    s.say("one", "en-US");
    s.say("two", "en-US");
    s.disable();
    expect(cancels).toBe(1);
    expect(s.backlog).toBe(0);
    s.say("three", "en-US");
    expect(spoken.map((u) => u.text)).not.toContain("three");
  });
});
