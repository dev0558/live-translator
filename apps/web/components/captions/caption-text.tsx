"use client";

import { isRtlScript, resolveScript } from "@lt/shared/script";
import { memo, useEffect } from "react";
import { ensureFont, fontFor } from "@/lib/script/fonts";

interface CaptionTextProps {
  text: string;
  lang: string | null;
  final: boolean;
  emphasis: "primary" | "secondary";
  sizeRem: number;
}

/**
 * One block of caption text. Script, direction and font come from the text itself (with the
 * language tag as a hint), so a mid-talk switch from Arabic to English flips direction per
 * caption, not per session. text-start aligns to the right for RTL and to the left for LTR.
 */
export const CaptionText = memo(function CaptionText({ text, lang, final, emphasis, sizeRem }: CaptionTextProps) {
  const script = resolveScript(lang, text);
  const font = fontFor(script, lang);
  const dir = isRtlScript(script) ? "rtl" : "ltr";

  useEffect(() => ensureFont(font.pkg), [font.pkg]);

  // Partials are grey; finals are white. Secondary finals stay near-white so "final" never
  // looks like "still being recognized".
  const tone = !final ? "text-muted" : emphasis === "primary" ? "text-fg" : "text-fg/90";
  return (
    <p
      lang={lang ?? undefined}
      dir={dir}
      data-script={script}
      className={`whitespace-pre-wrap break-words text-start ${tone}`}
      style={{ fontFamily: font.stack, lineHeight: font.lineHeight, fontSize: `${sizeRem}rem` }}
    >
      {text}
    </p>
  );
});
