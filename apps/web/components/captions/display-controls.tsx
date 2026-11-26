"use client";

import { useTranslations } from "next-intl";
import { type DisplayPrefs, TEXT_SIZES, type ViewMode } from "@/lib/storage/prefs";

interface DisplayControlsProps {
  prefs: DisplayPrefs;
  onChange: (prefs: DisplayPrefs) => void;
  held: boolean;
  onHeldChange: (held: boolean) => void;
}

const VIEWS: ViewMode[] = ["translation", "both", "original"];

export function DisplayControls({ prefs, onChange, held, onHeldChange }: DisplayControlsProps) {
  const t = useTranslations("captions");
  const base = "min-h-10 px-2.5 text-sm font-medium";

  return (
    <div className="flex flex-wrap items-center gap-1.5 border-b border-border px-4 py-2">
      <div role="radiogroup" aria-label={t("viewLabel")} className="flex overflow-hidden rounded-lg border border-border">
        {VIEWS.map((v) => (
          <button
            key={v}
            type="button"
            role="radio"
            aria-checked={prefs.view === v}
            onClick={() => onChange({ ...prefs, view: v })}
            className={`${base} ${prefs.view === v ? "bg-fg text-bg" : "bg-surface text-fg"}`}
          >
            {t(`view.${v}`)}
          </button>
        ))}
      </div>

      <div className="flex overflow-hidden rounded-lg border border-border" role="group" aria-label={t("sizeLabel")}>
        <button
          type="button"
          onClick={() => onChange({ ...prefs, size: Math.max(0, prefs.size - 1) })}
          disabled={prefs.size === 0}
          aria-label={t("smaller")}
          className={`${base} bg-surface disabled:opacity-40`}
        >
          {t("smallerShort")}
        </button>
        <button
          type="button"
          onClick={() => onChange({ ...prefs, size: Math.min(TEXT_SIZES.length - 1, prefs.size + 1) })}
          disabled={prefs.size === TEXT_SIZES.length - 1}
          aria-label={t("larger")}
          className={`${base} bg-surface text-base disabled:opacity-40`}
        >
          {t("largerShort")}
        </button>
      </div>

      <button
        type="button"
        aria-pressed={held}
        onClick={() => onHeldChange(!held)}
        className={`${base} rounded-lg border border-border ${held ? "bg-warn text-bg" : "bg-surface"}`}
      >
        {held ? t("holding") : t("hold")}
      </button>
    </div>
  );
}
