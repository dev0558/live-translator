import { describe, expect, it } from "vitest";
import { buildOptions, defaultTarget, foldForSearch, reconcile, searchOptions } from "./languages";

const tags = ["ar-AE", "ja-JP", "pt-BR", "es-ES", "zh-TW", "zh-CN", "de-DE", "ur-PK", "as-IN", "en-US"];

describe("buildOptions", () => {
  const options = buildOptions(tags, "en");

  it("names languages in the UI language and in their own language", () => {
    const ar = options.find((o) => o.tag === "ar-AE");
    expect(ar?.name).toMatch(/^Arabic/);
    expect(ar?.endonym).toMatch(/^العربية/);
    expect(ar?.endonymDir).toBe("rtl");
    expect(options.find((o) => o.tag === "ja-JP")?.endonym).toMatch(/^日本語/);
    expect(options.find((o) => o.tag === "ja-JP")?.endonymDir).toBe("ltr");
  });

  it("omits the endonym when it would repeat the name", () => {
    expect(options.find((o) => o.tag === "en-US")?.endonym).toBeNull();
  });

  it("sorts by UI-language name and drops invalid tags", () => {
    const names = options.map((o) => o.name);
    expect([...names].sort((a, b) => a.localeCompare(b, "en"))).toEqual(names);
    expect(buildOptions(["not a tag", "en"], "en").map((o) => o.tag)).toEqual(["en"]);
  });
});

describe("searchOptions", () => {
  const options = buildOptions(tags, "en");
  const find = (q: string) => searchOptions(options, q).map((o) => o.tag);

  it("matches UI names, endonyms and tags, ignoring case and accents", () => {
    expect(find("arabic")).toEqual(["ar-AE"]);
    expect(find("العربية")).toEqual(["ar-AE"]);
    expect(find("日本")).toEqual(["ja-JP"]);
    expect(find("portugues")).toEqual(["pt-BR"]);
    expect(find("ESPAÑOL")).toEqual(["es-ES"]);
    expect(find("ur-pk")).toEqual(["ur-PK"]);
    expect(find("assam")).toEqual(["as-IN"]);
  });

  it("requires every term to match", () => {
    expect(find("chinese taiwan")).toEqual(["zh-TW"]);
    expect(find("chinese")).toHaveLength(2);
    expect(find("klingon")).toEqual([]);
    expect(find("   ")).toHaveLength(tags.length);
  });

  it("folds text for search", () => {
    expect(foldForSearch("Français")).toBe("francais");
  });
});

describe("defaults and saved choices", () => {
  const targets = ["ar-AE", "de-DE", "en-US", "fr-FR", "zh-CN"];

  it("picks the first preferred browser language a route supports", () => {
    expect(defaultTarget(targets, ["as-IN", "fr-CA", "en-GB"])).toBe("fr-FR");
    expect(defaultTarget(targets, ["ko"])).toBe("en-US");
    expect(defaultTarget(["de-DE"], ["ko"])).toBe("de-DE");
    expect(defaultTarget([], ["ko"])).toBeNull();
  });

  it("maps saved choices onto the current providers or drops them", () => {
    expect(reconcile("zh-Hans", targets)).toBe("zh-CN");
    expect(reconcile("ja", targets)).toBeNull();
    expect(reconcile(null, targets)).toBeNull();
  });
});
