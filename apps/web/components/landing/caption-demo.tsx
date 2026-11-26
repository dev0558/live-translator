"use client";

import { useTranslations } from "next-intl";
import { useEffect, useMemo, useState } from "react";
import { CaptionText } from "@/components/captions/caption-text";

interface Line {
  lang: string;
  name: string;
  text: string;
  en: string;
}

/** Sample speech in several languages with the English captions a reader would see. */
const LINES: Line[] = [
  {
    lang: "es-ES",
    name: "Spanish",
    text: "Buenos días a todos. Hoy vamos a hablar sobre el cambio climático.",
    en: "Good morning, everyone. Today we're going to talk about climate change.",
  },
  {
    lang: "ar-AE",
    name: "Arabic",
    text: "مرحبا بكم جميعا. اليوم سنتحدث عن مستقبل الطاقة المتجددة في المنطقة.",
    en: "Welcome, everyone. Today we'll talk about the future of renewable energy in the region.",
  },
  {
    lang: "hi-IN",
    name: "Hindi",
    text: "आज हम जलवायु परिवर्तन के बारे में बात करेंगे।",
    en: "Today we will talk about climate change.",
  },
  {
    lang: "de-DE",
    name: "German",
    text: "Heute sprechen wir über künstliche Intelligenz in der Medizin.",
    en: "Today we're talking about artificial intelligence in medicine.",
  },
];

const TICK_MS = 90;
const HOLD_TICKS = 34;

/**
 * Hero illustration: the caption screen in miniature, playing a loop. The original speech
 * arrives word by word as a partial (slate, amber cursor), then the translation types in on
 * the amber "now" bar and the previous caption recedes, exactly as on the live screen.
 * With reduced motion it shows a still frame.
 */
export function CaptionDemo() {
  const t = useTranslations("landing.demo");
  const [item, setItem] = useState(0);
  const [tick, setTick] = useState(0);
  const [still, setStill] = useState(false);

  useEffect(() => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      setStill(true);
      setItem(1);
      return;
    }
    const id = setInterval(() => setTick((n) => n + 1), TICK_MS);
    return () => clearInterval(id);
  }, []);

  const line = LINES[item % LINES.length] as Line;
  const prev = LINES[(item + LINES.length - 1) % LINES.length] as Line;
  const srcWords = useMemo(() => line.text.split(" "), [line]);
  const enWords = useMemo(() => line.en.split(" "), [line]);

  // Timeline per caption: original words, a short beat, translation words, then a hold.
  const srcDone = srcWords.length * 2;
  const enStart = srcDone + 4;
  const enDone = enStart + enWords.length;
  useEffect(() => {
    if (!still && tick > enDone + HOLD_TICKS) {
      setTick(0);
      setItem((i) => i + 1);
    }
  }, [tick, enDone, still]);

  const shownSrc = still ? srcWords.length : Math.min(srcWords.length, Math.ceil(tick / 2));
  const srcFinal = still || tick >= srcDone;
  const shownEn = still ? enWords.length : Math.max(0, Math.min(enWords.length, tick - enStart));
  const detected = still || shownSrc > 2;

  return (
    <div
      aria-label={t("label")}
      role="img"
      className="flex flex-col overflow-hidden rounded-[1.75rem] border border-border bg-bg shadow-[0_30px_80px_rgb(6_9_16/0.55)]"
    >
      <div className="m-3 flex items-stretch rounded-2xl border border-border bg-surface p-0.5" aria-hidden>
        <div className="flex min-w-0 flex-1 flex-col px-3 py-1.5">
          <span className="truncate text-sm text-muted">{detected ? t("detected") : t("speaker")}</span>
          <span className="truncate text-lg leading-tight font-semibold">{detected ? line.name : t("auto")}</span>
        </div>
        <span className="flex items-center px-0.5 text-muted">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <path d="M5 12h14M13 6l6 6-6 6" />
          </svg>
        </span>
        <div className="flex min-w-0 flex-1 flex-col px-3 py-1.5">
          <span className="truncate text-sm text-muted">{t("captions")}</span>
          <span className="truncate text-lg leading-tight font-semibold">English</span>
        </div>
      </div>

      <div aria-hidden className="flex h-[22rem] flex-col justify-end gap-6 overflow-hidden px-4 pb-5 sm:h-[24rem]">
        <article className="border-s-[3px] border-transparent ps-4 opacity-55">
          <p className="mb-1 text-sm text-muted">{prev.name}</p>
          <CaptionText text={prev.en} lang="en" final emphasis="primary" sizeRem={1.3} />
          <CaptionText text={prev.text} lang={prev.lang} final emphasis="secondary" sizeRem={0.95} />
        </article>
        <article className="min-h-[9rem] border-s-[3px] border-accent ps-4">
          <p className="mb-1 text-sm text-muted">{line.name}</p>
          {shownEn > 0 && (
            <CaptionText
              text={enWords.slice(0, shownEn).join(" ")}
              lang="en"
              final={shownEn === enWords.length}
              emphasis="primary"
              sizeRem={1.3}
            />
          )}
          <CaptionText
            text={srcWords.slice(0, Math.max(1, shownSrc)).join(" ")}
            lang={line.lang}
            final={srcFinal}
            emphasis={shownEn > 0 ? "secondary" : "primary"}
            sizeRem={shownEn > 0 ? 0.95 : 1.3}
          />
        </article>
      </div>

      <div aria-hidden className="flex items-center gap-3 border-t border-border px-4 py-3">
        <span className="size-3 rounded-full bg-accent shadow-[0_0_12px_2px_rgb(255_178_62/0.55)]" />
        <span className="font-semibold">{t("live")}</span>
        <span className="ms-auto flex h-5 items-end gap-[3px]">
          {[0, 1, 2, 3, 4].map((i) => (
            <span
              key={i}
              className={`w-[4px] rounded-full ${i < (still ? 3 : 1 + ((tick + i) % 4)) ? "bg-fg" : "bg-surface-2"}`}
              style={{ height: `${40 + i * 15}%` }}
            />
          ))}
        </span>
      </div>
    </div>
  );
}
