export type CaptureErrorCode =
  | "insecure-context"
  | "unsupported"
  | "permission-denied"
  | "no-microphone"
  | "microphone-busy"
  | "track-ended"
  | "interrupted"
  | "file-unreadable"
  | "file-too-long"
  | "unknown";

export class CaptureError extends Error {
  override readonly name = "CaptureError";
  constructor(
    readonly code: CaptureErrorCode,
    cause?: unknown,
  ) {
    super(code, { cause });
  }
}

export interface CapturedChunk {
  seq: number;
  samples: number;
  /** Encoded wire frame: uint32 seq header + Int16LE PCM at 16 kHz. */
  data: ArrayBuffer;
}

export interface SourceCallbacks {
  onChunk?: (chunk: CapturedChunk) => void;
  onLevel?: (level: { rms: number; peak: number }) => void;
  /** Capture stopped for a reason other than stop() (device lost, OS interruption). */
  onFault?: (error: CaptureError) => void;
  /** A finite source (file) reached its end. */
  onEnded?: () => void;
}

export interface SourceInfo {
  kind: "microphone" | "file";
  inputSampleRate: number;
  /** Known for files only. */
  durationSeconds?: number;
}

/** Anything that produces 16 kHz sequenced frames in real time: the microphone or a file. */
export interface AudioSource {
  start(callbacks: SourceCallbacks): Promise<SourceInfo>;
  pause(): void;
  resume(): void;
  stop(): Promise<void>;
}
