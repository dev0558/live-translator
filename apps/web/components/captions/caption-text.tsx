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

  // Partials are slate with an amber cursor ("still being recognized"); finals are paper white.
  // The original under a translation is slate too, but never carries the cursor.
  const tone = !final || emphasis === "secondary" ? "text-muted" : "text-fg";
  const weight = emphasis === "primary" && final ? "font-[450]" : "font-normal";
  return (
    <p
      lang={lang ?? undefined}
      dir={dir}
      data-script={script}
      className={`whitespace-pre-wrap break-words text-start ${tone} ${weight}`}
      style={{ fontFamily: font.stack, lineHeight: font.lineHeight, fontSize: `${sizeRem}rem` }}
    >
      {text}
      {!final && (
        <span aria-hidden className="ms-1 inline-block h-[0.95em] w-[0.12em] animate-caret bg-accent align-[-0.1em]" />
      )}
    </p>
  );
});
