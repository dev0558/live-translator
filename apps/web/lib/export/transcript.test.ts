import type { SegmentMessage } from "@lt/shared/protocol";
import { describe, expect, it } from "vitest";
import { type CaptionState, captionsReducer, EMPTY_CAPTIONS } from "../captions";
import { escapeMarkdown, exportFilename, finalCaptions, offsetStamp, toMarkdown, toText, type TranscriptMeta } from "./transcript";

const start = new Date(2026, 10, 20, 19, 40, 0).getTime();

const msg = (over: Partial<SegmentMessage> & Pick<SegmentMessage, "type" | "segmentId" | "text">): SegmentMessage => ({
  lang: "ar-AE",
  translation: null,
  audioEndSeq: 0,
  offsetMs: 0,
  durationMs: 0,
  ...over,
});

function state(): CaptionState {
  const steps: [SegmentMessage, number][] = [
    [msg({ type: "final", segmentId: "a", text: "مرحبا بكم", translation: { lang: "en-US", text: "Welcome" } }), start + 3000],
    [msg({ type: "final", segmentId: "b", text: "Hello there", lang: "en-US", translation: { lang: "en-US", text: "Hello there" } }), start + 65_000],
    [msg({ type: "partial", segmentId: "c", text: "unfinished" }), start + 70_000],
  ];
  return steps.reduce((s, [m, at]) => captionsReducer(s, { type: "segment", msg: m, at }), EMPTY_CAPTIONS);
}

const names: Record<string, string> = { "ar-AE": "Arabic", "en-US": "English" };
const meta: TranscriptMeta = {
  startedAt: start,
  source: "auto",
  target: "en-US",
  languageName: (t) => names[t] ?? t,
  autoLabel: "Auto-detect",
  labels: { title: "Transcript", date: "Date", speaker: "Speaker", captions: "Captions in", count: "Captions", translation: "Translation" },
};

describe("transcript export", () => {
  it("includes finals only, in order", () => {
    expect(finalCaptions(state()).map((c) => c.id)).toEqual(["a", "b"]);
  });

  it("formats offsets from the session start", () => {
    expect(offsetStamp(start + 3_723_000, start)).toBe("01:02:03");
    expect(offsetStamp(start - 5, start)).toBe("00:00:00");
  });

  it("writes plain text with original and translation, skipping same-language translations", () => {
    expect(toText(state(), meta)).toBe(
      [
        "Transcript",
        "Date: 2026-11-20 19:40",
        "Speaker: Auto-detect",
        "Captions in: English (en-US)",
        "Captions: 2",
        "",
        "[00:00:03] Arabic (ar-AE)",
        "مرحبا بكم",
        "English: Welcome",
        "",
        "[00:01:05] English (en-US)",
        "Hello there",
        "",
      ].join("\n"),
    );
  });

  it("writes Markdown with a metadata table and one section per caption", () => {
    const md = toMarkdown(state(), meta);
    expect(md).toContain("# Transcript");
    expect(md).toContain("| Captions in | English \\(en\\-US\\) |");
    expect(md).toContain("### 00:00:03 - Arabic \\(ar\\-AE\\)");
    expect(md).toContain("**English:** Welcome");
    expect(md).not.toContain("unfinished");
  });

  it("neutralizes HTML and Markdown syntax in recognized speech", () => {
    const hostile = '<img src=x onerror=alert(1)> [click](javascript:alert(1)) # Heading\n- item\n1. first';
    const out = escapeMarkdown(hostile);
    expect(out).not.toMatch(/<img/);
    expect(out).toContain("&lt;img");
    expect(out).toContain("\\[click\\]\\(javascript:alert\\(1\\)\\)");
    expect(out).toContain("\\# Heading");
    expect(out).toContain("\\- item");
    expect(out).toContain("1\\. first");
  });

  it("names files by session start time", () => {
    expect(exportFilename(start, "md")).toBe("transcript-2026-11-20-19-40.md");
  });
});
