import { SAMPLES_PER_CHUNK } from "./constants";
import { encodeFrame } from "./frame";

export interface AudioFrame {
  seq: number;
  /** Number of PCM samples in this frame (less than a full chunk only for the final flush). */
  samples: number;
  /** Encoded frame, header included, ready to send over the WebSocket. */
  data: ArrayBuffer;
}

/**
 * Accumulates Int16 PCM of any block size and emits fixed-size sequenced frames.
 * Sequence numbers are uint32 and wrap at 2^32.
 */
export class PcmChunker {
  private readonly size: number;
  private readonly pending: Int16Array;
  private fill = 0;
  private seq: number;

  constructor(samplesPerChunk: number = SAMPLES_PER_CHUNK, startSeq = 0) {
    if (!Number.isInteger(samplesPerChunk) || samplesPerChunk <= 0) {
      throw new RangeError(`Invalid chunk size: ${samplesPerChunk}`);
    }
    this.size = samplesPerChunk;
    this.pending = new Int16Array(samplesPerChunk);
    this.seq = startSeq >>> 0;
  }

  get nextSeq(): number {
    return this.seq;
  }

  get bufferedSamples(): number {
    return this.fill;
  }

  push(pcm: Int16Array): AudioFrame[] {
    const frames: AudioFrame[] = [];
    let offset = 0;
    while (offset < pcm.length) {
      const take = Math.min(this.size - this.fill, pcm.length - offset);
      this.pending.set(pcm.subarray(offset, offset + take), this.fill);
      this.fill += take;
      offset += take;
      if (this.fill === this.size) {
        frames.push(this.emit(this.size));
      }
    }
    return frames;
  }

  /** Emit whatever is buffered as a short final frame, or null if nothing is buffered. */
  flush(): AudioFrame | null {
    if (this.fill === 0) return null;
    return this.emit(this.fill);
  }

  private emit(samples: number): AudioFrame {
    const frame: AudioFrame = {
      seq: this.seq,
      samples,
      data: encodeFrame(this.seq, this.pending.subarray(0, samples)),
    };
    this.seq = (this.seq + 1) >>> 0;
    this.fill = 0;
    return frame;
  }
}
