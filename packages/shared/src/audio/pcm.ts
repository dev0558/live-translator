/** Convert float samples in [-1, 1] to signed 16-bit PCM, clamping out-of-range values. */
export function floatToInt16(input: Float32Array): Int16Array {
  const out = new Int16Array(input.length);
  for (let i = 0; i < input.length; i++) {
    let s = input[i] as number;
    if (Number.isNaN(s)) s = 0;
    else if (s > 1) s = 1;
    else if (s < -1) s = -1;
    out[i] = s < 0 ? Math.round(s * 0x8000) : Math.round(s * 0x7fff);
  }
  return out;
}

export function int16ToFloat(input: Int16Array): Float32Array {
  const out = new Float32Array(input.length);
  for (let i = 0; i < input.length; i++) {
    const s = input[i] as number;
    out[i] = s < 0 ? s / 0x8000 : s / 0x7fff;
  }
  return out;
}

/** Root mean square of float samples. Returns 0 for an empty input. */
export function rms(samples: ArrayLike<number>): number {
  if (samples.length === 0) return 0;
  let acc = 0;
  for (let i = 0; i < samples.length; i++) {
    const s = samples[i] as number;
    acc += s * s;
  }
  return Math.sqrt(acc / samples.length);
}

/** Linear amplitude to dBFS, floored so silence does not produce -Infinity. */
export function toDbfs(linear: number, floorDb = -100): number {
  if (linear <= 0) return floorDb;
  return Math.max(floorDb, 20 * Math.log10(linear));
}
