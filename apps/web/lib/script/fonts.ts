import { baseLanguage } from "@lt/shared/bcp47";
import families from "./font-packages.json";

type FontPackage = keyof typeof families;

/** ISO 15924 script -> Noto family package. Scripts not listed use the base Noto Sans stack. */
const SCRIPT_PACKAGE: Record<string, FontPackage> = {
  Latn: "noto-sans",
  Cyrl: "noto-sans",
  Grek: "noto-sans",
  Arab: "noto-sans-arabic",
  Hebr: "noto-sans-hebrew",
  Hans: "noto-sans-sc",
  Hani: "noto-sans-sc",
  Hant: "noto-sans-tc",
  Jpan: "noto-sans-jp",
  Kore: "noto-sans-kr",
  Deva: "noto-sans-devanagari",
  Beng: "noto-sans-bengali",
  Guru: "noto-sans-gurmukhi",
  Gujr: "noto-sans-gujarati",
  Orya: "noto-sans-oriya",
  Taml: "noto-sans-tamil",
  Telu: "noto-sans-telugu",
  Knda: "noto-sans-kannada",
  Mlym: "noto-sans-malayalam",
  Sinh: "noto-sans-sinhala",
  Thai: "noto-sans-thai",
  Laoo: "noto-sans-lao",
  Khmr: "noto-sans-khmer",
  Mymr: "noto-sans-myanmar",
  Tibt: "noto-serif-tibetan",
  Geor: "noto-sans-georgian",
  Armn: "noto-sans-armenian",
  Ethi: "noto-sans-ethiopic",
  Mong: "noto-sans-mongolian",
  Thaa: "noto-sans-thaana",
};

/**
 * Language-specific preferences within a script. Urdu readers expect Nastaliq rather than the
 * Naskh style used for Arabic and Persian.
 */
const LANGUAGE_PACKAGE: Record<string, FontPackage> = {
  ur: "noto-nastaliq-urdu",
};

/**
 * Comfortable line heights. Scripts with tall stacks of marks above and below the baseline need
 * more room than Latin; Nastaliq's diagonal flow needs the most.
 */
const LINE_HEIGHT: Record<string, number> = {
  Arab: 1.8,
  Hebr: 1.6,
  Hans: 1.6,
  Hani: 1.6,
  Hant: 1.6,
  Jpan: 1.6,
  Kore: 1.6,
  Deva: 1.8,
  Beng: 1.8,
  Guru: 1.8,
  Gujr: 1.8,
  Orya: 1.8,
  Taml: 1.8,
  Telu: 1.85,
  Knda: 1.85,
  Mlym: 1.85,
  Sinh: 1.85,
  Thai: 1.9,
  Laoo: 1.9,
  Khmr: 1.95,
  Mymr: 2,
  Tibt: 2,
};

export interface ScriptFont {
  pkg: FontPackage;
  /** CSS font-family value with fallbacks. */
  stack: string;
  lineHeight: number;
}

export function fontFor(script: string, lang: string | null): ScriptFont {
  const byLang = lang ? LANGUAGE_PACKAGE[baseLanguage(lang)] : undefined;
  const pkg = (byLang && script === "Arab" ? byLang : undefined) ?? SCRIPT_PACKAGE[script] ?? "noto-sans";
  const family = families[pkg];
  // Latin captions use the app's reading face (Atkinson Hyperlegible Next, bundled with the app);
  // Noto Sans covers Cyrillic and Greek, and Latin terms inside non-Latin captions
  // ("Kubernetes" in an Arabic sentence).
  const stack =
    pkg === "noto-sans"
      ? `"Atkinson Hyperlegible Next Variable", "Noto Sans", system-ui, sans-serif`
      : `"${family}", "Noto Sans", system-ui, sans-serif`;
  const lineHeight = pkg === "noto-nastaliq-urdu" ? 2.3 : (LINE_HEIGHT[script] ?? 1.45);
  return { pkg, stack, lineHeight };
}

const loaded = new Set<string>();

/**
 * Link a family's stylesheet once. The stylesheet only declares faces; the browser fetches the
 * unicode-range slices it actually needs when text renders.
 */
export function ensureFont(pkg: FontPackage): void {
  if (typeof document === "undefined" || loaded.has(pkg)) return;
  loaded.add(pkg);
  const link = document.createElement("link");
  link.rel = "stylesheet";
  link.href = `/fonts/${pkg}.css`;
  link.dataset.font = pkg;
  document.head.appendChild(link);
}

export const FONT_PACKAGES = Object.keys(families) as FontPackage[];
export const MAPPED_SCRIPTS = Object.keys(SCRIPT_PACKAGE);
