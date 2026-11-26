import { BYTES_PER_SAMPLE, TARGET_SAMPLE_RATE } from "@lt/shared/audio";

/**
 * Per-session audio byte cap over a sliding 60 s window (1 s buckets). Real-time speech is
 * about 1.92 MB per minute, so a client sending faster than real time (a scripted abuse of the
 * provider bill, or a broken client) hits the cap quickly.
 */
export class AudioRateQuota {
  private readonly buckets = new Float64Array(60);
  private readonly stamps = new Float64Array(60).fill(-1);
  private readonly maxBytesPerMinute: number;
  private readonly now: () => number;

  constructor(maxBytesPerMinute: number, now: () => number = Date.now) {
    this.maxBytesPerMinute = maxBytesPerMinute;
    this.now = now;
  }

  /** Record bytes. Returns false if this would exceed the cap (the bytes are not counted). */
  add(bytes: number): boolean {
    const second = Math.floor(this.now() / 1000);
    const total = this.windowTotal(second);
    if (total + bytes > this.maxBytesPerMinute) return false;
    const i = second % 60;
    if (this.stamps[i] !== second) {
      this.stamps[i] = second;
      this.buckets[i] = 0;
    }
    this.buckets[i] = (this.buckets[i] as number) + bytes;
    return true;
  }

  private windowTotal(second: number): number {
    let sum = 0;
    for (let i = 0; i < 60; i++) {
      const s = this.stamps[i] as number;
      if (s > second - 60 && s <= second) sum += this.buckets[i] as number;
    }
    return sum;
  }
}

/**
 * Global audio budget per UTC day, shared across sessions. In-memory, so it resets on restart;
 * a multi-instance deployment should keep this counter in Redis.
 */
export class DailyAudioBudget {
  private day = "";
  private usedSeconds = 0;
  private readonly limitSeconds: number;
  private readonly now: () => number;

  constructor(limitMinutes: number, now: () => number = Date.now) {
    this.limitSeconds = limitMinutes * 60;
    this.now = now;
  }

  get enabled(): boolean {
    return this.limitSeconds > 0;
  }

  /** Seconds left today, or Infinity if the budget is disabled. */
  remaining(): number {
    if (!this.enabled) return Number.POSITIVE_INFINITY;
    this.roll();
    return Math.max(0, this.limitSeconds - this.usedSeconds);
  }

  exhausted(): boolean {
    return this.remaining() <= 0;
  }

  /** Charge PCM bytes. Returns false once the budget is used up. */
  chargeBytes(pcmBytes: number): boolean {
    if (!this.enabled) return true;
    this.roll();
    this.usedSeconds += pcmBytes / (TARGET_SAMPLE_RATE * BYTES_PER_SAMPLE);
    return this.usedSeconds <= this.limitSeconds;
  }

  private roll(): void {
    const day = new Date(this.now()).toISOString().slice(0, 10);
    if (day !== this.day) {
      this.day = day;
      this.usedSeconds = 0;
    }
  }
}
