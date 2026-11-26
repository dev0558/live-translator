import { describe, expect, it } from "vitest";
import { decodeFrame, encodeFrame, FrameError } from "./frame";

describe("frame codec", () => {
  it("round-trips sequence number and signed samples in little-endian order", () => {
    const pcm = Int16Array.from([0, 1, -1, 32767, -32768, 1234]);
    const buf = encodeFrame(42, pcm);
    const bytes = new Uint8Array(buf);
    expect(Array.from(bytes.subarray(0, 4))).toEqual([42, 0, 0, 0]);
    // -1 as Int16 LE is 0xff 0xff
    expect(Array.from(bytes.subarray(8, 10))).toEqual([0xff, 0xff]);

    const decoded = decodeFrame(buf);
    expect(decoded.seq).toBe(42);
    expect(Array.from(decoded.pcm)).toEqual(Array.from(pcm));
  });

  it("decodes from a Uint8Array view with a non-zero offset", () => {
    const frame = new Uint8Array(encodeFrame(7, Int16Array.from([5, -5])));
    const padded = new Uint8Array(frame.length + 3);
    padded.set(frame, 3);
    const decoded = decodeFrame(padded.subarray(3));
    expect(decoded.seq).toBe(7);
    expect(Array.from(decoded.pcm)).toEqual([5, -5]);
  });

  it("rejects frames that are too short", () => {
    expect(() => decodeFrame(new Uint8Array(0))).toThrow(FrameError);
    expect(() => decodeFrame(new Uint8Array(5))).toThrow(FrameError);
  });

  it("rejects payloads that are not 16-bit aligned", () => {
    expect(() => decodeFrame(new Uint8Array(7))).toThrow(/aligned/);
  });

  it("rejects frames longer than the allowed sample count", () => {
    const big = encodeFrame(1, new Int16Array(1601));
    expect(() => decodeFrame(big)).toThrow(/too long/);
    expect(decodeFrame(big, 2000).pcm.length).toBe(1601);
  });
});
