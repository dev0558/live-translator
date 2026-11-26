import { decodeFrame } from "@lt/shared/audio";
import { canonicalizeTag } from "@lt/shared/bcp47";
import type { LanguageSelection, RecognitionSegment, SpeechTranslation } from "@lt/shared/interfaces";
import { expect, it } from "vitest";
import { syntheticFrames } from "./fixtures";

export interface ContractOptions {
  /** Audio frames that the provider will recognize as at least one utterance. */
  frames?: () => ArrayBuffer[];
  languages?: LanguageSelection;
  target?: string;
  timeoutMs?: number;
}

/**
 * Behaviour every SpeechTranslation provider must have. Real providers run this against live
 * services when credentials are present; the echo provider runs it on every test run.
 */
export function speechTranslationContract(make: () => SpeechTranslation, opts: ContractOptions = {}): void {
  const frames = opts.frames ?? (() => syntheticFrames({ bursts: 2 }).map((f) => f.data));
  const target = opts.target ?? "en-US";
  const languages = opts.languages ?? { mode: "auto" };

  it("declares canonical BCP-47 capabilities", () => {
    const caps = make().capabilities();
    expect(caps.languages.length).toBeGreaterThan(0);
    expect(caps.targets.length).toBeGreaterThan(0);
    for (const tag of [...caps.languages, ...caps.targets]) expect(canonicalizeTag(tag)).toBe(tag);
    expect(caps.maxTargets).toBeGreaterThan(0);
  });

  it(
    "emits partials then a final per utterance, with monotonic timing and the requested target",
    async () => {
      const segments: RecognitionSegment[] = [];
      const errors: unknown[] = [];
      const stream = await make().start({
        sampleRate: 16_000,
        languages,
        targets: [target],
        onSegment: (s) => segments.push(s),
        onError: (e) => errors.push(e),
      });
      for (const f of frames()) stream.write(decodeFrame(f).pcm);
      await stream.end();

      expect(errors).toEqual([]);
      const finals = segments.filter((s) => s.kind === "final");
      expect(finals.length).toBeGreaterThan(0);

      for (const f of finals) {
        expect(f.text.length).toBeGreaterThan(0);
        expect(f.durationMs).toBeGreaterThan(0);
        expect(f.translations?.[target]?.length ?? 0).toBeGreaterThan(0);
        if (f.lang !== null) expect(canonicalizeTag(f.lang)).toBe(f.lang);
        // Every partial of this segment precedes its final.
        const idx = segments.indexOf(f);
        expect(segments.slice(idx + 1).some((s) => s.segmentId === f.segmentId)).toBe(false);
      }
      const offsets = finals.map((f) => f.offsetMs);
      expect([...offsets].sort((a, b) => a - b)).toEqual(offsets);
    },
    opts.timeoutMs ?? 5000,
  );

  it("emits nothing after abort", async () => {
    const segments: RecognitionSegment[] = [];
    const stream = await make().start({
      sampleRate: 16_000,
      languages,
      targets: [target],
      onSegment: (s) => segments.push(s),
      onError: () => undefined,
    });
    stream.abort();
    for (const f of frames()) stream.write(decodeFrame(f).pcm);
    expect(segments).toEqual([]);
  });
}
