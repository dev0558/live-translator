import { canonicalizeTag, sameLanguage } from "@lt/shared/bcp47";

/** The parts of SpeechSynthesisVoice the selection logic needs (so it can be unit-tested). */
export interface VoiceLike {
  name: string;
  lang: string;
  localService: boolean;
  default: boolean;
}

/**
 * Best on-device voice for a language, or null.
 *
 * Only localService voices are considered: network voices (for example Chrome's "Google ..."
 * voices) send the text to the browser vendor, which the consent screen does not cover.
 * Preference: exact tag, then same language and script in another region; default voices first.
 */
export function pickVoice<V extends VoiceLike>(voices: readonly V[], tag: string): V | null {
  const want = canonicalizeTag(tag);
  if (!want) return null;
  const local = voices.filter((v) => v.localService);
  const rank = (v: V) => (v.default ? 0 : 1);
  const byRank = (a: V, b: V) => rank(a) - rank(b);

  const exact = local.filter((v) => canonicalizeTag(v.lang)?.toLowerCase() === want.toLowerCase()).sort(byRank);
  if (exact[0]) return exact[0];

  const close = local
    .filter((v) => {
      const lang = canonicalizeTag(v.lang);
      return lang !== null && sameLanguage(lang, want);
    })
    .sort(byRank);
  return close[0] ?? null;
}
