// Streams an audio file to the backend as if it were live speech, and prints the captions.
//
//   pnpm stream-file samples/ar.wav --target en
//   pnpm stream-file --synthetic --bursts 3
//
// Options:
//   --target <tag>     caption language (default en-US)
//   --source <tag>     spoken language, or "auto" (default auto)
//   --speed <n>        playback speed; values above 1 can trip the per-minute audio cap (default 1)
//   --base <url>       backend base URL (default http://localhost:8080)
//   --origin <url>     Origin header to present; must be in ALLOWED_ORIGINS (default http://localhost:3000)
//   --synthetic        send generated tone bursts instead of a file (works with the echo provider)
//   --bursts <n>       number of synthetic bursts (default 3)
//
// The access code is read from LT_ACCESS_CODE, or prompted for without echo.
// WAV input only (any rate, mono or stereo, 8/16/24/32-bit). Convert other formats first:
//   ffmpeg -i talk.mp3 -ac 1 -ar 16000 talk.wav
import { readFile } from "node:fs/promises";
import { parseArgs } from "node:util";
import {
  CHUNK_MS,
  decodeWav,
  floatToInt16,
  PcmChunker,
  StreamingResampler,
  TARGET_SAMPLE_RATE,
} from "@lt/shared/audio";
import { parseServerMessage, PROTOCOL_VERSION, type ServerMessage } from "@lt/shared/protocol";
import WebSocket from "ws";

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    target: { type: "string", default: "en-US" },
    source: { type: "string", default: "auto" },
    speed: { type: "string", default: "1" },
    base: { type: "string", default: "http://localhost:8080" },
    origin: { type: "string", default: "http://localhost:3000" },
    synthetic: { type: "boolean", default: false },
    bursts: { type: "string", default: "3" },
  },
});

const speed = Number(values.speed);
if (!Number.isFinite(speed) || speed <= 0 || speed > 10) fail("--speed must be between 0 and 10");
const file = positionals[0];
if (!file && !values.synthetic) fail("Give a WAV file path, or --synthetic");

const base = values.base.replace(/\/$/, "");
const wsUrl = base.replace(/^http/, "ws") + "/ws";
const tty = process.stdout.isTTY;

function fail(msg: string): never {
  console.error(msg);
  process.exit(1);
}

async function readSecret(prompt: string): Promise<string> {
  if (process.env.LT_ACCESS_CODE) return process.env.LT_ACCESS_CODE;
  if (!process.stdin.isTTY) fail("Set LT_ACCESS_CODE when not running in a terminal");
  process.stderr.write(prompt);
  process.stdin.setRawMode(true);
  process.stdin.resume();
  process.stdin.setEncoding("utf8");
  return new Promise((resolve) => {
    let v = "";
    const onData = (chunk: string) => {
      for (const ch of chunk) {
        if (ch === "\r" || ch === "\n") {
          process.stdin.setRawMode(false);
          process.stdin.pause();
          process.stdin.off("data", onData);
          process.stderr.write("\n");
          resolve(v);
          return;
        }
        if (ch === "\u0003") process.exit(130);
        v = ch === "\u007f" ? v.slice(0, -1) : v + ch;
      }
    };
    process.stdin.on("data", onData);
  });
}

async function post(path: string, body: unknown, cookie?: string) {
  const res = await fetch(base + path, {
    method: "POST",
    headers: { "content-type": "application/json", origin: values.origin, ...(cookie ? { cookie } : {}) },
    body: JSON.stringify(body),
  }).catch(() => fail(`Cannot reach ${base}. Is the server running?`));
  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) fail(`${path} failed: HTTP ${res.status} ${String(data.error ?? "")}`);
  return { res, data };
}

function loadPcm(): Int16Array {
  if (values.synthetic) {
    const bursts = Number(values.bursts);
    const samples: number[] = [];
    for (let b = 0; b < bursts; b++) {
      for (let i = 0; i < 1.5 * TARGET_SAMPLE_RATE; i++) samples.push(0.3 * Math.sin((2 * Math.PI * 220 * i) / TARGET_SAMPLE_RATE));
      for (let i = 0; i < TARGET_SAMPLE_RATE; i++) samples.push(0);
    }
    return floatToInt16(Float32Array.from(samples));
  }
  throw new Error("unreachable");
}

async function loadFile(path: string): Promise<{ pcm: Int16Array; seconds: number; rate: number; channels: number }> {
  const wav = decodeWav(await readFile(path).catch(() => fail(`Cannot read ${path}`)));
  const pcm = floatToInt16(new StreamingResampler(wav.sampleRate, TARGET_SAMPLE_RATE).process(wav.samples));
  return { pcm, seconds: wav.samples.length / wav.sampleRate, rate: wav.sampleRate, channels: wav.channels };
}

function percentile(xs: number[], p: number): number | null {
  if (xs.length === 0) return null;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.max(0, Math.ceil((p / 100) * s.length) - 1))] as number;
}

// ---------------------------------------------------------------------------------------------

let pcm: Int16Array;
if (file) {
  const loaded = await loadFile(file);
  pcm = loaded.pcm;
  console.error(`${file}: ${loaded.seconds.toFixed(1)} s, ${loaded.rate} Hz, ${loaded.channels} ch -> 16 kHz mono`);
} else {
  pcm = loadPcm();
  console.error(`synthetic: ${(pcm.length / TARGET_SAMPLE_RATE).toFixed(1)} s of tone bursts`);
}

const chunker = new PcmChunker();
const frames = chunker.push(pcm);
const tail = chunker.flush();
if (tail) frames.push(tail);

const code = await readSecret("Access code: ");
const access = await post("/api/access", { accessCode: code });
const cookie = (access.res.headers.get("set-cookie") ?? "").split(";")[0] ?? "";
const { data: session } = await post("/api/session", {}, cookie);

const ws = new WebSocket(wsUrl, { headers: { origin: values.origin } });
const sentAt = new Map<number, number>();
const partialLat: number[] = [];
const finalLat: number[] = [];
let finals = 0;
let partialShown = false;

const clearPartial = () => {
  if (tty && partialShown) process.stdout.write("\r\x1b[2K");
  partialShown = false;
};

function onMessage(msg: ServerMessage) {
  const now = performance.now();
  switch (msg.type) {
    case "ready":
      console.error(`ready: session ${msg.sessionId}, route ${msg.route.kind} (${msg.route.providers.join(" + ")})`);
      break;
    case "lang-detected":
      clearPartial();
      console.log(`-- language: ${msg.lang}`);
      break;
    case "partial": {
      const at = sentAt.get(msg.audioEndSeq);
      if (at !== undefined) partialLat.push(now - at);
      if (tty) {
        const line = `.. ${msg.translation?.text ?? msg.text}`;
        process.stdout.write(`\r\x1b[2K${line.slice(0, (process.stdout.columns || 100) - 1)}`);
        partialShown = true;
      }
      break;
    }
    case "final": {
      const at = sentAt.get(msg.audioEndSeq);
      const lat = at === undefined ? null : now - at;
      if (lat !== null) finalLat.push(lat);
      finals++;
      clearPartial();
      console.log(`[${msg.lang ?? "?"}] ${msg.text}`);
      if (msg.translation) console.log(`  [${msg.translation.lang}] ${msg.translation.text}`);
      console.log(`  latency ${lat === null ? "-" : `${Math.round(lat)} ms`}`);
      break;
    }
    case "lang-mismatch":
      clearPartial();
      console.log(`-- language mismatch: chosen ${msg.chosen}, heard ${msg.heard}`);
      break;
    case "error":
      clearPartial();
      console.error(`error: ${msg.code}: ${msg.message}${msg.fatal ? " (fatal)" : ""}`);
      break;
    case "ended":
      clearPartial();
      break;
    default:
      break;
  }
}

ws.on("unexpected-response", (_req, res) => fail(`WebSocket upgrade refused: HTTP ${res.statusCode}`));
ws.on("error", (err) => fail(`WebSocket error: ${err.message}`));
ws.on("message", (data, isBinary) => {
  if (isBinary) return;
  const parsed = parseServerMessage(data.toString());
  if (parsed.ok) onMessage(parsed.value);
});

const ready = new Promise<void>((resolve) => {
  ws.on("message", (data) => {
    const p = parseServerMessage(data.toString());
    if (p.ok && p.value.type === "ready") resolve();
  });
});

ws.on("open", () => {
  ws.send(JSON.stringify({ type: "hello", protocol: PROTOCOL_VERSION, token: session.token }));
  ws.send(JSON.stringify({ type: "config", source: values.source, target: values.target }));
});

const closed = new Promise<number>((resolve) => ws.on("close", (c) => resolve(c)));

let isReady = false;
void closed.then((c) => {
  if (!isReady) fail(`Closed before ready (code ${c})`);
});
await ready;
isReady = true;

// Send frames on a real-time schedule (corrected for timer drift).
const start = performance.now();
for (let i = 0; i < frames.length; i++) {
  const due = start + (i * CHUNK_MS) / speed;
  const wait = due - performance.now();
  if (wait > 0) await new Promise((r) => setTimeout(r, wait));
  if (ws.readyState !== WebSocket.OPEN) break;
  const f = frames[i]!;
  sentAt.set(f.seq, performance.now());
  ws.send(f.data);
}
if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: "end" }));
const closeCode = await closed;

const fmt = (v: number | null) => (v === null ? "-" : `${Math.round(v)} ms`);
console.error(
  [
    "",
    `closed (code ${closeCode}). ${finals} final caption(s).`,
    `partial latency p50 ${fmt(percentile(partialLat, 50))}, p95 ${fmt(percentile(partialLat, 95))}`,
    `final latency   p50 ${fmt(percentile(finalLat, 50))}, p95 ${fmt(percentile(finalLat, 95))}`,
  ].join("\n"),
);
process.exit(closeCode === 1000 ? 0 : 1);
