"use client";

import { useTranslations } from "next-intl";
import { Switch } from "./captions/display-controls";

interface ReadAloudProps {
  /** null: this browser has no speech synthesis at all. */
  supported: boolean;
  /** Name of the on-device voice for the caption language, or null if there is none. */
  voiceName: string | null;
  languageName: string;
  on: boolean;
  onToggle: () => void;
}

/**
 * Read-aloud control. Replaced by an explanation when this device has no on-device voice for
 * the caption language, so the user knows why the option is missing.
 */
export function ReadAloud({ supported, voiceName, languageName, on, onToggle }: ReadAloudProps) {
  const t = useTranslations("readAloud");

  if (!supported) return <p className="text-sm text-muted">{t("unsupported")}</p>;
  if (!voiceName) return <p className="text-sm text-muted">{t("noVoice", { language: languageName })}</p>;

  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      onClick={onToggle}
      className="flex min-h-12 items-center justify-between gap-4 text-start"
    >
      <span className="flex flex-col">
        <span className="font-semibold">{t("label")}</span>
        <span className="text-sm text-muted">{t("voice", { voice: voiceName })}</span>
      </span>
      <Switch on={on} />
    </button>
  );
}
