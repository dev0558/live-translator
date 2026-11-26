import { describe, expect, it } from "vitest";
import { OpusTranslator, opusPlan } from "./opus";

describe("opusPlan", () => {
  it("uses a direct model when one exists", () => {
    expect(opusPlan("ar-AE", "en-US")).toEqual(["ar-en"]);
    expect(opusPlan("zh-Hant", "en")).toEqual(["zh-en"]);
  });

  it("goes through English when there is no direct model", () => {
    expect(opusPlan("ar", "fr")).toEqual(["ar-en", "en-fr"]);
    expect(opusPlan("zh-Hant", "de")).toEqual(["zh-en", "en-de"]);
  });

  it("returns null when a half is missing, and nothing for the same language", () => {
    expect(opusPlan("ur", "en")).toBeNull();
    expect(opusPlan("en", "ja")).toBeNull();
    expect(opusPlan("hi", "en")).toBeNull(); // checked: NLLB is far better for Hindi
    expect(opusPlan("en", "zh-Hant")).toBeNull(); // NLLB writes Traditional; Opus-MT cannot
    expect(opusPlan("en-GB", "en-US")).toEqual([]);
  });
});

describe("OpusTranslator", () => {
  const t = new OpusTranslator({ cacheDir: "/nonexistent" });

  it("throws for pairs it cannot do, so the session falls back to NLLB", async () => {
    await expect(t.translate({ text: "سلام", from: "ur", to: "en" })).rejects.toThrow(/no model/);
    await expect(t.translate({ text: "Hello", from: null, to: "ar" })).rejects.toThrow(/source language/);
  });

  it("does not offer Chinese as a target", () => {
    expect(t.capabilities().targets).not.toContain("zh");
    expect(t.capabilities().sources).toContain("ar");
  });
});
