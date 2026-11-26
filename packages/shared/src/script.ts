import { baseLanguage, scriptOf } from "./bcp47";

/**
 * Writing-system detection for caption rendering (direction, font, line height).
 *
 * The provider's language label is not always enough: a caption can be labelled "hi" but contain
 * romanized Hindi, or carry no label at all on early partials. So the text itself decides the
 * script when it has letters, and the language tag only disambiguates Han characters
 * (Simplified, Traditional, Japanese) or fills in when there is no text yet.
 */
const PATTERNS: readonly [script: string, re: RegExp][] = [
  ["Latn", /\p{Script=Latin}/u],
  ["Arab", /\p{Script=Arabic}/u],
  ["Hebr", /\p{Script=Hebrew}/u],
  ["Cyrl", /\p{Script=Cyrillic}/u],
  ["Grek", /\p{Script=Greek}/u],
  ["Hani", /\p{Script=Han}/u],
  ["Kana", /[\p{Script=Hiragana}\p{Script=Katakana}]/u],
  ["Hang", /\p{Script=Hangul}/u],
  ["Deva", /\p{Script=Devanagari}/u],
  ["Beng", /\p{Script=Bengali}/u],
  ["Guru", /\p{Script=Gurmukhi}/u],
  ["Gujr", /\p{Script=Gujarati}/u],
  ["Orya", /\p{Script=Oriya}/u],
  ["Taml", /\p{Script=Tamil}/u],
  ["Telu", /\p{Script=Telugu}/u],
  ["Knda", /\p{Script=Kannada}/u],
  ["Mlym", /\p{Script=Malayalam}/u],
  ["Sinh", /\p{Script=Sinhala}/u],
  ["Thai", /\p{Script=Thai}/u],
  ["Laoo", /\p{Script=Lao}/u],
  ["Tibt", /\p{Script=Tibetan}/u],
  ["Mymr", /\p{Script=Myanmar}/u],
  ["Khmr", /\p{Script=Khmer}/u],
  ["Geor", /\p{Script=Georgian}/u],
  ["Armn", /\p{Script=Armenian}/u],
  ["Ethi", /\p{Script=Ethiopic}/u],
  ["Mong", /\p{Script=Mongolian}/u],
  ["Thaa", /\p{Script=Thaana}/u],
  ["Syrc", /\p{Script=Syriac}/u],
  ["Nkoo", /\p{Script=Nko}/u],
  ["Adlm", /\p{Script=Adlam}/u],
];

/** Scripts written right to left. */
const RTL = new Set(["Arab", "Hebr", "Thaa", "Syrc", "Nkoo", "Adlm", "Rohg", "Mand", "Samr", "Yezi"]);

/** Han-based scripts a language tag can resolve to. */
const HAN_FAMILY = new Set(["Hans", "Hant", "Jpan", "Kore", "Hani"]);

const LETTER = /\p{L}/u;
const SAMPLE_LETTERS = 64;

/**
 * Dominant script of the text, as an ISO 15924 code. Japanese (Han mixed with kana) gives
 * "Jpan", Korean gives "Kore", Han alone gives "Hani". Returns null when there are no letters.
 */
export function detectScript(text: string): string | null {
  const counts = new Map<string, number>();
  let letters = 0;
  for (const ch of text) {
    if (!LETTER.test(ch)) continue;
    const hit = PATTERNS.find(([, re]) => re.test(ch));
    if (hit) counts.set(hit[0], (counts.get(hit[0]) ?? 0) + 1);
    if (++letters >= SAMPLE_LETTERS) break;
  }
  if (counts.size === 0) return null;

  // Combine CJK pieces before choosing the majority.
  const kana = counts.get("Kana") ?? 0;
  const han = counts.get("Hani") ?? 0;
  const hangul = counts.get("Hang") ?? 0;
  if (kana > 0) {
    counts.set("Jpan", kana + han);
    counts.delete("Kana");
    counts.delete("Hani");
  }
  if (hangul > 0) {
    counts.set("Kore", hangul + (counts.get("Hani") ?? 0));
    counts.delete("Hang");
    counts.delete("Hani");
  }

  let best: string | null = null;
  let bestCount = 0;
  for (const [script, n] of counts) {
    if (n > bestCount) {
      best = script;
      bestCount = n;
    }
  }
  return best;
}

/** Script to render a caption with: text first, language tag for Han disambiguation and fallback. */
export function resolveScript(lang: string | null, text: string): string {
  const fromText = detectScript(text);
  const fromLang = lang ? scriptOf(lang) : null;
  if (fromText === "Hani") return fromLang && HAN_FAMILY.has(fromLang) && fromLang !== "Kore" ? fromLang : "Hans";
  return fromText ?? fromLang ?? "Latn";
}

export function isRtlScript(script: string): boolean {
  return RTL.has(script);
}

export function directionFor(lang: string | null, text: string): "rtl" | "ltr" {
  return isRtlScript(resolveScript(lang, text)) ? "rtl" : "ltr";
}

/** True when a translation would just repeat the original (same language and script). */
export function isSameLanguage(a: string | null, b: string | null): boolean {
  if (!a || !b) return false;
  if (baseLanguage(a) !== baseLanguage(b)) return false;
  return scriptOf(a) === scriptOf(b);
}
