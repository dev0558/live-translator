import { bestMatch } from "@lt/shared/bcp47";
import type {
  LanguageSelection,
  SpeechToText,
  SpeechTranslation,
  SttCapabilities,
  Translator,
} from "@lt/shared/interfaces";

export interface ProviderRegistry {
  speechTranslation: ReadonlyMap<string, SpeechTranslation>;
  stt: ReadonlyMap<string, SpeechToText>;
  translators: ReadonlyMap<string, Translator>;
}

export interface RouteRequest {
  source: "auto" | string;
  target: string;
  /** Likely spoken languages, for providers that cannot detect without candidates. */
  candidates?: string[];
}

export interface TranslatorChoice {
  translator: Translator;
  /** The target tag as this translator names it. */
  target: string;
}

export type Route =
  | { kind: "combined"; provider: SpeechTranslation; languages: LanguageSelection; target: string }
  | {
      kind: "split";
      stt: SpeechToText;
      /** Tried in order for each caption; the first is the route's own translator. */
      translators: TranslatorChoice[];
      languages: LanguageSelection;
      target: string;
    };

export type RouteResult = { ok: true; route: Route; skipped: string[] } | { ok: false; reason: string; skipped: string[] };

export function describeRoute(route: Route): { kind: "combined" | "split"; providers: string[] } {
  return route.kind === "combined"
    ? { kind: "combined", providers: [route.provider.id] }
    : { kind: "split", providers: [route.stt.id, route.translators[0]?.translator.id ?? "?"] };
}

/**
 * Every route in `priority` that can serve the request, best first. The session uses the first
 * and falls back down the list if a provider fails mid-session.
 *
 * Entries are either a combined provider id ("azure-st") or "sttId+translatorId"
 * ("azure-stt+azure-translator"). Unknown ids are skipped with a reason, so a typo in config is
 * visible in logs rather than silently changing behaviour.
 */
export function resolveRoutes(
  req: RouteRequest,
  registry: ProviderRegistry,
  priority: readonly string[],
): { routes: Route[]; skipped: string[] } {
  const routes: Route[] = [];
  const skipped: string[] = [];

  for (const entry of priority) {
    const [first, second, ...rest] = entry.split("+");
    if (!first || rest.length > 0) {
      skipped.push(`${entry}: malformed route`);
      continue;
    }

    if (second === undefined) {
      const provider = registry.speechTranslation.get(first);
      if (!provider) {
        skipped.push(`${entry}: not configured`);
        continue;
      }
      const caps = provider.capabilities();
      const target = bestMatch(req.target, caps.targets);
      if (!target) {
        skipped.push(`${entry}: target ${req.target} not supported`);
        continue;
      }
      const languages = selectLanguages(req, caps);
      if (!languages) {
        skipped.push(`${entry}: source ${req.source} not supported`);
        continue;
      }
      routes.push({ kind: "combined", provider, languages, target });
      continue;
    }

    const stt = registry.stt.get(first);
    const translator = registry.translators.get(second);
    if (!stt || !translator) {
      skipped.push(`${entry}: not configured`);
      continue;
    }
    const own = translatorChoice(translator, req);
    if (!own) {
      skipped.push(`${entry}: ${req.source} -> ${req.target} not supported by ${second}`);
      continue;
    }
    const languages = selectLanguages(req, stt.capabilities());
    if (!languages) {
      skipped.push(`${entry}: source ${req.source} not supported by ${first}`);
      continue;
    }
    // Other configured translators that can serve the pair become per-caption fallbacks.
    const others = translatorsInPriority(priority, registry)
      .filter((t) => t !== translator)
      .map((t) => translatorChoice(t, req))
      .filter((c): c is TranslatorChoice => c !== null);
    routes.push({ kind: "split", stt, translators: [own, ...others], languages, target: own.target });
  }
  return { routes, skipped };
}

/** First viable route, for callers that do not need fallbacks. */
export function resolveRoute(req: RouteRequest, registry: ProviderRegistry, priority: readonly string[]): RouteResult {
  const { routes, skipped } = resolveRoutes(req, registry, priority);
  const route = routes[0];
  return route
    ? { ok: true, route, skipped }
    : { ok: false, reason: `No route for ${req.source} -> ${req.target}`, skipped };
}

function translatorChoice(translator: Translator, req: RouteRequest): TranslatorChoice | null {
  const caps = translator.capabilities();
  const target = bestMatch(req.target, caps.targets);
  if (!target) return null;
  if (req.source !== "auto" && !bestMatch(req.source, caps.sources)) return null;
  return { translator, target };
}

function translatorsInPriority(priority: readonly string[], registry: ProviderRegistry): Translator[] {
  const out: Translator[] = [];
  for (const entry of priority) {
    const id = entry.split("+")[1];
    const t = id ? registry.translators.get(id) : undefined;
    if (t && !out.includes(t)) out.push(t);
  }
  return out;
}

/**
 * How the recognizer should treat the source language:
 * - fixed: the user picked a language; it must be supported.
 * - auto with open detection: no candidates needed.
 * - auto without open detection: build a candidate list from the request, the target language
 *   and English, filtered to supported languages and capped at the provider limit.
 */
export function selectLanguages(req: RouteRequest, caps: SttCapabilities): LanguageSelection | null {
  if (req.source !== "auto") {
    const language = bestMatch(req.source, caps.languages);
    return language ? { mode: "fixed", language } : null;
  }
  if (caps.openDetection) return { mode: "auto" };
  if (caps.maxCandidates <= 0) return null;

  const wanted = [...(req.candidates ?? []), req.target, "en-US"];
  const candidates: string[] = [];
  for (const tag of wanted) {
    const match = bestMatch(tag, caps.languages);
    if (match && !candidates.includes(match)) candidates.push(match);
    if (candidates.length >= caps.maxCandidates) break;
  }
  return candidates.length > 0 ? { mode: "candidates", candidates } : null;
}

export interface CapabilitySummary {
  /** Languages that can be picked as the spoken language. */
  sources: string[];
  /** Whether "Auto-detect" can be offered. */
  autoDetect: boolean;
  /** Languages captions can be translated into by at least one route. */
  targets: string[];
}

/**
 * What the language pickers offer, derived from the configured routes' provider capabilities,
 * never from a hand-maintained list.
 */
export function summarizeCapabilities(registry: ProviderRegistry, priority: readonly string[]): CapabilitySummary {
  const sources = new Set<string>();
  const targets = new Set<string>();
  let autoDetect = false;

  for (const entry of priority) {
    const [first, second] = entry.split("+");
    if (!first) continue;
    if (second === undefined) {
      const p = registry.speechTranslation.get(first);
      if (!p) continue;
      const caps = p.capabilities();
      caps.languages.forEach((l) => sources.add(l));
      caps.targets.forEach((t) => targets.add(t));
      autoDetect ||= caps.openDetection || caps.maxCandidates > 0;
    } else {
      const stt = registry.stt.get(first);
      const tr = registry.translators.get(second);
      if (!stt || !tr) continue;
      const caps = stt.capabilities();
      caps.languages.forEach((l) => sources.add(l));
      tr.capabilities().targets.forEach((t) => targets.add(t));
      autoDetect ||= caps.openDetection || caps.maxCandidates > 0;
    }
  }
  const sort = (s: Set<string>) => [...s].sort();
  return { sources: sort(sources), autoDetect, targets: sort(targets) };
}
