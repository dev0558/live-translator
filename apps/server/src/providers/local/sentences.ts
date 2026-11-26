import { baseLanguage } from "@lt/shared/bcp47";

/** Sentence ends: Latin/Cyrillic etc., Arabic and Urdu, Devanagari danda, CJK full-width. */
const SENTENCE_END = /(?<=[.!?\u061F\u06D4\u0964\u0965])\s+|(?<=[\u3002\uFF01\uFF1F])\s*|\s*\n+\s*/u;
/** Short abbreviations that end in a full stop but do not end a sentence ("Dr. Smith", "U.S. policy"). */
const ABBREVIATION = /(?:^|\s)(?:Mr|Mrs|Ms|Dr|Prof|St|Sr|Jr|vs|etc|approx|e\.g|i\.e|[A-Za-z](?:\.[A-Za-z])*)\.$/u;

/**
 * Split a caption into sentences. NLLB and Opus-MT are trained on single sentences: given two or more at once
 * it often translates only one of them and silently drops the rest.
 */
export function splitSentences(text: string): string[] {
  const out: string[] = [];
  for (const raw of text.split(SENTENCE_END)) {
    const piece = raw.trim();
    if (!piece) continue;
    const prev = out.at(-1);
    if (prev !== undefined && ABBREVIATION.test(prev)) out[out.length - 1] = `${prev} ${piece}`;
    else out.push(piece);
  }
  return out;
}

/** Languages written without spaces between sentences. */
const NO_SPACE = new Set(["zh", "ja", "yue"]);

/** Join translated sentences the way the target language writes them. */
export function joinSentences(parts: readonly string[], targetTag: string): string {
  return parts.join(NO_SPACE.has(baseLanguage(targetTag)) ? "" : " ");
}
