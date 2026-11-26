/** Messages posted from the AudioWorklet to the main thread. */
export type WorkletOutMessage =
  | { type: "ready"; inputSampleRate: number }
  | { type: "chunk"; seq: number; samples: number; data: ArrayBuffer }
  | { type: "level"; rms: number; peak: number }
  | { type: "stopped" };

/** Messages posted from the main thread to the AudioWorklet. */
export type WorkletInMessage = { type: "pause" } | { type: "resume" } | { type: "stop" };

export const WORKLET_NAME = "pcm-processor";
export const WORKLET_URL = "/worklets/pcm-processor.js";
