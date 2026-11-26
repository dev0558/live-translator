/** Encode mono Int16 PCM as a 16-bit RIFF/WAVE file. */
export function encodeWav(pcm: Int16Array, sampleRate: number): ArrayBuffer {
  const dataBytes = pcm.length * 2;
  const buf = new ArrayBuffer(44 + dataBytes);
  const v = new DataView(buf);
  const ascii = (offset: number, s: string) => {
    for (let i = 0; i < s.length; i++) v.setUint8(offset + i, s.charCodeAt(i));
  };
  ascii(0, "RIFF");
  v.setUint32(4, 36 + dataBytes, true);
  ascii(8, "WAVE");
  ascii(12, "fmt ");
  v.setUint32(16, 16, true); // fmt chunk size
  v.setUint16(20, 1, true); // PCM
  v.setUint16(22, 1, true); // mono
  v.setUint32(24, sampleRate, true);
  v.setUint32(28, sampleRate * 2, true); // byte rate
  v.setUint16(32, 2, true); // block align
  v.setUint16(34, 16, true); // bits per sample
  ascii(36, "data");
  v.setUint32(40, dataBytes, true);
  for (let i = 0; i < pcm.length; i++) v.setInt16(44 + i * 2, pcm[i] as number, true);
  return buf;
}

/** Fixed-capacity ring buffer of the most recent Int16 samples. */
export class PcmRingBuffer {
  private readonly data: Int16Array;
  private write = 0;
  private filled = 0;

  constructor(capacity: number) {
    this.data = new Int16Array(capacity);
  }

  get length(): number {
    return this.filled;
  }

  push(pcm: Int16Array): void {
    const cap = this.data.length;
    const src = pcm.length > cap ? pcm.subarray(pcm.length - cap) : pcm;
    const first = Math.min(src.length, cap - this.write);
    this.data.set(src.subarray(0, first), this.write);
    this.data.set(src.subarray(first), 0);
    this.write = (this.write + src.length) % cap;
    this.filled = Math.min(cap, this.filled + src.length);
  }

  /** Oldest-to-newest copy of the buffered samples. */
  snapshot(): Int16Array {
    const out = new Int16Array(this.filled);
    const start = (this.write - this.filled + this.data.length) % this.data.length;
    const first = Math.min(this.filled, this.data.length - start);
    out.set(this.data.subarray(start, start + first), 0);
    out.set(this.data.subarray(0, this.filled - first), first);
    return out;
  }

  clear(): void {
    this.write = 0;
    this.filled = 0;
  }
}

export interface DecodedWav {
  sampleRate: number;
  channels: number;
  /** Mono float samples in [-1, 1] (multi-channel input is averaged). */
  samples: Float32Array;
}

/**
 * Decode a PCM WAV file (8/16/24/32-bit integer or 32-bit float). Used by the CLI file
 * streamer; browsers use decodeAudioData instead.
 */
export function decodeWav(data: ArrayBuffer | Uint8Array): DecodedWav {
  const bytes = data instanceof Uint8Array ? data : new Uint8Array(data);
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const tag = (o: number) => String.fromCharCode(bytes[o]!, bytes[o + 1]!, bytes[o + 2]!, bytes[o + 3]!);
  if (bytes.byteLength < 12 || tag(0) !== "RIFF" || tag(8) !== "WAVE") throw new Error("Not a RIFF/WAVE file");

  let format = 0;
  let channels = 0;
  let sampleRate = 0;
  let bits = 0;
  let dataOffset = -1;
  let dataLength = 0;
  for (let o = 12; o + 8 <= bytes.byteLength; ) {
    const id = tag(o);
    const size = v.getUint32(o + 4, true);
    const body = o + 8;
    if (id === "fmt ") {
      format = v.getUint16(body, true);
      channels = v.getUint16(body + 2, true);
      sampleRate = v.getUint32(body + 4, true);
      bits = v.getUint16(body + 14, true);
      // WAVE_FORMAT_EXTENSIBLE: the real format is the first two bytes of the sub-format GUID.
      if (format === 0xfffe && size >= 26) format = v.getUint16(body + 24, true);
    } else if (id === "data") {
      dataOffset = body;
      dataLength = Math.min(size, bytes.byteLength - body);
      break;
    }
    o = body + size + (size % 2);
  }
  if (dataOffset < 0 || channels === 0) throw new Error("WAV file has no fmt or data chunk");
  const isFloat = format === 3 && bits === 32;
  if (format !== 1 && !isFloat) throw new Error(`Unsupported WAV format ${format}; convert to 16-bit PCM`);

  const bytesPerSample = bits / 8;
  const frames = Math.floor(dataLength / (bytesPerSample * channels));
  const samples = new Float32Array(frames);
  const read = (o: number): number => {
    if (isFloat) return v.getFloat32(o, true);
    switch (bits) {
      case 8:
        return (v.getUint8(o) - 128) / 128;
      case 16:
        return v.getInt16(o, true) / 32768;
      case 24: {
        const n = v.getUint8(o) | (v.getUint8(o + 1) << 8) | (v.getInt8(o + 2) << 16);
        return n / 8388608;
      }
      case 32:
        return v.getInt32(o, true) / 2147483648;
      default:
        throw new Error(`Unsupported bit depth ${bits}`);
    }
  };
  for (let f = 0; f < frames; f++) {
    let acc = 0;
    for (let c = 0; c < channels; c++) acc += read(dataOffset + (f * channels + c) * bytesPerSample);
    samples[f] = acc / channels;
  }
  return { sampleRate, channels, samples };
}
