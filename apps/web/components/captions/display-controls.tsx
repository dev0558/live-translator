"use client";

import { useTranslations } from "next-intl";
import { type ReactNode, useEffect, useId, useRef } from "react";
import { type DisplayPrefs, TEXT_SIZES, type ViewMode } from "@/lib/storage/prefs";

interface DisplaySheetProps {
  prefs: DisplayPrefs;
  onChange: (prefs: DisplayPrefs) => void;
  held: boolean;
  onHeldChange: (held: boolean) => void;
  /** Extra sections (read aloud, transcript, connection details) supplied by the session. */
  children?: ReactNode;
}

const VIEWS: ViewMode[] = ["translation", "both", "original"];

/**
 * Everything that changes how captions look, kept off the reading screen. A native modal
 * <dialog> gives focus trapping, Escape and an inert background; it is a bottom sheet on phones.
 */
export function DisplaySheet({ prefs, onChange, held, onHeldChange, children }: DisplaySheetProps) {
  const t = useTranslations("captions");
  const tl = useTranslations("live");
  const dialogRef = useRef<HTMLDialogElement>(null);
  const titleId = useId();

  useEffect(() => {
    const d = dialogRef.current;
    if (!d) return;
    const onClick = (e: MouseEvent) => {
      if (e.target === d) d.close();
    };
    d.addEventListener("click", onClick);
    return () => d.removeEventListener("click", onClick);
  }, []);

  const sizeIndex = prefs.size;
  const step =
    "flex min-h-12 min-w-12 items-center justify-center rounded-xl bg-surface-2 font-semibold disabled:opacity-35";

  return (
    <>
      <button
        type="button"
        onClick={() => dialogRef.current?.showModal()}
        aria-haspopup="dialog"
        data-guide="display"
        className="flex min-h-14 shrink-0 items-center gap-2 rounded-2xl border border-border bg-surface px-3.5 font-semibold"
      >
        <SlidersIcon />
        <span className="max-sm:sr-only">{tl("display")}</span>
      </button>

      <dialog ref={dialogRef} aria-labelledby={titleId} className="sheet border border-border bg-surface p-0 text-fg">
        <div className="flex items-center gap-3 px-5 pt-5 pb-2">
          <h2 id={titleId} className="flex-1 text-xl font-semibold">
            {tl("display")}
          </h2>
          <button
            type="button"
            onClick={() => dialogRef.current?.close()}
            className="min-h-11 rounded-xl px-3 text-muted underline underline-offset-4"
          >
            {tl("done")}
          </button>
        </div>

        <div className="flex flex-col gap-6 overflow-y-auto px-5 pt-3 pb-6">
          <Field label={t("viewLabel")}>
            <div role="radiogroup" aria-label={t("viewLabel")} className="grid grid-cols-3 gap-1 rounded-2xl bg-bg p-1">
              {VIEWS.map((v) => (
                <button
                  key={v}
                  type="button"
                  role="radio"
                  aria-checked={prefs.view === v}
                  onClick={() => onChange({ ...prefs, view: v })}
                  className={`min-h-11 rounded-xl px-2 font-semibold transition-colors ${
                    prefs.view === v ? "bg-fg text-bg" : "text-muted hover:text-fg"
                  }`}
                >
                  {t(`view.${v}`)}
                </button>
              ))}
            </div>
          </Field>

          <Field label={t("sizeLabel")}>
            <div role="group" aria-label={t("sizeLabel")} className="flex items-center gap-3">
              <button
                type="button"
                onClick={() => onChange({ ...prefs, size: Math.max(0, sizeIndex - 1) })}
                disabled={sizeIndex === 0}
                aria-label={t("smaller")}
                className={`${step} text-sm`}
              >
                A
              </button>
              <div className="flex flex-1 items-end justify-center gap-1.5" aria-hidden>
                {TEXT_SIZES.map((_, i) => (
                  <span
                    key={i}
                    className={`w-2 rounded-full ${i <= sizeIndex ? "bg-fg" : "bg-surface-2"}`}
                    style={{ height: `${0.5 + i * 0.3}rem` }}
                  />
                ))}
              </div>
              <button
                type="button"
                onClick={() =>
                  onChange({
                    ...prefs,
                    size: Math.min(TEXT_SIZES.length - 1, sizeIndex + 1),
                  })
                }
                disabled={sizeIndex === TEXT_SIZES.length - 1}
                aria-label={t("larger")}
                className={`${step} text-xl`}
              >
                A
              </button>
            </div>
          </Field>

          <button
            type="button"
            role="switch"
            aria-checked={held}
            onClick={() => onHeldChange(!held)}
            className="flex min-h-12 items-center justify-between gap-4 text-start"
          >
            <span className="flex flex-col">
              <span className="font-semibold">{t("hold")}</span>
              <span className="text-sm text-muted">{t("holdHint")}</span>
            </span>
            <Switch on={held} />
          </button>

          {children}
        </div>
      </dialog>
    </>
  );
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-2">
      <span aria-hidden className="text-sm text-muted">
        {label}
      </span>
      {children}
    </div>
  );
}

/** Visual part of a switch; the button around it carries role="switch" and aria-checked. */
export function Switch({ on }: { on: boolean }) {
  return (
    <span
      aria-hidden
      className={`relative h-7 w-12 shrink-0 rounded-full transition-colors ${on ? "bg-accent" : "bg-surface-2"}`}
    >
      <span
        className={`absolute top-1 size-5 rounded-full transition-[inset-inline-start] ${
          on ? "start-6 bg-bg" : "start-1 bg-fg"
        }`}
      />
    </span>
  );
}

function SlidersIcon() {
  return (
    <svg
      aria-hidden
      width="22"
      height="22"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
    >
      <path d="M4 7h10M18 7h2M4 17h4M12 17h8" />
      <circle cx="16" cy="7" r="2" />
      <circle cx="10" cy="17" r="2" />
    </svg>
  );
}
