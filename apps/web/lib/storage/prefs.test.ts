import { describe, expect, it } from "vitest";
import { DEFAULT_LANGUAGES, parseLanguagePrefs, pushRecent } from "./prefs";

describe("language preferences", () => {
  it("canonicalizes stored tags", () => {
    expect(
      parseLanguagePrefs({ source: "AR-ae", target: "zh_hans", recentSources: [], recentTargets: ["JA", "ja"] }),
    ).toEqual({ source: "ar-AE", target: "zh-Hans", recentSources: [], recentTargets: ["ja"] });
  });

  it("falls back to defaults for tampered or malformed data", () => {
    expect(parseLanguagePrefs(null)).toEqual(DEFAULT_LANGUAGES);
    expect(parseLanguagePrefs("auto")).toEqual(DEFAULT_LANGUAGES);
    expect(parseLanguagePrefs({ source: "<script>", target: 42, recentTargets: "en" })).toEqual(DEFAULT_LANGUAGES);
    expect(parseLanguagePrefs({ source: "auto", recentTargets: Array(50).fill("de") }).recentTargets).toEqual(["de"]);
  });

  it("keeps recents most-recent-first, unique and capped", () => {
    expect(pushRecent(["de", "fr", "ja", "ko", "hi"], "fr")).toEqual(["fr", "de", "ja", "ko", "hi"]);
    expect(pushRecent(["de", "fr", "ja", "ko", "hi"], "ar")).toEqual(["ar", "de", "fr", "ja", "ko"]);
  });
});
