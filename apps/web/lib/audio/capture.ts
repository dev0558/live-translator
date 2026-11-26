import { type AudioSource, CaptureError, type SourceCallbacks, type SourceInfo } from "./source";
import type { WorkletInMessage, WorkletOutMessage } from "./worklet-messages";
import { WORKLET_NAME, WORKLET_URL } from "./worklet-messages";

export interface CaptureOptions {
  noiseSuppression: boolean;
  autoGainControl: boolean;
  deviceId?: string;
}

export interface CaptureInfo extends SourceInfo {
  track: MediaTrackSettings;
}

/**
 * Microphone capture through an AudioWorklet.
 *
 * start() must be called from a user gesture (a click handler). iOS Safari only allows an
 * AudioContext to run when it is created or resumed inside one, so the context is created
 * before the first await.
 */
export class MicCapture implements AudioSource {
  private ctx: AudioContext | null = null;
  private stream: MediaStream | null = null;
  private source: MediaStreamAudioSourceNode | null = null;
  private node: AudioWorkletNode | null = null;
  private sink: GainNode | null = null;
  private stopping = false;

  constructor(private readonly options: CaptureOptions) {}

  async start(callbacks: SourceCallbacks): Promise<CaptureInfo> {
    const options = this.options;
    if (this.ctx) throw new Error("Capture already started");
    if (typeof window === "undefined" || !window.isSecureContext) {
      throw new CaptureError("insecure-context");
    }
    if (!navigator.mediaDevices?.getUserMedia || typeof AudioWorkletNode === "undefined") {
      throw new CaptureError("unsupported");
    }

    const ctx = new AudioContext({ latencyHint: "interactive" });
    this.ctx = ctx;
    this.stopping = false;
    const resumed = ctx.resume();

    try {
      const audio: MediaTrackConstraints = {
        channelCount: { ideal: 1 },
        // Echo cancellation is designed for calls and can remove the far-field speaker we want.
        echoCancellation: false,
        noiseSuppression: options.noiseSuppression,
        autoGainControl: options.autoGainControl,
      };
      if (options.deviceId) audio.deviceId = { exact: options.deviceId };

      this.stream = await navigator.mediaDevices.getUserMedia({ audio, video: false });
      await resumed;
      if (!ctx.audioWorklet) throw new CaptureError("unsupported");
      await ctx.audioWorklet.addModule(WORKLET_URL);

      const node = new AudioWorkletNode(ctx, WORKLET_NAME, {
        numberOfInputs: 1,
        numberOfOutputs: 1,
        outputChannelCount: [1],
        channelCount: 1,
        channelCountMode: "explicit",
        channelInterpretation: "speakers",
      });
      this.node = node;

      const inputSampleRate = await new Promise<number>((resolve, reject) => {
        const timer = setTimeout(() => reject(new CaptureError("unknown", "worklet did not start")), 3000);
        node.port.onmessage = (e: MessageEvent<WorkletOutMessage>) => {
          const msg = e.data;
          switch (msg.type) {
            case "ready":
              clearTimeout(timer);
              resolve(msg.inputSampleRate);
              break;
            case "chunk":
              callbacks.onChunk?.({ seq: msg.seq, samples: msg.samples, data: msg.data });
              break;
            case "level":
              callbacks.onLevel?.({ rms: msg.rms, peak: msg.peak });
              break;
            case "stopped":
              break;
          }
        };
      });

      this.source = ctx.createMediaStreamSource(this.stream);
      // Some engines only pull audio through nodes that reach the destination. Route the
      // worklet output through a muted gain so it is processed without being heard.
      this.sink = ctx.createGain();
      this.sink.gain.value = 0;
      this.source.connect(node).connect(this.sink).connect(ctx.destination);

      const track = this.stream.getAudioTracks()[0];
      if (track) {
        track.addEventListener("ended", () => this.fault(callbacks, new CaptureError("track-ended")));
      }
      ctx.addEventListener("statechange", () => {
        // iOS reports "interrupted" during phone calls and Siri; other engines may suspend.
        const state = ctx.state as AudioContextState | "interrupted";
        if (state === "interrupted") this.fault(callbacks, new CaptureError("interrupted"));
      });

      return { kind: "microphone", inputSampleRate, track: track?.getSettings() ?? {} };
    } catch (err) {
      await this.teardown();
      throw toCaptureError(err);
    }
  }

  pause(): void {
    this.send({ type: "pause" });
  }

  resume(): void {
    this.send({ type: "resume" });
  }

  /** Stop capture. Waits briefly for the worklet to flush its last partial chunk. */
  async stop(): Promise<void> {
    if (!this.ctx || this.stopping) return;
    this.stopping = true;
    const node = this.node;
    if (node) {
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, 500);
        const prev = node.port.onmessage;
        node.port.onmessage = (e: MessageEvent<WorkletOutMessage>) => {
          prev?.call(node.port, e);
          if (e.data.type === "stopped") {
            clearTimeout(timer);
            resolve();
          }
        };
        this.send({ type: "stop" });
      });
    }
    await this.teardown();
  }

  get running(): boolean {
    return this.ctx !== null && !this.stopping;
  }

  private fault(callbacks: SourceCallbacks, error: CaptureError): void {
    if (this.stopping || !this.ctx) return;
    void this.stop().then(() => callbacks.onFault?.(error));
  }

  private send(msg: WorkletInMessage): void {
    this.node?.port.postMessage(msg);
  }

  private async teardown(): Promise<void> {
    this.source?.disconnect();
    this.node?.disconnect();
    this.sink?.disconnect();
    if (this.node) this.node.port.onmessage = null;
    this.stream?.getTracks().forEach((t) => t.stop());
    const ctx = this.ctx;
    this.source = null;
    this.node = null;
    this.sink = null;
    this.stream = null;
    this.ctx = null;
    if (ctx && ctx.state !== "closed") await ctx.close().catch(() => undefined);
    this.stopping = false;
  }
}

function toCaptureError(err: unknown): CaptureError {
  if (err instanceof CaptureError) return err;
  if (err instanceof DOMException) {
    switch (err.name) {
      case "NotAllowedError":
      case "SecurityError":
        return new CaptureError("permission-denied", err);
      case "NotFoundError":
      case "OverconstrainedError":
        return new CaptureError("no-microphone", err);
      case "NotReadableError":
      case "AbortError":
        return new CaptureError("microphone-busy", err);
      case "NotSupportedError":
        return new CaptureError("unsupported", err);
    }
  }
  return new CaptureError("unknown", err);
}
