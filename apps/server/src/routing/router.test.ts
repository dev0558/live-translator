import type {
  RecognitionStream,
  SpeechToText,
  SpeechTranslation,
  SttCapabilities,
  Translator,
} from "@lt/shared/interfaces";
import { describe, expect, it } from "vitest";
import { resolveRoute, selectLanguages, type ProviderRegistry } from "./router";

const noStream = async (): Promise<RecognitionStream> => ({ write() {}, async end() {}, abort() {} });

function combined(id: string, caps: Partial<ReturnType<SpeechTranslation["capabilities"]>>): SpeechTranslation {
  return {
    id,
    capabilities: () => ({
      languages: ["en-US"],
      openDetection: false,
      maxCandidates: 10,
      phraseHints: true,
      targets: ["en"],
      maxTargets: 2,
      ...caps,
    }),
    start: noStream,
  };
}

function stt(id: string, caps: Partial<SttCapabilities>): SpeechToText {
  return {
    id,
    capabilities: () => ({ languages: ["en-US"], openDetection: false, maxCandidates: 4, phraseHints: true, ...caps }),
    start: noStream,
  };
}

function translator(id: string, sources: string[], targets: string[]): Translator {
  return { id, capabilities: () => ({ sources, targets, glossary: true }), translate: async (r) => r.text };
}

function registry(parts: {
  st?: SpeechTranslation[];
  stt?: SpeechToText[];
  tr?: Translator[];
}): ProviderRegistry {
  return {
    speechTranslation: new Map((parts.st ?? []).map((p) => [p.id, p])),
    stt: new Map((parts.stt ?? []).map((p) => [p.id, p])),
    translators: new Map((parts.tr ?? []).map((p) => [p.id, p])),
  };
}

describe("resolveRoute", () => {
  const azureSt = combined("azure-st", {
    languages: ["ar-AE", "zh-CN", "ja-JP", "hi-IN", "es-ES", "de-DE", "en-US"],
    targets: ["en", "hi", "de", "es", "ar", "zh-Hans", "ja"],
    openDetection: true,
  });
  const azureStt = stt("azure-stt", {
    languages: ["ar-AE", "zh-CN", "ja-JP", "hi-IN", "es-ES", "de-DE", "en-US", "as-IN"],
  });
  const azureTr = translator("azure-tr", ["ar", "zh-Hans", "ja", "hi", "es", "de", "en", "as"], ["en", "as", "hi", "mni"]);
  const reg = registry({ st: [azureSt], stt: [azureStt], tr: [azureTr] });
  const priority = ["azure-st", "azure-stt+azure-tr"];

  it("prefers the combined provider when it supports the pair", () => {
    const r = resolveRoute({ source: "auto", target: "en-GB" }, reg, priority);
    expect(r.ok && r.route.kind).toBe("combined");
    expect(r.ok && r.route.target).toBe("en");
    expect(r.ok && r.route.languages).toEqual({ mode: "auto" });
  });

  it("falls back to STT + translator when the combined provider lacks the target", () => {
    const r = resolveRoute({ source: "auto", target: "as-IN" }, reg, priority);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.route.kind).toBe("split");
    expect(r.route.target).toBe("as");
    expect(r.skipped).toEqual(["azure-st: target as-IN not supported"]);
  });

  it("falls back when the combined provider cannot recognize the fixed source", () => {
    const r = resolveRoute({ source: "as-IN", target: "en" }, reg, priority);
    expect(r.ok && r.route.kind).toBe("split");
    expect(r.ok && r.route.languages).toEqual({ mode: "fixed", language: "as-IN" });
  });

  it("reports unsupported when no route fits, listing why each was skipped", () => {
    const r = resolveRoute({ source: "auto", target: "tlh" }, reg, priority);
    expect(r.ok).toBe(false);
    expect(r.skipped).toHaveLength(2);
  });

  it("skips unknown or malformed routes without failing the request", () => {
    const r = resolveRoute({ source: "auto", target: "en" }, reg, ["missing", "a+b+c", "azure-st"]);
    expect(r.ok && r.route.kind).toBe("combined");
    expect(r.skipped).toEqual(["missing: not configured", "a+b+c: malformed route"]);
  });

  it("respects configured priority order", () => {
    const r = resolveRoute({ source: "auto", target: "en" }, reg, ["azure-stt+azure-tr", "azure-st"]);
    expect(r.ok && r.route.kind).toBe("split");
  });

  it("rejects a fixed source the translator cannot read", () => {
    const tr = translator("tr", ["en"], ["de"]);
    const r = resolveRoute({ source: "ja-JP", target: "de" }, registry({ stt: [azureStt], tr: [tr] }), ["azure-stt+tr"]);
    expect(r.ok).toBe(false);
  });
});

describe("selectLanguages", () => {
  const caps: SttCapabilities = {
    languages: ["ar-AE", "en-US", "hi-IN", "ur-IN", "fr-FR"],
    openDetection: false,
    maxCandidates: 3,
    phraseHints: false,
  };

  it("builds candidates from hints, the target and English, deduplicated and capped", () => {
    expect(selectLanguages({ source: "auto", target: "hi", candidates: ["ar", "ur", "en"] }, caps)).toEqual({
      mode: "candidates",
      candidates: ["ar-AE", "ur-IN", "en-US"],
    });
  });

  it("drops unsupported candidates", () => {
    expect(selectLanguages({ source: "auto", target: "ja", candidates: ["ko"] }, caps)).toEqual({
      mode: "candidates",
      candidates: ["en-US"],
    });
  });

  it("returns null when the provider cannot detect at all", () => {
    expect(selectLanguages({ source: "auto", target: "en" }, { ...caps, maxCandidates: 0 })).toBeNull();
  });
});

describe("resolveRoutes and capabilities", () => {
  const combinedSmall = combined("st", { languages: ["ar-AE", "en-US"], targets: ["en", "de"], openDetection: true });
  const recognizer = stt("stt", { languages: ["ar-AE", "en-US", "as-IN"], openDetection: true });
  const trA = translator("tr-a", ["ar", "en", "as"], ["en", "de", "as", "fr"]);
  const trB = translator("tr-b", ["ar", "en"], ["fr", "en"]);
  const reg = registry({ st: [combinedSmall], stt: [recognizer], tr: [trA, trB] });
  const priority = ["st", "stt+tr-a", "stt+tr-b"];

  it("returns every viable route, best first", async () => {
    const { resolveRoutes } = await import("./router");
    const { routes } = resolveRoutes({ source: "auto", target: "en" }, reg, priority);
    expect(routes.map((r) => r.kind)).toEqual(["combined", "split", "split"]);
  });

  it("chains other translators that support the pair as per-caption fallbacks", async () => {
    const { resolveRoutes } = await import("./router");
    const { routes } = resolveRoutes({ source: "auto", target: "fr" }, reg, priority);
    const first = routes[0];
    expect(first?.kind).toBe("split");
    if (first?.kind !== "split") return;
    expect(first.translators.map((t) => t.translator.id)).toEqual(["tr-a", "tr-b"]);
  });

  it("drops translators that cannot read a fixed source from the chain", async () => {
    const { resolveRoutes } = await import("./router");
    const { routes } = resolveRoutes({ source: "as-IN", target: "fr" }, reg, priority);
    expect(routes).toHaveLength(1);
    const r = routes[0];
    if (r?.kind !== "split") throw new Error("expected split");
    expect(r.translators.map((t) => t.translator.id)).toEqual(["tr-a"]);
  });

  it("summarizes pickable languages from the configured routes only", async () => {
    const { summarizeCapabilities } = await import("./router");
    expect(summarizeCapabilities(reg, ["st"])).toEqual({ sources: ["ar-AE", "en-US"], autoDetect: true, targets: ["de", "en"] });
    const all = summarizeCapabilities(reg, priority);
    expect(all.sources).toEqual(["ar-AE", "as-IN", "en-US"]);
    expect(all.targets).toEqual(["as", "de", "en", "fr"]);
    expect(summarizeCapabilities(reg, ["missing"])).toEqual({ sources: [], autoDetect: false, targets: [] });
  });
});
