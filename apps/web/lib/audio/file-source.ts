import { CHUNK_MS, floatToInt16, PcmChunker, rms, StreamingResampler, TARGET_SAMPLE_RATE } from "@lt/shared/audio";
import { type AudioFrame } from "@lt/shared/audio";
import { type AudioSource, CaptureError, type SourceCallbacks, type SourceInfo } from "./source";

const MAX_FILE_BYTES = 200 * 1024 * 1024;
const MAX_DURATION_SECONDS = 30 * 60;
const TICK_MS = 20;

/**
 * File test mode: decodes an audio file (any format the browser supports), converts it with the
 * same resampler and chunker the microphone path uses, and emits frames at real-time pace, so
 * the backend cannot tell it apart from live speech. Set `speed` above 1 to test faster.
 */
export class FileSource implements AudioSource {
  private frames: AudioFrame[] = [];
  private next = 0;
  private startedAt = 0;
  private pausedAt: number | null = null;
  private timer: ReturnType<typeof setInterval> | null = null;

  constructor(
    private readonly file: File,
    private readonly speed = 1,
  ) {}

  async start(callbacks: SourceCallbacks): Promise<SourceInfo> {
    if (this.file.size > MAX_FILE_BYTES) throw new CaptureError("file-too-long");
    let decoded: AudioBuffer;
    try {
      // An OfflineAudioContext decodes without needing an output device or a user gesture.
      const ctx = new OfflineAudioContext(1, 1, 44_100);
      decoded = await ctx.decodeAudioData(await this.file.arrayBuffer());
    } catch (err) {
      throw new CaptureError("file-unreadable", err);
    }
    if (decoded.duration > MAX_DURATION_SECONDS) throw new CaptureError("file-too-long");

    const mono = mixdown(decoded);
    const pcm = floatToInt16(new StreamingResampler(decoded.sampleRate, TARGET_SAMPLE_RATE).process(mono));
    const chunker = new PcmChunker();
    this.frames = chunker.push(pcm);
    const tail = chunker.flush();
    if (tail) this.frames.push(tail);

    const levels = this.frames.map((f) => frameLevel(f));
    this.next = 0;
    this.startedAt = performance.now();
    this.timer = setInterval(() => {
      if (this.pausedAt !== null) return;
      const due = Math.floor(((performance.now() - this.startedAt) * this.speed) / CHUNK_MS);
      while (this.next < this.frames.length && this.next <= due) {
        const frame = this.frames[this.next] as AudioFrame;
        const level = levels[this.next] as { rms: number; peak: number };
        this.next++;
        callbacks.onLevel?.(level);
        // Copy: the socket may still be sending the previous buffer when the next one is due.
        callbacks.onChunk?.({ seq: frame.seq, samples: frame.samples, data: frame.data.slice(0) });
      }
      if (this.next >= this.frames.length) {
        this.clear();
        callbacks.onEnded?.();
      }
    }, TICK_MS);

    return { kind: "file", inputSampleRate: decoded.sampleRate, durationSeconds: decoded.duration };
  }

  pause(): void {
    if (this.pausedAt === null) this.pausedAt = performance.now();
  }

  resume(): void {
    if (this.pausedAt === null) return;
    this.startedAt += performance.now() - this.pausedAt;
    this.pausedAt = null;
  }

  async stop(): Promise<void> {
    this.clear();
  }

  /** Playback position, for the progress display. */
  get progress(): number {
    return this.frames.length === 0 ? 0 : this.next / this.frames.length;
  }

  private clear(): void {
    if (this.timer !== null) clearInterval(this.timer);
    this.timer = null;
  }
}

function mixdown(buf: AudioBuffer): Float32Array {
  if (buf.numberOfChannels === 1) return buf.getChannelData(0);
  const out = new Float32Array(buf.length);
  for (let c = 0; c < buf.numberOfChannels; c++) {
    const ch = buf.getChannelData(c);
    for (let i = 0; i < out.length; i++) out[i] = (out[i] as number) + (ch[i] as number);
  }
  const scale = 1 / buf.numberOfChannels;
  for (let i = 0; i < out.length; i++) out[i] = (out[i] as number) * scale;
  return out;
}

function frameLevel(frame: AudioFrame): { rms: number; peak: number } {
  const pcm = new Int16Array(frame.data, 4, frame.samples);
  const f = new Float32Array(pcm.length);
  let peak = 0;
  for (let i = 0; i < pcm.length; i++) {
    const v = (pcm[i] as number) / 32768;
    f[i] = v;
    const a = Math.abs(v);
    if (a > peak) peak = a;
  }
  return { rms: rms(f), peak };
}
