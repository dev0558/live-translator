import { describe, expect, it } from "vitest";
import { bestMatch, canonicalizeTag, sameLanguage, scriptOf } from "./bcp47";

describe("canonicalizeTag", () => {
  it.each([
    ["en", "en"],
    ["EN-us", "en-US"],
    ["zh-hans-cn", "zh-Hans-CN"],
    ["ar-AE", "ar-AE"],
    ["es-419", "es-419"],
    ["pt_BR", "pt-BR"],
    ["sr-Latn-RS", "sr-Latn-RS"],
    ["as-IN", "as-IN"],
  ])("accepts %s as %s", (input, expected) => {
    expect(canonicalizeTag(input)).toBe(expected);
  });

  it.each([
    "",
    "e",
    "english",
    "en-",
    "en--US",
    "x-private",
    "en-US-x-twain",
    "i-klingon",
    "en US",
    "en-US;DROP TABLE",
    "<script>",
    "a".repeat(36),
    "zh-Hans-CN-".padEnd(40, "a"),
  ])("rejects %j", (input) => {
    expect(canonicalizeTag(input)).toBeNull();
  });

  it("rejects non-strings", () => {
    expect(canonicalizeTag(42)).toBeNull();
    expect(canonicalizeTag(null)).toBeNull();
    expect(canonicalizeTag({ toString: () => "en" })).toBeNull();
  });
});

describe("script and matching helpers", () => {
  it("derives likely scripts", () => {
    expect(scriptOf("ar")).toBe("Arab");
    expect(scriptOf("he")).toBe("Hebr");
    expect(scriptOf("zh-TW")).toBe("Hant");
    expect(scriptOf("zh-CN")).toBe("Hans");
    expect(scriptOf("hi")).toBe("Deva");
    expect(scriptOf("as")).toBe("Beng");
  });

  it("treats script as significant only when both tags carry or imply it", () => {
    expect(sameLanguage("en-US", "en-GB")).toBe(true);
    expect(sameLanguage("zh-Hans", "zh-Hant")).toBe(false);
    expect(sameLanguage("es", "pt")).toBe(false);
  });

  it("finds the best available tag", () => {
    const available = ["en-US", "en-GB", "zh-CN", "zh-TW", "ar-AE", "ar-EG"];
    expect(bestMatch("en-GB", available)).toBe("en-GB");
    expect(bestMatch("en", available)).toBe("en-US");
    expect(bestMatch("zh-Hant-HK", available)).toBe("zh-TW");
    expect(bestMatch("ar-SA", available)).toBe("ar-AE");
    expect(bestMatch("ja", available)).toBeNull();
    expect(bestMatch("not a tag", available)).toBeNull();
  });
});
