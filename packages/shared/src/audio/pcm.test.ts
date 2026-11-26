import { describe, expect, it } from "vitest";
import { floatToInt16, int16ToFloat, rms, toDbfs } from "./pcm";

describe("pcm helpers", () => {
  it("converts float to Int16 with clamping and NaN handling", () => {
    const out = floatToInt16(Float32Array.from([0, 1, -1, 2, -2, Number.NaN, 0.5]));
    expect(Array.from(out)).toEqual([0, 32767, -32768, 32767, -32768, 0, 16384]);
  });

  it("round-trips within one quantization step", () => {
    const input = Float32Array.from([0.25, -0.75, 0.999, -0.001]);
    const back = int16ToFloat(floatToInt16(input));
    for (let i = 0; i < input.length; i++) {
      expect(Math.abs((back[i] as number) - (input[i] as number))).toBeLessThan(1 / 32767);
    }
  });

  it("computes RMS and dBFS", () => {
    expect(rms([])).toBe(0);
    expect(rms([1, -1, 1, -1])).toBe(1);
    expect(toDbfs(1)).toBe(0);
    expect(toDbfs(0.1)).toBeCloseTo(-20, 6);
    expect(toDbfs(0)).toBe(-100);
  });
});
