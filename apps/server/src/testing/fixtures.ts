import { randomBytes } from "node:crypto";
import { PcmChunker, floatToInt16 } from "@lt/shared/audio";
import { loadConfig, type Config } from "../config";
import { hashAccessCode } from "../security/access-code";

export const TEST_ORIGIN = "http://localhost:3000";
export const TEST_CODE = "correct horse battery staple";

let cachedHash: string | null = null;

/** Test config with a cheap scrypt cost so tests stay fast. */
export async function testConfig(env: Record<string, string> = {}): Promise<Config> {
  cachedHash ??= await hashAccessCode(TEST_CODE, { N: 2 ** 10, r: 8, p: 1 });
  return loadConfig({
    NODE_ENV: "test",
    LOG_LEVEL: "silent",
    ALLOWED_ORIGINS: TEST_ORIGIN,
    ACCESS_CODE_HASH: cachedHash,
    TOKEN_SECRET: randomBytes(32).toString("base64"),
    ROUTE_PRIORITY: "echo",
    ...env,
  });
}

/**
 * Synthetic speech-like audio as 16 kHz wire frames: `bursts` tone bursts separated by silence.
 * The echo provider's energy detector treats the tone as speech.
 */
export function syntheticFrames(opts: { bursts?: number; toneMs?: number; silenceMs?: number; startSeq?: number } = {}) {
  const { bursts = 1, toneMs = 1500, silenceMs = 1000, startSeq = 0 } = opts;
  const samples: number[] = [];
  for (let b = 0; b < bursts; b++) {
    for (let i = 0; i < (toneMs * 16); i++) samples.push(0.3 * Math.sin((2 * Math.PI * 220 * i) / 16000));
    for (let i = 0; i < silenceMs * 16; i++) samples.push(0);
  }
  const chunker = new PcmChunker(1600, startSeq);
  const frames = chunker.push(floatToInt16(Float32Array.from(samples)));
  const tail = chunker.flush();
  return tail ? [...frames, tail] : frames;
}
