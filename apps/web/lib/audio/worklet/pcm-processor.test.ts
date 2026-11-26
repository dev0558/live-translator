import { decodeFrame, int16ToFloat, rms } from "@lt/shared/audio";
import { beforeAll, describe, expect, it } from "vitest";
import type { WorkletInMessage, WorkletOutMessage } from "../worklet-messages";

// Stub the AudioWorkletGlobalScope, then load the real processor module.
type Processor = {
  port: FakePort;
  process(inputs: Float32Array[][]): boolean;
};

class FakePort {
  readonly sent: WorkletOutMessage[] = [];
  onmessage: ((e: { data: WorkletInMessage }) => void) | null = null;
  postMessage(msg: WorkletOutMessage) {
    this.sent.push(msg);
  }
  deliver(msg: WorkletInMessage) {
    this.onmessage?.({ data: msg });
  }
}

let ProcessorCtor: new () => Processor;
const RATE = 48_000;

beforeAll(async () => {
  const g = globalThis as Record<string, unknown>;
  g.sampleRate = RATE;
  g.AudioWorkletProcessor = class {
    port = new FakePort();
  };
  g.registerProcessor = (_name: string, ctor: new () => Processor) => {
    ProcessorCtor = ctor;
  };
  await import("./pcm-processor");
});

function sineBlocks(seconds: number, channels: number, amp = 0.5, freq = 1000): Float32Array[][][] {
  const total = Math.round(RATE * seconds);
  const blocks: Float32Array[][][] = [];
  for (let start = 0; start < total; start += 128) {
    const block = new Float32Array(128);
    for (let i = 0; i < 128; i++) block[i] = amp * Math.sin((2 * Math.PI * freq * (start + i)) / RATE);
    blocks.push([Array.from({ length: channels }, () => block)]);
  }
  return blocks;
}

const chunks = (p: Processor) =>
  p.port.sent.filter((m): m is Extract<WorkletOutMessage, { type: "chunk" }> => m.type === "chunk");
const levels = (p: Processor) =>
  p.port.sent.filter((m): m is Extract<WorkletOutMessage, { type: "level" }> => m.type === "level");

describe("pcm-processor worklet", () => {
  it("announces the device sample rate", () => {
    const p = new ProcessorCtor();
    expect(p.port.sent[0]).toEqual({ type: "ready", inputSampleRate: RATE });
  });

  it("emits sequenced 100 ms frames of 16 kHz audio from stereo 48 kHz input", () => {
    const p = new ProcessorCtor();
    for (const inputs of sineBlocks(1, 2)) expect(p.process(inputs)).toBe(true);

    const out = chunks(p);
    // About 1 s of output minus filter lookahead: 9 full frames, with the rest still buffered.
    expect(out.length).toBe(9);
    expect(out.map((c) => c.seq)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8]);
    for (const c of out) {
      expect(c.samples).toBe(1600);
      expect(c.data.byteLength).toBe(3204);
    }
    const level = rms(int16ToFloat(decodeFrame(out[5]!.data).pcm));
    expect(level).toBeGreaterThan(0.35 * 0.97);
    expect(level).toBeLessThan(0.354 * 1.03);
  });

  it("reports RMS and peak about every 50 ms", () => {
    const p = new ProcessorCtor();
    for (const inputs of sineBlocks(1, 1)) p.process(inputs);
    const l = levels(p);
    expect(l.length).toBeGreaterThanOrEqual(19);
    expect(l.length).toBeLessThanOrEqual(21);
    expect(l[3]!.rms).toBeCloseTo(0.5 / Math.SQRT2, 2);
    expect(l[3]!.peak).toBeCloseTo(0.5, 2);
  });

  it("keeps metering but stops chunking while paused", () => {
    const p = new ProcessorCtor();
    p.port.deliver({ type: "pause" });
    for (const inputs of sineBlocks(0.5, 1)) p.process(inputs);
    expect(chunks(p)).toHaveLength(0);
    expect(levels(p).length).toBeGreaterThan(5);

    p.port.deliver({ type: "resume" });
    for (const inputs of sineBlocks(0.5, 1)) p.process(inputs);
    expect(chunks(p).length).toBeGreaterThan(0);
    expect(chunks(p)[0]!.seq).toBe(0);
  });

  it("flushes the partial last frame on stop and then ends processing", () => {
    const p = new ProcessorCtor();
    for (const inputs of sineBlocks(0.25, 1)) p.process(inputs);
    const before = chunks(p).length;
    p.port.deliver({ type: "stop" });

    const after = chunks(p);
    expect(after.length).toBe(before + 1);
    expect(after.at(-1)!.samples).toBeLessThan(1600);
    expect(p.port.sent.at(-1)).toEqual({ type: "stopped" });
    expect(p.process(sineBlocks(0.01, 1)[0]!)).toBe(false);
  });

  it("survives render quanta with no connected input", () => {
    const p = new ProcessorCtor();
    expect(p.process([])).toBe(true);
    expect(p.process([[]])).toBe(true);
  });
});
