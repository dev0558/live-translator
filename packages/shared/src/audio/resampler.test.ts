import { describe, expect, it } from "vitest";
import { StreamingResampler } from "./resampler";
import { rms } from "./pcm";

function sine(freq: number, rate: number, seconds: number, amp = 0.5): Float32Array {
  const n = Math.round(rate * seconds);
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) out[i] = amp * Math.sin((2 * Math.PI * freq * i) / rate);
  return out;
}

/** Feed a signal in fixed-size blocks, like an AudioWorklet does (128 frames). */
function runBlocks(r: StreamingResampler, input: Float32Array, block = 128): Float32Array {
  const parts: Float32Array[] = [];
  for (let i = 0; i < input.length; i += block) parts.push(r.process(input.subarray(i, i + block)));
  return concat(parts);
}

function concat(parts: Float32Array[]): Float32Array {
  const total = parts.reduce((s, p) => s + p.length, 0);
  const out = new Float32Array(total);
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

/** Estimate frequency by counting upward zero crossings. */
function estimateFreq(signal: Float32Array, rate: number): number {
  let crossings = 0;
  for (let i = 1; i < signal.length; i++) {
    if ((signal[i - 1] as number) < 0 && (signal[i] as number) >= 0) crossings++;
  }
  return crossings / (signal.length / rate);
}

/** Trim filter warm-up and tail so measurements only cover steady state. */
const steady = (s: Float32Array, trim = 200) => s.subarray(trim, s.length - trim);

describe("StreamingResampler", () => {
  it.each([48_000, 44_100])("downsamples %i Hz to 16 kHz with the expected length", (rate) => {
    const r = new StreamingResampler(rate, 16_000);
    const out = runBlocks(r, sine(1000, rate, 1));
    // Output lags by the filter lookahead, so allow a small shortfall.
    expect(out.length).toBeGreaterThan(16_000 - 40);
    expect(out.length).toBeLessThanOrEqual(16_000);
  });

  it.each([
    [48_000, 1000],
    [44_100, 1000],
    [48_000, 3000],
    [44_100, 3000],
  ])("preserves a %i Hz-sampled %i Hz tone (frequency and level)", (rate, freq) => {
    const r = new StreamingResampler(rate, 16_000);
    const out = steady(runBlocks(r, sine(freq, rate, 1, 0.5)));
    expect(estimateFreq(out, 16_000)).toBeGreaterThan(freq * 0.99);
    expect(estimateFreq(out, 16_000)).toBeLessThan(freq * 1.01);
    expect(rms(out)).toBeGreaterThan((0.5 / Math.SQRT2) * 0.98);
    expect(rms(out)).toBeLessThan((0.5 / Math.SQRT2) * 1.02);
  });

  it.each([
    [48_000, 12_000],
    [44_100, 10_000],
    [48_000, 9_500],
  ])("suppresses aliasing of a %i Hz-sampled %i Hz tone above the output Nyquist", (rate, freq) => {
    const r = new StreamingResampler(rate, 16_000);
    const out = steady(runBlocks(r, sine(freq, rate, 1, 0.5)));
    // Naive decimation would keep this at about 0.35 RMS. Require at least 40 dB of rejection.
    expect(rms(out)).toBeLessThan(0.0035);
  });

  it("produces the same output regardless of block size", () => {
    const input = sine(440, 44_100, 0.5);
    const whole = new StreamingResampler(44_100, 16_000).process(input);

    const chunked = new StreamingResampler(44_100, 16_000);
    const parts: Float32Array[] = [];
    let i = 0;
    const sizes = [1, 7, 128, 300, 3, 1024, 50];
    let k = 0;
    while (i < input.length) {
      const size = sizes[k++ % sizes.length] as number;
      parts.push(chunked.process(input.subarray(i, i + size)));
      i += size;
    }
    const streamed = concat(parts);

    expect(streamed.length).toBe(whole.length);
    for (let j = 0; j < whole.length; j++) {
      expect(streamed[j]).toBeCloseTo(whole[j] as number, 4);
    }
  });

  it("passes audio through unchanged when rates match", () => {
    const input = sine(1000, 16_000, 0.1);
    const out = new StreamingResampler(16_000, 16_000).process(input);
    expect(Array.from(out)).toEqual(Array.from(input));
  });

  it("handles empty input blocks", () => {
    const r = new StreamingResampler(48_000, 16_000);
    expect(r.process(new Float32Array(0)).length).toBe(0);
  });

  it("rejects invalid sample rates", () => {
    expect(() => new StreamingResampler(0, 16_000)).toThrow(RangeError);
    expect(() => new StreamingResampler(48_000, Number.NaN)).toThrow(RangeError);
  });
});
