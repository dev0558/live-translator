import { describe, expect, it } from "vitest";
import { PcmChunker } from "./chunker";
import { FRAME_BYTES, SAMPLES_PER_CHUNK } from "./constants";
import { decodeFrame } from "./frame";

const ramp = (n: number, start = 0) => Int16Array.from({ length: n }, (_, i) => (start + i) % 32_000);

describe("PcmChunker", () => {
  it("uses 100 ms chunks of 1600 samples (3204 bytes on the wire)", () => {
    expect(SAMPLES_PER_CHUNK).toBe(1600);
    expect(FRAME_BYTES).toBe(3204);
  });

  it("buffers until a full chunk is available", () => {
    const c = new PcmChunker();
    expect(c.push(ramp(1000))).toHaveLength(0);
    expect(c.bufferedSamples).toBe(1000);

    const frames = c.push(ramp(1000, 1000));
    expect(frames).toHaveLength(1);
    expect(frames[0]?.samples).toBe(1600);
    expect(frames[0]?.data.byteLength).toBe(FRAME_BYTES);
    expect(c.bufferedSamples).toBe(400);
  });

  it("splits a large block into several frames and keeps the remainder", () => {
    const c = new PcmChunker();
    const frames = c.push(ramp(5000));
    expect(frames.map((f) => f.seq)).toEqual([0, 1, 2]);
    expect(c.bufferedSamples).toBe(200);
  });

  it("preserves sample order and values across block boundaries", () => {
    const c = new PcmChunker(10);
    const input = ramp(35);
    const frames = [...c.push(input.subarray(0, 3)), ...c.push(input.subarray(3, 22)), ...c.push(input.subarray(22))];
    const tail = c.flush();
    expect(tail).not.toBeNull();

    const decoded = [...frames, tail!].map((f) => decodeFrame(f.data, 10));
    expect(decoded.map((d) => d.seq)).toEqual([0, 1, 2, 3]);
    const joined = decoded.flatMap((d) => Array.from(d.pcm));
    expect(joined).toEqual(Array.from(input));
  });

  it("flushes a short final frame once, then returns null", () => {
    const c = new PcmChunker();
    c.push(ramp(400));
    const tail = c.flush();
    expect(tail?.samples).toBe(400);
    expect(tail?.data.byteLength).toBe(4 + 800);
    expect(c.flush()).toBeNull();
    expect(c.nextSeq).toBe(1);
  });

  it("wraps the uint32 sequence number", () => {
    const c = new PcmChunker(4, 0xffff_ffff);
    const frames = c.push(ramp(8));
    expect(frames.map((f) => f.seq)).toEqual([0xffff_ffff, 0]);
    expect(decodeFrame(frames[1]!.data, 4).seq).toBe(0);
  });

  it("rejects invalid chunk sizes", () => {
    expect(() => new PcmChunker(0)).toThrow(RangeError);
    expect(() => new PcmChunker(1.5)).toThrow(RangeError);
  });
});
