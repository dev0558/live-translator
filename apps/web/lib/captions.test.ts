import type { SegmentMessage } from "@lt/shared/protocol";
import { describe, expect, it } from "vitest";
import { captionsReducer, EMPTY_CAPTIONS, type CaptionState } from "./captions";

const seg = (over: Partial<SegmentMessage> & Pick<SegmentMessage, "type" | "segmentId" | "text">): SegmentMessage => ({
  lang: "ar-AE",
  translation: null,
  audioEndSeq: 1,
  offsetMs: 0,
  durationMs: 100,
  ...over,
});

const apply = (msgs: SegmentMessage[]) =>
  msgs.reduce<CaptionState>((s, msg, i) => captionsReducer(s, { type: "segment", msg, at: 1000 + i }), EMPTY_CAPTIONS);

describe("captionsReducer", () => {
  it("updates a partial in place and locks it on final", () => {
    const s = apply([
      seg({ type: "partial", segmentId: "a", text: "مرحبا", translation: { lang: "en", text: "Welcome" } }),
      seg({ type: "partial", segmentId: "a", text: "مرحبا بكم", translation: { lang: "en", text: "Welcome everyone" } }),
      seg({ type: "final", segmentId: "a", text: "مرحبا بكم جميعا", translation: { lang: "en", text: "Welcome all" } }),
    ]);
    expect(s.order).toEqual(["a"]);
    expect(s.byId.a).toMatchObject({ text: "مرحبا بكم جميعا", final: true, firstSeenAt: 1000 });
  });

  it("ignores a partial that arrives after the final", () => {
    const s = apply([
      seg({ type: "final", segmentId: "a", text: "done" }),
      seg({ type: "partial", segmentId: "a", text: "do" }),
    ]);
    expect(s.byId.a?.text).toBe("done");
  });

  it("fills in the translation from a second final on the split route", () => {
    const s = apply([
      seg({ type: "final", segmentId: "a", text: "hola" }),
      seg({ type: "final", segmentId: "a", text: "hola", translation: { lang: "en", text: "hello" } }),
    ]);
    expect(s.byId.a?.translation).toEqual({ lang: "en", text: "hello" });
  });

  it("keeps segments in arrival order", () => {
    const s = apply([
      seg({ type: "partial", segmentId: "a", text: "1" }),
      seg({ type: "partial", segmentId: "b", text: "2" }),
      seg({ type: "final", segmentId: "a", text: "1!" }),
    ]);
    expect(s.order).toEqual(["a", "b"]);
  });

  it("removes a caption when its final turns out empty", () => {
    const s = apply([
      seg({ type: "partial", segmentId: "a", text: "thank" }),
      seg({ type: "partial", segmentId: "b", text: "hello" }),
      seg({ type: "final", segmentId: "a", text: "  " }),
    ]);
    expect(s.order).toEqual(["b"]);
    expect(s.byId.a).toBeUndefined();
    expect(apply([seg({ type: "final", segmentId: "x", text: "" })]).order).toEqual([]);
  });

  it("resets", () => {
    expect(captionsReducer(apply([seg({ type: "final", segmentId: "a", text: "x" })]), { type: "reset" })).toBe(
      EMPTY_CAPTIONS,
    );
  });
});
