import { bestMatch, canonicalizeTag } from "@lt/shared/bcp47";
import { directionFor } from "@lt/shared/script";

export interface LanguageOption {
  tag: string;
  /** Name in the UI language ("Arabic (United Arab Emirates)"). */
  name: string;
  /** Name in the language itself ("العربية (الإمارات العربية المتحدة)"), or null if unknown. */
  endonym: string | null;
  endonymDir: "ltr" | "rtl";
  /** Lower-cased, accent-free text the search matches against. */
  haystack: string;
}

function displayName(tag: string, locale: string): string | null {
  try {
    const name = new Intl.DisplayNames([locale], { type: "language", fallback: "none" }).of(tag);
    return name && name !== tag ? name : null;
  } catch {
    return null;
  }
}

/** Fold case and strip diacritics so "Portugues" finds "Português" and "espanol" finds "Español". */
export function foldForSearch(s: string): string {
  return s.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase();
}

/**
 * Picker options for the given tags, named in the UI language and in their own language,
 * sorted by the UI-language name. Display names come from the browser's CLDR data, so no
 * language name is hand-typed anywhere.
 */
export function buildOptions(tags: readonly string[], uiLocale: string): LanguageOption[] {
  const collator = new Intl.Collator(uiLocale, { sensitivity: "base" });
  const options: LanguageOption[] = [];
  for (const raw of tags) {
    const tag = canonicalizeTag(raw);
    if (!tag) continue;
    const name = displayName(tag, uiLocale) ?? tag;
    const endonym = displayName(tag, tag);
    options.push({
      tag,
      name,
      endonym: endonym && endonym !== name ? endonym : null,
      endonymDir: endonym ? directionFor(tag, endonym) : "ltr",
      haystack: foldForSearch([name, endonym ?? "", tag].join(" ")),
    });
  }
  return options.sort((a, b) => collator.compare(a.name, b.name));
}

/** Every whitespace-separated query term must appear in the option's name, endonym or tag. */
export function searchOptions(options: readonly LanguageOption[], query: string): LanguageOption[] {
  const terms = foldForSearch(query).split(/\s+/).filter(Boolean);
  if (terms.length === 0) return [...options];
  return options.filter((o) => terms.every((t) => o.haystack.includes(t)));
}

/**
 * Default caption language: the first of the browser's preferred languages that a route can
 * produce, then English, then the first supported target.
 */
export function defaultTarget(targets: readonly string[], preferred: readonly string[]): string | null {
  for (const p of [...preferred, "en-US"]) {
    const m = bestMatch(p, targets);
    if (m) return m;
  }
  return targets[0] ?? null;
}

/** A saved choice still valid with the current providers, mapped to the closest supported tag. */
export function reconcile(saved: string | null, supported: readonly string[]): string | null {
  return saved ? bestMatch(saved, supported) : null;
}
