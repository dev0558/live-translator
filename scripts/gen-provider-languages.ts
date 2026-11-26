// Generates the language lists the local providers declare, from the models' own data:
//   - Whisper: the g_lang table in whisper.cpp's source (code -> English name)
//   - NLLB-200: the FLORES-200 language tokens in the downloaded tokenizer
// Output is committed, so the server does not need either source at runtime.
//
//   pnpm gen:provider-languages
import { readFile, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";

const OUT = "apps/server/src/providers/local";

const whisperSrc = ".tools/whisper.cpp/src/whisper.cpp";
if (existsSync(whisperSrc)) {
  const src = await readFile(whisperSrc, "utf8");
  const table = src.slice(src.indexOf("g_lang = {"), src.indexOf("};", src.indexOf("g_lang = {")));
  const entries = [...table.matchAll(/\{\s*"([a-z]+)",\s*\{\s*\d+,\s*"([^"]+)"/g)].map((m) => [m[1], m[2]] as const);
  if (entries.length < 90) throw new Error(`Parsed only ${entries.length} Whisper languages`);
  await writeFile(`${OUT}/whisper-languages.json`, JSON.stringify(Object.fromEntries(entries), null, 2) + "\n");
  console.log(`whisper: ${entries.length} languages`);
} else {
  console.warn(`skipped whisper: ${whisperSrc} not found (clone whisper.cpp into .tools first)`);
}

const tokenizer = "models/hf/Xenova/nllb-200-distilled-600M/tokenizer.json";
if (existsSync(tokenizer)) {
  const tok = JSON.parse(await readFile(tokenizer, "utf8")) as { added_tokens: { content: string }[] };
  const codes = tok.added_tokens.map((t) => t.content).filter((c) => /^[a-z]{3}_[A-Z][a-z]{3}$/.test(c));
  if (codes.length < 190) throw new Error(`Parsed only ${codes.length} NLLB languages`);
  await writeFile(`${OUT}/nllb-languages.json`, JSON.stringify(codes.sort(), null, 2) + "\n");
  console.log(`nllb: ${codes.length} languages`);
} else {
  console.warn(`skipped nllb: ${tokenizer} not found (start the server once with the nllb provider to download it)`);
}
