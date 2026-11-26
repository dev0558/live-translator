"use client";

import { isSameLanguage } from "@lt/shared/script";
import { useTranslations } from "next-intl";
import { memo, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { Caption, CaptionState } from "@/lib/captions";
import { TEXT_SIZES, type ViewMode } from "@/lib/storage/prefs";
import { CaptionText } from "./caption-text";

interface CaptionListProps {
  captions: CaptionState;
  view: ViewMode;
  size: number;
  /** Explicit hold from the toolbar; scrolling up also holds. */
  held: boolean;
  onHeldChange: (held: boolean) => void;
  languageName: (tag: string) => string;
  /** Shown before the first caption arrives. */
  emptyMessage: string;
}

/** Distance from the bottom (px) that still counts as "following live". */
const FOLLOW_SLACK = 64;

/**
 * Caption list with auto-scroll. Scrolling up (or the Hold toggle) stops following so earlier
 * captions can be read back; a "Jump to live" button shows how many captions arrived since.
 */
export function CaptionList({ captions, view, size, held, onHeldChange, languageName, emptyMessage }: CaptionListProps) {
  const t = useTranslations("captions");
  const listRef = useRef<HTMLDivElement>(null);
  const [atBottom, setAtBottom] = useState(true);
  const [unseen, setUnseen] = useState(0);
  const lastCount = useRef(0);
  const following = atBottom && !held;

  const primary = TEXT_SIZES[size] ?? TEXT_SIZES[2];
  const secondary = Math.max(1, primary * 0.7);

  // Follow new content, or count it while the reader is looking back.
  useLayoutEffect(() => {
    const el = listRef.current;
    const added = captions.order.length - lastCount.current;
    lastCount.current = captions.order.length;
    if (!el) return;
    if (following) el.scrollTop = el.scrollHeight;
    else if (added > 0) setUnseen((n) => n + added);
  }, [captions, following, view, size]);

  useEffect(() => {
    if (captions.order.length === 0) setUnseen(0);
  }, [captions.order.length]);

  const onScroll = useCallback(() => {
    const el = listRef.current;
    if (!el) return;
    const bottom = el.scrollTop + el.clientHeight >= el.scrollHeight - FOLLOW_SLACK;
    setAtBottom(bottom);
    if (bottom && !held) setUnseen(0);
  }, [held]);

  const jumpToLive = () => {
    const el = listRef.current;
    onHeldChange(false);
    setAtBottom(true);
    setUnseen(0);
    el?.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
  };

  if (captions.order.length === 0) {
    return (
      <div data-guide="captions" className="flex flex-1 flex-col justify-end px-5 pb-8">
        <p className="max-w-[22ch] text-2xl leading-snug text-muted sm:text-3xl">{emptyMessage}</p>
      </div>
    );
  }

  let previousLang: string | null = null;
  const lastId = captions.order[captions.order.length - 1];
  return (
    <div data-guide="captions" className="relative flex min-h-0 flex-1 flex-col">
      <div
        ref={listRef}
        onScroll={onScroll}
        role="log"
        aria-live="off"
        aria-label={t("listLabel")}
        tabIndex={0}
        className="flex-1 overflow-y-auto overscroll-contain px-3 pt-6 pb-4 focus-visible:outline-offset-[-2px] sm:px-5"
      >
        {captions.order.map((id) => {
          const c = captions.byId[id] as Caption;
          const showLang = c.lang !== null && c.lang !== previousLang;
          if (c.lang) previousLang = c.lang;
          return (
            <CaptionRow
              key={id}
              caption={c}
              view={view}
              primary={primary}
              secondary={secondary}
              langLabel={showLang && c.lang ? languageName(c.lang) : null}
              current={id === lastId}
            />
          );
        })}
      </div>

      {!following && (
        <button
          type="button"
          onClick={jumpToLive}
          className="absolute bottom-4 left-1/2 z-10 min-h-12 -translate-x-1/2 rounded-full bg-accent px-5 font-semibold text-bg shadow-[0_8px_24px_rgb(6_9_16/0.6)]"
        >
          {unseen > 0 ? t("jumpWithCount", { count: unseen }) : t("jumpToLive")}
        </button>
      )}
    </div>
  );
}

interface RowProps {
  caption: Caption;
  view: ViewMode;
  primary: number;
  secondary: number;
  langLabel: string | null;
  /** The newest caption: full brightness on the amber "now" bar. Older ones recede. */
  current: boolean;
}

const CaptionRow = memo(function CaptionRow({ caption: c, view, primary, secondary, langLabel, current }: RowProps) {
  const hasTranslation = c.translation !== null && c.translation.text !== "" && !isSameLanguage(c.lang, c.translation.lang);

  const original = (emphasis: "primary" | "secondary") => (
    <CaptionText
      text={c.text}
      lang={c.lang}
      final={c.final}
      emphasis={emphasis}
      sizeRem={emphasis === "primary" ? primary : secondary}
    />
  );
  const translation = () =>
    c.translation && (
      <CaptionText text={c.translation.text} lang={c.translation.lang} final={c.final} emphasis="primary" sizeRem={primary} />
    );

  let body;
  if (view === "original" || !hasTranslation) {
    body = original("primary");
  } else if (view === "translation") {
    body = translation();
  } else {
    // Portrait: translation first, original smaller underneath.
    // Wide screens: side by side, original on the start side.
    body = (
      <div className="flex flex-col gap-2 md:grid md:grid-cols-2 md:items-start md:gap-10">
        <div className="order-2 md:order-1">{original("secondary")}</div>
        <div className="order-1 md:order-2">{translation()}</div>
      </div>
    );
  }

  return (
    <article
      data-current={current || undefined}
      className={`mb-7 border-s-[3px] ps-4 transition-[opacity,border-color] duration-500 sm:ps-5 ${
        current ? "border-accent opacity-100" : "border-transparent opacity-55"
      }`}
    >
      {langLabel && (
        <p data-lang-label className="mb-1.5 text-sm text-muted">
          <bdi>{langLabel}</bdi>
        </p>
      )}
      {body}
    </article>
  );
});
