/**
 * Streaming band-limited resampler (windowed-sinc, Blackman window, precomputed phase table).
 *
 * Browsers capture at 44.1 or 48 kHz. Dropping samples to reach 16 kHz would fold everything
 * above 8 kHz back into the speech band, so the input is low-pass filtered below the output
 * Nyquist frequency as part of interpolation. The ratio does not need to be an integer.
 *
 * The resampler is stateful: feed it arbitrary block sizes (an AudioWorklet delivers 128 frames)
 * and the concatenated output equals what a single call over the whole signal would produce.
 */
export interface ResamplerOptions {
  /** Filter half-length in input samples. Defaults to a value scaled with the decimation ratio. */
  halfTaps?: number;
  /** Number of fractional phases in the kernel table. */
  phases?: number;
  /** Cutoff as a fraction of the output Nyquist frequency. */
  cutoffScale?: number;
}

export class StreamingResampler {
  readonly inRate: number;
  readonly outRate: number;

  private readonly step: number;
  private readonly halfTaps: number;
  private readonly taps: number;
  private readonly phases: number;
  private readonly table: Float32Array;
  private readonly passthrough: boolean;

  private buf: Float32Array;
  private len: number;
  private pos: number;

  constructor(inRate: number, outRate: number, opts: ResamplerOptions = {}) {
    if (!Number.isFinite(inRate) || inRate <= 0 || !Number.isFinite(outRate) || outRate <= 0) {
      throw new RangeError(`Invalid sample rates: ${inRate} -> ${outRate}`);
    }
    this.inRate = inRate;
    this.outRate = outRate;
    this.step = inRate / outRate;
    this.passthrough = inRate === outRate;

    // Cutoff normalized to the input Nyquist frequency.
    const cutoff = Math.min(1, outRate / inRate) * (opts.cutoffScale ?? 0.9);
    this.halfTaps = Math.max(4, opts.halfTaps ?? Math.ceil(8 / cutoff));
    this.taps = this.halfTaps * 2;
    this.phases = opts.phases ?? 512;
    this.table = buildKernelTable(this.halfTaps, this.phases, cutoff);

    // Prime with zeros so the first output sample aligns with input sample 0.
    this.buf = new Float32Array(4096);
    this.len = this.halfTaps - 1;
    this.pos = this.halfTaps - 1;
  }

  /** Resample one block. Returns only the output samples that are fully determined so far. */
  process(input: Float32Array): Float32Array {
    if (this.passthrough) return input.slice();

    this.append(input);

    const { halfTaps, taps, phases, table, step } = this;
    const buf = this.buf;
    const maxOut = Math.max(0, Math.ceil((this.len - halfTaps - this.pos) / step) + 1);
    const out = new Float32Array(maxOut);
    let n = 0;
    let pos = this.pos;

    while (Math.floor(pos) + halfTaps < this.len) {
      const base = Math.floor(pos);
      const row = Math.round((pos - base) * phases) * taps;
      const start = base - halfTaps + 1;
      let acc = 0;
      for (let j = 0; j < taps; j++) {
        acc += (table[row + j] as number) * (buf[start + j] as number);
      }
      out[n++] = acc;
      pos += step;
    }

    // Drop input samples no future output can reach.
    const drop = Math.floor(pos) - halfTaps + 1;
    if (drop > 0) {
      buf.copyWithin(0, drop, this.len);
      this.len -= drop;
      pos -= drop;
    }
    this.pos = pos;

    return n === out.length ? out : out.subarray(0, n);
  }

  reset(): void {
    this.buf.fill(0);
    this.len = this.halfTaps - 1;
    this.pos = this.halfTaps - 1;
  }

  private append(input: Float32Array): void {
    const needed = this.len + input.length;
    if (needed > this.buf.length) {
      const next = new Float32Array(Math.max(needed, this.buf.length * 2));
      next.set(this.buf.subarray(0, this.len));
      this.buf = next;
    }
    this.buf.set(input, this.len);
    this.len = needed;
  }
}

function buildKernelTable(halfTaps: number, phases: number, cutoff: number): Float32Array {
  const taps = halfTaps * 2;
  const table = new Float32Array((phases + 1) * taps);
  for (let p = 0; p <= phases; p++) {
    const frac = p / phases;
    let sum = 0;
    for (let j = 0; j < taps; j++) {
      const x = j - halfTaps + 1 - frac;
      const v = cutoff * sinc(cutoff * x) * blackman(x / halfTaps);
      table[p * taps + j] = v;
      sum += v;
    }
    // Normalize every phase to unity DC gain.
    for (let j = 0; j < taps; j++) {
      table[p * taps + j] = (table[p * taps + j] as number) / sum;
    }
  }
  return table;
}

function sinc(t: number): number {
  if (t === 0) return 1;
  const x = Math.PI * t;
  return Math.sin(x) / x;
}

function blackman(u: number): number {
  if (u <= -1 || u >= 1) return 0;
  return 0.42 + 0.5 * Math.cos(Math.PI * u) + 0.08 * Math.cos(2 * Math.PI * u);
}
