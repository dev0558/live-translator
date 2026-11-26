import { describe, expect, it } from "vitest";
import { joinSentences, splitSentences } from "./sentences";

describe("splitSentences", () => {
  it("splits on sentence ends and Whisper's line breaks", () => {
    expect(splitSentences("Buenos días a todos. Hoy vamos a hablar del clima.")).toEqual([
      "Buenos días a todos.",
      "Hoy vamos a hablar del clima.",
    ]);
    expect(splitSentences(" مرحبا بكم جميعا\n اليوم سنتحدث عن الطاقة\n")).toEqual(["مرحبا بكم جميعا", "اليوم سنتحدث عن الطاقة"]);
  });

  it("handles Arabic, Devanagari and CJK punctuation", () => {
    expect(splitSentences("كيف حالك؟ أنا بخير.")).toEqual(["كيف حالك؟", "أنا بخير."]);
    expect(splitSentences("नमस्ते। आज हम बात करेंगे।")).toEqual(["नमस्ते।", "आज हम बात करेंगे।"]);
    expect(splitSentences("大家好。今天我们谈谈气候。")).toEqual(["大家好。", "今天我们谈谈气候。"]);
  });

  it("does not split after common abbreviations", () => {
    expect(splitSentences("Dr. Smith works in the U.S. now. Next question.")).toEqual([
      "Dr. Smith works in the U.S. now.",
      "Next question.",
    ]);
  });

  it("keeps a single sentence and ignores empty input", () => {
    expect(splitSentences("Guten Morgen, heute sprechen wir über KI.")).toEqual(["Guten Morgen, heute sprechen wir über KI."]);
    expect(splitSentences("  \n ")).toEqual([]);
    expect(splitSentences("3.5 percent growth")).toEqual(["3.5 percent growth"]);
    expect(splitSentences("We met Bob. He was late.")).toEqual(["We met Bob.", "He was late."]);
  });
});

describe("joinSentences", () => {
  it("joins with a space except in Chinese and Japanese", () => {
    expect(joinSentences(["Hello.", "Welcome."], "en")).toBe("Hello. Welcome.");
    expect(joinSentences(["大家好。", "欢迎。"], "zh-TW")).toBe("大家好。欢迎。");
  });
});
