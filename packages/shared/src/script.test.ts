import { describe, expect, it } from "vitest";
import { detectScript, directionFor, isSameLanguage, resolveScript } from "./script";

describe("detectScript", () => {
  it.each([
    ["Welcome to the conference", "Latn"],
    ["مرحبا بكم جميعا", "Arab"],
    ["خوش آمدید", "Arab"],
    ["ברוכים הבאים", "Hebr"],
    ["欢迎大家", "Hani"],
    ["今年の開発者カンファレンスへようこそ", "Jpan"],
    ["올해 개발자 컨퍼런스", "Kore"],
    ["आप सभी का स्वागत है", "Deva"],
    ["সবাইকে স্বাগত", "Beng"],
    ["ยินดีต้อนรับ", "Thai"],
    ["Добро пожаловать", "Cyrl"],
    ["Καλώς ήρθατε", "Grek"],
    ["வணக்கம்", "Taml"],
    ["ሰላም", "Ethi"],
    ["გამარჯობა", "Geor"],
  ])("%s -> %s", (text, script) => {
    expect(detectScript(text)).toBe(script);
  });

  it("returns null for text without letters", () => {
    expect(detectScript("")).toBeNull();
    expect(detectScript("123 ... !?")).toBeNull();
  });

  it("goes by the majority when scripts are mixed", () => {
    expect(detectScript("سنتحدث عن Kubernetes اليوم في المؤتمر")).toBe("Arab");
    expect(detectScript("We deployed it with 東京 servers today")).toBe("Latn");
  });
});

describe("resolveScript and direction", () => {
  it("disambiguates Han text with the language tag", () => {
    expect(resolveScript("zh-TW", "歡迎大家")).toBe("Hant");
    expect(resolveScript("zh-CN", "欢迎大家")).toBe("Hans");
    expect(resolveScript("ja", "東京")).toBe("Jpan");
    expect(resolveScript(null, "欢迎")).toBe("Hans");
  });

  it("trusts the text over a mismatched label", () => {
    expect(resolveScript("hi-IN", "aap sabka swagat hai")).toBe("Latn");
  });

  it("falls back to the language tag when there is no text yet", () => {
    expect(resolveScript("ar-AE", "")).toBe("Arab");
    expect(resolveScript(null, "")).toBe("Latn");
  });

  it("marks right-to-left scripts", () => {
    expect(directionFor("ar", "مرحبا")).toBe("rtl");
    expect(directionFor("he", "")).toBe("rtl");
    expect(directionFor("ur-PK", "خوش آمدید")).toBe("rtl");
    expect(directionFor("fa", "خوش آمدید")).toBe("rtl");
    expect(directionFor("dv", "")).toBe("rtl");
    expect(directionFor("en", "hello")).toBe("ltr");
    expect(directionFor("ar", "Kubernetes")).toBe("ltr");
  });

  it("detects translations that would repeat the original", () => {
    expect(isSameLanguage("en-US", "en-GB")).toBe(true);
    expect(isSameLanguage("zh-CN", "zh-TW")).toBe(false);
    expect(isSameLanguage("hi", "ur")).toBe(false);
    expect(isSameLanguage(null, "en")).toBe(false);
  });
});
