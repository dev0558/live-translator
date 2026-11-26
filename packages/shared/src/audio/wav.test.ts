import { describe, expect, it } from "vitest";
import { encodeWav, PcmRingBuffer } from "./wav";

describe("encodeWav", () => {
  it("writes a valid 16 kHz mono 16-bit header and data", () => {
    const wav = encodeWav(Int16Array.from([1, -2, 3]), 16_000);
    const v = new DataView(wav);
    const tag = (o: number) => String.fromCharCode(...new Uint8Array(wav, o, 4));
    expect(tag(0)).toBe("RIFF");
    expect(tag(8)).toBe("WAVE");
    expect(tag(36)).toBe("data");
    expect(v.getUint16(22, true)).toBe(1);
    expect(v.getUint32(24, true)).toBe(16_000);
    expect(v.getUint16(34, true)).toBe(16);
    expect(v.getUint32(40, true)).toBe(6);
    expect(v.getInt16(46, true)).toBe(-2);
    expect(wav.byteLength).toBe(50);
  });
});

describe("PcmRingBuffer", () => {
  it("keeps the most recent samples in order after wrapping", () => {
    const r = new PcmRingBuffer(5);
    r.push(Int16Array.from([1, 2, 3]));
    r.push(Int16Array.from([4, 5, 6, 7]));
    expect(Array.from(r.snapshot())).toEqual([3, 4, 5, 6, 7]);
    expect(r.length).toBe(5);
  });

  it("handles a block larger than its capacity", () => {
    const r = new PcmRingBuffer(3);
    r.push(Int16Array.from([1, 2, 3, 4, 5]));
    expect(Array.from(r.snapshot())).toEqual([3, 4, 5]);
  });

  it("returns partial contents before it is full and clears", () => {
    const r = new PcmRingBuffer(10);
    r.push(Int16Array.from([9, 8]));
    expect(Array.from(r.snapshot())).toEqual([9, 8]);
    r.clear();
    expect(r.snapshot().length).toBe(0);
  });
});

describe("decodeWav", () => {
  it("round-trips a file written by encodeWav", async () => {
    const { decodeWav } = await import("./wav");
    const pcm = Int16Array.from([0, 16384, -16384, 32767]);
    const decoded = decodeWav(encodeWav(pcm, 22_050));
    expect(decoded.sampleRate).toBe(22_050);
    expect(decoded.channels).toBe(1);
    expect(Array.from(decoded.samples).map((s) => Math.round(s * 32768))).toEqual([0, 16384, -16384, 32767]);
  });

  it("rejects non-WAV input", async () => {
    const { decodeWav } = await import("./wav");
    expect(() => decodeWav(new Uint8Array(64))).toThrow(/RIFF/);
  });
});
