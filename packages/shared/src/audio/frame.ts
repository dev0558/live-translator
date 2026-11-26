import { BYTES_PER_SAMPLE, FRAME_HEADER_BYTES, SAMPLES_PER_CHUNK } from "./constants";

/**
 * Binary audio frame layout (client to server):
 *   bytes 0..3  uint32 little-endian sequence number
 *   bytes 4..   Int16 little-endian mono PCM at 16 kHz
 *
 * The sequence number lets the client map a caption back to the moment the matching audio
 * was sent, which is how speech-to-caption latency is measured without clock sync.
 */
export class FrameError extends Error {
  override readonly name = "FrameError";
}

export function encodeFrame(seq: number, pcm: Int16Array): ArrayBuffer {
  const buf = new ArrayBuffer(FRAME_HEADER_BYTES + pcm.length * BYTES_PER_SAMPLE);
  const view = new DataView(buf);
  view.setUint32(0, seq >>> 0, true);
  for (let i = 0; i < pcm.length; i++) {
    view.setInt16(FRAME_HEADER_BYTES + i * BYTES_PER_SAMPLE, pcm[i] as number, true);
  }
  return buf;
}

export interface DecodedFrame {
  seq: number;
  pcm: Int16Array;
}

/**
 * Decode and validate an untrusted frame. Rejects frames that are too short, have an odd
 * payload length, or carry more samples than one chunk.
 */
export function decodeFrame(
  data: ArrayBuffer | Uint8Array,
  maxSamples: number = SAMPLES_PER_CHUNK,
): DecodedFrame {
  const bytes = data instanceof Uint8Array ? data : new Uint8Array(data);
  if (bytes.byteLength < FRAME_HEADER_BYTES + BYTES_PER_SAMPLE) {
    throw new FrameError(`Frame too short: ${bytes.byteLength} bytes`);
  }
  const payload = bytes.byteLength - FRAME_HEADER_BYTES;
  if (payload % BYTES_PER_SAMPLE !== 0) {
    throw new FrameError(`Frame payload is not 16-bit aligned: ${payload} bytes`);
  }
  const samples = payload / BYTES_PER_SAMPLE;
  if (samples > maxSamples) {
    throw new FrameError(`Frame too long: ${samples} samples (max ${maxSamples})`);
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const pcm = new Int16Array(samples);
  for (let i = 0; i < samples; i++) {
    pcm[i] = view.getInt16(FRAME_HEADER_BYTES + i * BYTES_PER_SAMPLE, true);
  }
  return { seq: view.getUint32(0, true), pcm };
}
