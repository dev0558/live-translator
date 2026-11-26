// Downloads and checks the local NLLB translation model, then times a few translations.
// The Whisper model is a single file; see the README for its download and checksum check.
//
//   pnpm --filter @lt/server setup-local-models
import { NllbTranslator } from "../src/providers/local/nllb";
import { resolveModelDir } from "../src/providers/local/model-dir";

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
