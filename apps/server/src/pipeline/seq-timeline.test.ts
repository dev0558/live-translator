import { describe, expect, it } from "vitest";
import { SeqTimeline } from "./seq-timeline";

describe("SeqTimeline", () => {
  it("maps stream milliseconds to the frame that carried them", () => {
    const t = new SeqTimeline();
    for (let seq = 10; seq < 20; seq++) t.record(seq, 1600); // 100 ms frames
    expect(t.seqAt(0)).toBe(10);
    expect(t.seqAt(99)).toBe(10);
    expect(t.seqAt(100)).toBe(11);
    expect(t.seqAt(950)).toBe(19);
    expect(t.seqAt(5000)).toBe(19);
    expect(t.seqAt(-5)).toBe(10);
  });

  it("assigns an exclusive end position on a frame boundary to the earlier frame", () => {
    const t = new SeqTimeline();
    for (let seq = 0; seq < 5; seq++) t.record(seq, 1600);
    expect(t.seqAtEnd(100)).toBe(0);
    expect(t.seqAtEnd(100.1)).toBe(1);
    expect(t.seqAtEnd(500)).toBe(4);
    expect(t.seqAtEnd(0)).toBe(0);
  });

  it("handles uneven frame sizes and resets", () => {
    const t = new SeqTimeline();
    t.record(1, 800);
    t.record(2, 1600);
    expect(t.seqAt(60)).toBe(2);
    t.reset();
    expect(t.seqAt(0)).toBeNull();
    t.record(7, 1600);
    expect(t.seqAt(0)).toBe(7);
  });

  it("stays bounded and keeps the most recent frames", () => {
    const t = new SeqTimeline(100);
    for (let seq = 0; seq < 1000; seq++) t.record(seq, 1600);
    expect(t.lastSeq).toBe(999);
    expect(t.seqAt(999 * 100)).toBe(999);
    expect(t.samplesWritten).toBe(1000 * 1600);
  });
});
