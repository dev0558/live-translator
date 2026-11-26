/** Sample rate sent to the backend and to every speech provider. */
export const TARGET_SAMPLE_RATE = 16_000;

/** Duration of one streamed audio chunk. 100 ms balances latency against per-frame overhead. */
export const CHUNK_MS = 100;

/** Mono Int16 samples per chunk at the target rate (1600). */
export const SAMPLES_PER_CHUNK = (TARGET_SAMPLE_RATE * CHUNK_MS) / 1000;

export const BYTES_PER_SAMPLE = 2;

/** Each binary frame starts with a little-endian uint32 sequence number. */
export const FRAME_HEADER_BYTES = 4;

/** Full size of a complete frame on the wire (3204 bytes). */
export const FRAME_BYTES = FRAME_HEADER_BYTES + SAMPLES_PER_CHUNK * BYTES_PER_SAMPLE;
