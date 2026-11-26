import { canonicalizeTag } from "@lt/shared/bcp47";

/**
 * Per-device preferences in localStorage. Every access is wrapped: storage can be unavailable
 * (private mode, blocked site data) and the app must still work without it. Values are
 * validated on read because anything in storage may have been edited by hand.
 */
const CONSENT_KEY = "lt.consent";
export const CONSENT_VERSION = 1;

export interface ConsentRecord {
  version: number;
  /** Provider ids the user was told about; a new third party requires consent again. */
  providers: string[];
  at: string;
}

function read(key: string): unknown {
  try {
    const raw = window.localStorage.getItem(key);
    return raw === null ? null : (JSON.parse(raw) as unknown);
  } catch {
    return null;
  }
}

function write(key: string, value: unknown): void {
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Storage unavailable: the choice lasts for this page view only.
  }
}

export function loadConsent(): ConsentRecord | null {
  const v = read(CONSENT_KEY);
  if (typeof v !== "object" || v === null) return null;
  const r = v as Record<string, unknown>;
  if (r.version !== CONSENT_VERSION || !Array.isArray(r.providers) || typeof r.at !== "string") return null;
  if (!r.providers.every((p) => typeof p === "string" && p.length < 64)) return null;
  return { version: CONSENT_VERSION, providers: r.providers as string[], at: r.at };
}

export function hasConsentFor(providers: readonly string[]): boolean {
  const c = loadConsent();
  return c !== null && providers.every((p) => c.providers.includes(p));
}

export function saveConsent(providers: string[]): void {
  write(CONSENT_KEY, { version: CONSENT_VERSION, providers, at: new Date().toISOString() });
}

export function clearConsent(): void {
  try {
    window.localStorage.removeItem(CONSENT_KEY);
  } catch {
    // ignore
  }
}

// Display preferences ------------------------------------------------------------------------

const DISPLAY_KEY = "lt.display";

export type ViewMode = "translation" | "both" | "original";
export const TEXT_SIZES = [1.25, 1.5, 1.875, 2.25, 2.75] as const;

export interface DisplayPrefs {
  view: ViewMode;
  /** Index into TEXT_SIZES. */
  size: number;
}

export const DEFAULT_DISPLAY: DisplayPrefs = { view: "both", size: 2 };

export function loadDisplay(): DisplayPrefs {
  const v = read(DISPLAY_KEY);
  if (typeof v !== "object" || v === null) return DEFAULT_DISPLAY;
  const r = v as Record<string, unknown>;
  const view = r.view === "translation" || r.view === "both" || r.view === "original" ? r.view : DEFAULT_DISPLAY.view;
  const size =
    typeof r.size === "number" && Number.isInteger(r.size) && r.size >= 0 && r.size < TEXT_SIZES.length
      ? r.size
      : DEFAULT_DISPLAY.size;
  return { view, size };
}

export function saveDisplay(prefs: DisplayPrefs): void {
  write(DISPLAY_KEY, prefs);
}

// Language preferences -----------------------------------------------------------------------

const LANGUAGES_KEY = "lt.languages";
const MAX_RECENT = 5;

export interface LanguagePrefs {
  source: "auto" | string;
  target: string | null;
  recentSources: string[];
  recentTargets: string[];
}

export const DEFAULT_LANGUAGES: LanguagePrefs = { source: "auto", target: null, recentSources: [], recentTargets: [] };

function tagList(v: unknown): string[] {
  if (!Array.isArray(v)) return [];
  const out: string[] = [];
  for (const item of v) {
    const tag = canonicalizeTag(item);
    if (tag && !out.includes(tag)) out.push(tag);
    if (out.length >= MAX_RECENT) break;
  }
  return out;
}

/** Validate untrusted stored data; anything malformed falls back to defaults. */
export function parseLanguagePrefs(v: unknown): LanguagePrefs {
  if (typeof v !== "object" || v === null) return DEFAULT_LANGUAGES;
  const r = v as Record<string, unknown>;
  return {
    source: r.source === "auto" ? "auto" : (canonicalizeTag(r.source) ?? "auto"),
    target: canonicalizeTag(r.target),
    recentSources: tagList(r.recentSources),
    recentTargets: tagList(r.recentTargets),
  };
}

export function loadLanguages(): LanguagePrefs {
  return parseLanguagePrefs(read(LANGUAGES_KEY));
}

export function saveLanguages(prefs: LanguagePrefs): void {
  write(LANGUAGES_KEY, prefs);
}

/** Most recent first, without duplicates, capped. */
export function pushRecent(list: readonly string[], tag: string): string[] {
  return [tag, ...list.filter((t) => t !== tag)].slice(0, MAX_RECENT);
}

/** Guided tours ("entry", "live") are shown once per device; "Show me around" replays them. */
const GUIDE_KEY = "lt.guide";

export type GuideName = "entry" | "live";

export function hasSeenGuide(name: GuideName): boolean {
  const v = read(GUIDE_KEY);
  return typeof v === "object" && v !== null && (v as Record<string, unknown>)[name] === true;
}

export function markGuideSeen(name: GuideName): void {
  const v = read(GUIDE_KEY);
  const prev = typeof v === "object" && v !== null ? (v as Record<string, unknown>) : {};
  write(GUIDE_KEY, { ...prev, [name]: true });
}
