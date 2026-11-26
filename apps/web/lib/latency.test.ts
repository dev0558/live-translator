import { describe, expect, it } from "vitest";
import { LatencyStats, SendClock } from "./latency";

describe("LatencyStats", () => {
  it("computes nearest-rank percentiles over a rolling window", () => {
    const s = new LatencyStats(10);
    expect(s.percentile(50)).toBeNull();
    for (let i = 1; i <= 20; i++) s.add(i * 100);
    // Window holds 1100..2000.
    expect(s.count).toBe(10);
    expect(s.percentile(50)).toBe(1500);
    expect(s.percentile(95)).toBe(2000);
    expect(s.last).toBe(2000);
  });

  it("ignores invalid samples", () => {
    const s = new LatencyStats();
    s.add(Number.NaN);
    s.add(-1);
    s.add(Number.POSITIVE_INFINITY);
    expect(s.count).toBe(0);
  });
});

describe("SendClock", () => {
  it("times a caption against the frame it refers to and stays bounded", () => {
    const c = new SendClock(3);
    c.mark(1, 1000);
    c.mark(2, 1100);
    c.mark(3, 1200);
    c.mark(4, 1300);
    expect(c.elapsed(1, 2000)).toBeNull();
    expect(c.elapsed(3, 2000)).toBe(800);
    expect(c.elapsed(99, 2000)).toBeNull();
  });
});
