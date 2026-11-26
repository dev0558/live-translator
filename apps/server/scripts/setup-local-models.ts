// Downloads the local translation models (NLLB-200 and the Opus-MT pair models), then times a
// few translations.
// The Whisper model is a single file; see the README for its download and checksum check.
//
//   pnpm --filter @lt/server setup-local-models
//   OPUS_PAIRS=en-ar,ar-en pnpm --filter @lt/server setup-local-models   # choose the pairs
import { NllbTranslator } from "../src/providers/local/nllb";
import { resolveModelDir } from "../src/providers/local/model-dir";
import { OPUS_PAIRS, OpusTranslator } from "../src/providers/local/opus";

const cacheDir = resolveModelDir(process.env.LOCAL_MODELS_DIR ?? "models/hf");
const model = process.env.NLLB_MODEL ?? "Xenova/nllb-200-distilled-600M";
console.log(`NLLB: ${model} -> ${cacheDir} (first run downloads about 1 GB)`);

const t = new NllbTranslator({ model, cacheDir, dtype: "q8", log: console.log });
await t.warmUp();

const cases: [string, string, string][] = [
  ["مرحبا بكم في مؤتمر التقنية.", "ar", "en"],
  ["Welcome to the technology conference.", "en", "hi"],
  ["技術カンファレンスへようこそ。", "ja", "de"],
  ["Willkommen zur Technologiekonferenz.", "de", "as"],
];
for (const [text, from, to] of cases) {
  const s = performance.now();
  const out = await t.translate({ text, from, to });
  console.log(`${from} -> ${to}  ${Math.round(performance.now() - s)} ms  ${out}`);
}

const pairs = (process.env.OPUS_PAIRS ?? OPUS_PAIRS.join(","))
  .split(",")
  .map((p) => p.trim())
  .filter(Boolean);
const unknown = pairs.filter((p) => !OPUS_PAIRS.includes(p));
if (unknown.length > 0) throw new Error(`No Opus-MT model for: ${unknown.join(", ")}`);
console.log(`\nOpus-MT: ${pairs.length} pairs -> ${cacheDir} (about 100 MB each)`);
const opus = new OpusTranslator({ cacheDir, maxLoaded: 1, log: console.log });
/** "Welcome to the technology conference." in each pair's source language. */
const SAMPLES: Record<string, string> = {
  en: "Welcome to the technology conference.",
  ar: "مرحبا بكم في مؤتمر التقنية.",
  hi: "प्रौद्योगिकी सम्मेलन में आपका स्वागत है।",
  fr: "Bienvenue à la conférence sur la technologie.",
  es: "Bienvenidos a la conferencia de tecnología.",
  de: "Willkommen zur Technologiekonferenz.",
  zh: "欢迎参加技术大会。",
  ru: "Добро пожаловать на технологическую конференцию.",
  ja: "技術カンファレンスへようこそ。",
};
for (const pair of pairs) {
  const [from, to] = pair.split("-") as [string, string];
  const s = performance.now();
  // Any text downloads and loads the model; the sample also shows the quality.
  const out = await opus.translate({ text: SAMPLES[from] ?? "OK.", from, to });
  console.log(`${pair}  ${Math.round(performance.now() - s)} ms  ${out}`);
}
