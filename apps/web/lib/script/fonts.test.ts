import { readFile } from "node:fs/promises";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { FONT_PACKAGES, fontFor, MAPPED_SCRIPTS } from "./fonts";

describe("fontFor", () => {
  it("maps scripts to Noto families with sensible fallbacks", () => {
    expect(fontFor("Arab", "ar").stack).toBe(`"Noto Sans Arabic", "Noto Sans", system-ui, sans-serif`);
    expect(fontFor("Jpan", "ja").pkg).toBe("noto-sans-jp");
    expect(fontFor("Hant", "zh-TW").pkg).toBe("noto-sans-tc");
    expect(fontFor("Beng", "as-IN").pkg).toBe("noto-sans-bengali");
    expect(fontFor("Latn", "en").stack).toBe(`"Atkinson Hyperlegible Next Variable", "Noto Sans", system-ui, sans-serif`);
    expect(fontFor("Zzzz", null).pkg).toBe("noto-sans");
  });

  it("uses Nastaliq for Urdu but not for Arabic or Persian", () => {
    expect(fontFor("Arab", "ur-PK").pkg).toBe("noto-nastaliq-urdu");
    expect(fontFor("Arab", "ur-PK").lineHeight).toBeGreaterThan(2);
    expect(fontFor("Arab", "fa").pkg).toBe("noto-sans-arabic");
    // Romanized Urdu is Latin text and should not get the Nastaliq face.
    expect(fontFor("Latn", "ur").pkg).toBe("noto-sans");
  });

  it("gives tall scripts more line height than Latin", () => {
    expect(fontFor("Thai", "th").lineHeight).toBeGreaterThan(fontFor("Latn", "en").lineHeight);
    expect(fontFor("Deva", "hi").lineHeight).toBeGreaterThan(fontFor("Latn", "en").lineHeight);
  });

  it("only references packages that are installed", async () => {
    const pkg = JSON.parse(await readFile(path.join(__dirname, "../../package.json"), "utf8")) as {
      devDependencies: Record<string, string>;
    };
    for (const name of FONT_PACKAGES) expect(pkg.devDependencies[`@fontsource/${name}`], name).toBeDefined();
    for (const script of MAPPED_SCRIPTS) expect(FONT_PACKAGES).toContain(fontFor(script, null).pkg);
  });
});
