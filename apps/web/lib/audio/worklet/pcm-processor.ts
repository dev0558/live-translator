/// <reference path="./globals.d.ts" />
// Runs on the audio rendering thread. Bundled to public/worklets/pcm-processor.js by esbuild.
//
// Per 128-frame render quantum:
//   1. mix input channels down to mono
//   2. accumulate RMS and peak for the level meter (about every 50 ms)
//   3. resample from the device rate to 16 kHz with an anti-aliasing filter
//   4. convert to Int16 and cut into sequenced 100 ms frames
//   5. transfer finished frames to the main thread without copying

import { floatToInt16, PcmChunker, StreamingResampler, TARGET_SAMPLE_RATE } from "@lt/shared/audio";
import type { WorkletInMessage, WorkletOutMessage } from "../worklet-messages";
import { WORKLET_NAME } from "../worklet-messages";

const LEVEL_INTERVAL_SECONDS = 0.05;

class PcmProcessor extends AudioWorkletProcessor {
  private readonly resampler = new StreamingResampler(sampleRate, TARGET_SAMPLE_RATE);
  private readonly chunker = new PcmChunker();
  private readonly levelEvery = Math.max(128, Math.round(sampleRate * LEVEL_INTERVAL_SECONDS));
  private mono = new Float32Array(128);
  private paused = false;
  private stopped = false;
  private sumSq = 0;
  private count = 0;
  private peak = 0;

  constructor() {
    super();
    this.port.onmessage = (e: MessageEvent<WorkletInMessage>) => this.onMessage(e.data);
    this.post({ type: "ready", inputSampleRate: sampleRate });
  }

  process(inputs: Float32Array[][]): boolean {
    if (this.stopped) return false;
    const channels = inputs[0];
    // No input connected yet (or the source was disconnected): keep the node alive.
    if (!channels || channels.length === 0 || !channels[0]) return true;

    const mono = this.mixdown(channels);
    this.measure(mono);

    if (!this.paused) {
      const pcm = floatToInt16(this.resampler.process(mono));
      for (const frame of this.chunker.push(pcm)) {
        this.post(
          { type: "chunk", seq: frame.seq, samples: frame.samples, data: frame.data },
          [frame.data],
        );
      }
    }
    return true;
  }

  private mixdown(channels: Float32Array[]): Float32Array {
    const first = channels[0] as Float32Array;
    if (channels.length === 1) return first;
    if (this.mono.length !== first.length) this.mono = new Float32Array(first.length);
    const out = this.mono;
    out.fill(0);
    for (const ch of channels) {
      for (let i = 0; i < out.length; i++) out[i] = (out[i] as number) + (ch[i] as number);
    }
    const scale = 1 / channels.length;
    for (let i = 0; i < out.length; i++) out[i] = (out[i] as number) * scale;
    return out;
  }

  private measure(samples: Float32Array): void {
    for (let i = 0; i < samples.length; i++) {
      const s = samples[i] as number;
      this.sumSq += s * s;
      const a = s < 0 ? -s : s;
      if (a > this.peak) this.peak = a;
    }
    this.count += samples.length;
    if (this.count >= this.levelEvery) {
      this.post({ type: "level", rms: Math.sqrt(this.sumSq / this.count), peak: this.peak });
      this.sumSq = 0;
      this.count = 0;
      this.peak = 0;
    }
  }

  private onMessage(msg: WorkletInMessage): void {
    switch (msg.type) {
      case "pause":
        this.paused = true;
        break;
      case "resume":
        this.paused = false;
        break;
      case "stop": {
        const tail = this.chunker.flush();
        if (tail) {
          this.post({ type: "chunk", seq: tail.seq, samples: tail.samples, data: tail.data }, [tail.data]);
        }
        this.stopped = true;
        this.post({ type: "stopped" });
        break;
      }
    }
  }

  private post(msg: WorkletOutMessage, transfer: Transferable[] = []): void {
    this.port.postMessage(msg, transfer);
  }
}

registerProcessor(WORKLET_NAME, PcmProcessor);
