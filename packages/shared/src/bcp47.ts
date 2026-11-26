/**
 * BCP-47 language tag handling. Every language code that crosses a trust boundary (client
 * messages, provider capability lists, localStorage) goes through canonicalizeTag().
 *
 * The syntax check is deliberately narrower than full RFC 5646. It accepts
 * language[-script][-region][-variant]*, which covers every tag speech providers use, and
 * rejects private-use and grandfathered forms. Intl then canonicalizes case and aliases, so
 * "ZH-hans-cn" becomes "zh-Hans-CN".
 */
const TAG_RE = /^[a-z]{2,3}(?:-[a-z]{4})?(?:-(?:[a-z]{2}|\d{3}))?(?:-(?:[a-z\d]{5,8}|\d[a-z\d]{3}))*$/i;

export const MAX_TAG_LENGTH = 35;

export function canonicalizeTag(input: unknown): string | null {
  if (typeof input !== "string" || input.length === 0 || input.length > MAX_TAG_LENGTH) return null;
  // Accept the underscore form some platforms produce (en_US), but nothing else exotic.
  const tag = input.replace(/_/g, "-");
  if (!TAG_RE.test(tag)) return null;
  try {
    const [canonical] = Intl.getCanonicalLocales(tag);
    return canonical ?? null;
  } catch {
    return null;
  }
}

export function isBcp47(input: unknown): input is string {
  return canonicalizeTag(input) !== null;
}

/** Primary language subtag, lower-cased ("zh-Hans-CN" -> "zh"). */
export function baseLanguage(tag: string): string {
  return (tag.split("-")[0] ?? tag).toLowerCase();
}

/**
 * Whether two tags refer to the same language for routing purposes: same primary language and,
 * when both specify one, the same script ("zh-Hans" differs from "zh-Hant").
 */
export function sameLanguage(a: string, b: string): boolean {
  if (baseLanguage(a) !== baseLanguage(b)) return false;
  const sa = scriptOf(a);
  const sb = scriptOf(b);
  return sa === null || sb === null || sa === sb;
}

/** Likely script of a tag via CLDR likely-subtags data ("ar" -> "Arab", "zh-TW" -> "Hant"). */
export function scriptOf(tag: string): string | null {
  try {
    return new Intl.Locale(tag).maximize().script ?? null;
  } catch {
    return null;
  }
}

/**
 * Pick the best tag from `available` for a requested tag: exact match first, then the same
 * language and script, then the same primary language.
 */
export function bestMatch(requested: string, available: readonly string[]): string | null {
  const req = canonicalizeTag(requested);
  if (!req) return null;
  const exact = available.find((t) => t.toLowerCase() === req.toLowerCase());
  if (exact) return exact;
  const sameScript = available.find((t) => sameLanguage(t, req) && scriptOf(t) === scriptOf(req));
  if (sameScript) return sameScript;
  return available.find((t) => baseLanguage(t) === baseLanguage(req)) ?? null;
}
