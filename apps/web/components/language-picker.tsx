"use client";

import { useTranslations } from "next-intl";
import { type KeyboardEvent, useEffect, useId, useMemo, useRef, useState } from "react";
import { type LanguageOption, searchOptions } from "@/lib/languages";

export const AUTO = "auto";

interface LanguagePickerProps {
  /** Short label on the trigger ("Speaker", "Captions in"). */
  label: string;
  /** Dialog title. */
  title: string;
  value: string;
  options: readonly LanguageOption[];
  recent: readonly string[];
  allowAuto?: boolean;
  /** Shown instead of the chosen name on the trigger (the detected language while on auto-detect). */
  displayName?: string | undefined;
  onChange: (tag: string) => void;
}

/**
 * Searchable language picker. Uses a native modal <dialog>, which provides focus trapping,
 * Escape to close and an inert background without extra code. Full screen on phones.
 */
export function LanguagePicker({
  label,
  title,
  value,
  options,
  recent,
  allowAuto,
  displayName,
  onChange,
}: LanguagePickerProps) {
  const t = useTranslations("languages");
  const dialogRef = useRef<HTMLDialogElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const titleId = useId();
  const [query, setQuery] = useState("");

  const byTag = useMemo(() => new Map(options.map((o) => [o.tag, o])), [options]);
  const results = useMemo(() => searchOptions(options, query), [options, query]);
  const recentOptions = useMemo(
    () => recent.map((tag) => byTag.get(tag)).filter((o): o is LanguageOption => o !== undefined),
    [recent, byTag],
  );
  const current = value === AUTO ? null : byTag.get(value);
  const currentName = value === AUTO ? t("auto") : (current?.name ?? value);

  const open = () => {
    setQuery("");
    dialogRef.current?.showModal();
    searchRef.current?.focus();
  };
  const close = () => dialogRef.current?.close();
  const choose = (tag: string) => {
    onChange(tag);
    close();
  };

  // Close when the backdrop (the dialog element itself, outside its content) is clicked.
  useEffect(() => {
    const d = dialogRef.current;
    if (!d) return;
    const onClick = (e: MouseEvent) => {
      if (e.target === d) d.close();
    };
    d.addEventListener("click", onClick);
    return () => d.removeEventListener("click", onClick);
  }, []);

  const onSearchKey = (e: KeyboardEvent<HTMLInputElement>) => {
    // A search field's native Escape only clears its text; close the dialog on the first press.
    if (e.key === "Escape") {
      e.preventDefault();
      close();
      return;
    }
    if (e.key === "Enter" && results[0]) {
      e.preventDefault();
      choose(results[0].tag);
    }
  };

  const searching = query.trim() !== "";

  return (
    <>
      <button
        type="button"
        onClick={open}
        aria-haspopup="dialog"
        className="flex min-h-14 min-w-0 flex-1 flex-col items-start justify-center rounded-xl px-3 py-1.5 text-start hover:bg-surface-2"
      >
        <span className="w-full truncate text-sm text-muted">{label}</span>
        <span className="w-full truncate text-lg leading-tight font-semibold">{displayName ?? currentName}</span>
      </button>

      <dialog
        ref={dialogRef}
        aria-labelledby={titleId}
        className="m-0 h-dvh max-h-none w-full max-w-none flex-col bg-surface p-0 text-fg open:flex sm:m-auto sm:h-[80dvh] sm:max-w-md sm:rounded-[1.25rem] sm:border sm:border-border"
      >
        <div className="flex items-center gap-3 px-5 pt-5 pb-2">
          <h2 id={titleId} className="flex-1 text-xl font-semibold">
            {title}
          </h2>
          <button type="button" onClick={close} className="min-h-11 rounded-xl px-3 text-muted underline underline-offset-4">
            {t("close")}
          </button>
        </div>

        <div className="border-b border-border px-4 pt-2 pb-4">
          <input
            ref={searchRef}
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={onSearchKey}
            placeholder={t("search")}
            aria-label={t("search")}
            autoComplete="off"
            spellCheck={false}
            enterKeyHint="go"
            className="min-h-12 w-full rounded-xl border border-border bg-bg px-4 text-lg placeholder:text-muted"
          />
        </div>

        <div className="flex-1 overflow-y-auto overscroll-contain pb-6">
          {!searching && allowAuto && (
            <Section heading={null}>
              <Option selected={value === AUTO} onClick={() => choose(AUTO)} name={t("auto")} detail={t("autoHint")} />
            </Section>
          )}
          {!searching && recentOptions.length > 0 && (
            <Section heading={t("recent")}>
              {recentOptions.map((o) => (
                <LanguageRow key={`recent-${o.tag}`} option={o} selected={o.tag === value} onClick={() => choose(o.tag)} />
              ))}
            </Section>
          )}
          <Section heading={searching ? null : t("all", { count: options.length })}>
            {results.map((o) => (
              <LanguageRow key={o.tag} option={o} selected={o.tag === value} onClick={() => choose(o.tag)} />
            ))}
            {results.length === 0 && <p className="px-4 py-6 text-muted">{t("noResults", { query })}</p>}
          </Section>
        </div>
      </dialog>
    </>
  );
}

function Section({ heading, children }: { heading: string | null; children: React.ReactNode }) {
  return (
    <section className="pt-2">
      {heading && <h3 className="px-5 pt-3 pb-1 text-sm text-muted">{heading}</h3>}
      <ul>{children}</ul>
    </section>
  );
}

function LanguageRow({ option: o, selected, onClick }: { option: LanguageOption; selected: boolean; onClick: () => void }) {
  return (
    <Option
      selected={selected}
      onClick={onClick}
      name={o.name}
      detail={
        // A flex gap separates the name from the code regardless of the name's direction
        // (a logical margin on a right-to-left span lands on the wrong side).
        <span className="flex flex-wrap items-baseline gap-x-2">
          {o.endonym && (
            <bdi lang={o.tag} dir={o.endonymDir}>
              {o.endonym}
            </bdi>
          )}
          <span className="text-xs">{o.tag}</span>
        </span>
      }
    />
  );
}

function Option({
  selected,
  onClick,
  name,
  detail,
}: {
  selected: boolean;
  onClick: () => void;
  name: string;
  detail: React.ReactNode;
}) {
  return (
    <li>
      <button
        type="button"
        onClick={onClick}
        aria-pressed={selected}
        className={`flex min-h-14 w-full flex-col items-start justify-center border-s-[3px] px-5 py-2 text-start ${
          selected ? "border-accent bg-surface-2" : "border-transparent hover:bg-surface-2"
        }`}
      >
        <span className={`text-base ${selected ? "font-semibold" : ""}`}>{name}</span>
        <span className="text-sm text-muted">{detail}</span>
      </button>
    </li>
  );
}
