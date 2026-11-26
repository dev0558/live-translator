/** Rolling latency samples with percentile summaries for the debug overlay. */
export class LatencyStats {
  private samples: number[] = [];

  constructor(private readonly window = 100) {}

  add(ms: number): void {
    if (!Number.isFinite(ms) || ms < 0) return;
    this.samples.push(ms);
    if (this.samples.length > this.window) this.samples.shift();
  }

  get count(): number {
    return this.samples.length;
  }

  get last(): number | null {
    return this.samples.at(-1) ?? null;
  }

  /** Nearest-rank percentile, or null with no samples. */
  percentile(p: number): number | null {
    if (this.samples.length === 0) return null;
    const sorted = [...this.samples].sort((a, b) => a - b);
    const rank = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
    return sorted[rank] as number;
  }

  reset(): void {
    this.samples = [];
  }
}

/**
 * Remembers when each audio frame was sent so a caption carrying `audioEndSeq` can be timed as
 * (arrival - send time of the frame holding the end of that speech). Bounded by insertion order.
 */
export class SendClock {
  private readonly sent = new Map<number, number>();

  constructor(private readonly capacity = 3000) {}

  mark(seq: number, at: number): void {
    this.sent.set(seq, at);
    if (this.sent.size > this.capacity) {
      const oldest = this.sent.keys().next().value as number;
      this.sent.delete(oldest);
    }
  }

  elapsed(seq: number, now: number): number | null {
    const at = this.sent.get(seq);
    return at === undefined ? null : now - at;
  }

  clear(): void {
    this.sent.clear();
  }
}
