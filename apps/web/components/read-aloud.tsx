"use client";

import { useTranslations } from "next-intl";

interface ReadAloudProps {
  /** null: this browser has no speech synthesis at all. */
  supported: boolean;
  /** Name of the on-device voice for the caption language, or null if there is none. */
  voiceName: string | null;
  languageName: string;
  on: boolean;
  /** Microphone input: speech from the phone speaker would be picked up again. */
  usingMicrophone: boolean;
  onToggle: () => void;
}

/**
 * Read-aloud control. Hidden behind an explanation when this device has no on-device voice for
 * the caption language, so the user knows why the option is missing.
 */
export function ReadAloud({ supported, voiceName, languageName, on, usingMicrophone, onToggle }: ReadAloudProps) {
  const t = useTranslations("readAloud");

  if (!supported) return <p className="text-sm text-muted">{t("unsupported")}</p>;
  if (!voiceName) return <p className="text-sm text-muted">{t("noVoice", { language: languageName })}</p>;

  return (
    <div className="flex flex-col gap-1">
      <button
        type="button"
        role="switch"
        aria-checked={on}
        onClick={onToggle}
        className="flex min-h-11 items-center justify-between gap-3 rounded-lg border border-border bg-surface px-3 text-start"
      >
        <span className="flex flex-col">
          <span className="font-medium">{t("label")}</span>
          <span className="text-xs text-muted">{t("voice", { voice: voiceName })}</span>
        </span>
        <span
          aria-hidden
          className={`relative h-6 w-11 shrink-0 rounded-full transition-colors ${on ? "bg-ok" : "bg-surface-2"}`}
        >
          <span
            className={`absolute top-0.5 size-5 rounded-full bg-fg transition-[inset-inline-start] ${on ? "start-[1.375rem]" : "start-0.5"}`}
          />
        </span>
      </button>
      {on && usingMicrophone && <p className="text-xs text-warn">{t("earphones")}</p>}
    </div>
  );
}
