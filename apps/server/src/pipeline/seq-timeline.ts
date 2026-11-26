import { TARGET_SAMPLE_RATE } from "@lt/shared/audio";

const SAMPLES_PER_MS = TARGET_SAMPLE_RATE / 1000;

/**
 * Maps provider stream positions (ms since the first sample written to the provider) back to
 * the client frame sequence number that carried that audio. The client measures latency as
 * now minus the time it sent that frame, so no clock synchronization is needed.
 *
 * Bounded: keeps the most recent `capacity` frames (default about 5 minutes of 100 ms frames).
 */
export class SeqTimeline {
  private readonly capacity: number;
  private seqs: number[] = [];
  /** Cumulative sample count at the end of each recorded frame. */
  private ends: number[] = [];
  private total = 0;

  constructor(capacity = 3000) {
    this.capacity = capacity;
  }

  record(seq: number, samples: number): void {
    this.total += samples;
    this.seqs.push(seq);
    this.ends.push(this.total);
    if (this.seqs.length > this.capacity * 1.25) {
      const drop = this.seqs.length - this.capacity;
      this.seqs = this.seqs.slice(drop);
      this.ends = this.ends.slice(drop);
    }
  }

  /** Sequence number of the frame containing the audio at `ms`, or null if nothing recorded. */
  seqAt(ms: number): number | null {
    if (this.seqs.length === 0) return null;
    const sample = Math.max(0, ms * SAMPLES_PER_MS);
    // First frame whose end is past the sample position.
    let lo = 0;
    let hi = this.ends.length - 1;
    if (sample >= (this.ends[hi] as number)) return this.seqs[hi] as number;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if ((this.ends[mid] as number) > sample) hi = mid;
      else lo = mid + 1;
    }
    return this.seqs[lo] as number;
  }

  /**
   * Sequence number of the frame holding the last sample before the exclusive end position
   * `ms`. Caption timings are [offset, offset + duration), so an utterance ending exactly on a
   * frame boundary belongs to the earlier frame.
   */
  seqAtEnd(ms: number): number | null {
    return this.seqAt(Math.max(0, ms - 1 / SAMPLES_PER_MS));
  }

  get lastSeq(): number | null {
    return this.seqs.at(-1) ?? null;
  }

  get samplesWritten(): number {
    return this.total;
  }

  /** Called when a new provider stream starts (offsets restart at zero). */
  reset(): void {
    this.seqs = [];
    this.ends = [];
    this.total = 0;
  }
}
