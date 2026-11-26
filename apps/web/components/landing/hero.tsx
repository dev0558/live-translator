"use client";

import Link from "next/link";
import { useTranslations } from "next-intl";
import { useMemo, useState } from "react";
import { Bub } from "@/components/guide/bub";
import { Tour, type TourStep } from "@/components/guide/tour";
import { AUTHOR } from "@/lib/site";
import { CaptionDemo } from "./caption-demo";

/**
 * Landing hero: Bub at rest saying hello in several languages, the headline, and the caption
 * demo. Also hosts the first-visit tour of the page; while it runs the resting Bub is hidden
 * so the walking one appears to have stepped out of the same spot.
 */
export function LandingHero() {
  const t = useTranslations("landing");
  const [run, setRun] = useState(0);
  const [touring, setTouring] = useState(false);

  const steps = useMemo<TourStep[]>(
    () => [
      { target: "[data-guide=bub-home]", place: "on", word: "cycle", wave: true, text: t("tour.hello") },
      { target: "[data-guide=demo]", text: t("tour.demo") },
      { target: "[data-guide=features]", text: t("tour.features") },
      { target: "[data-guide=pipeline]", text: t("tour.how") },
      { target: "[data-guide=team]", text: t("tour.team", { name: AUTHOR.name }) },
      { target: "[data-guide=launch]", text: t("tour.launch") },
    ],
    [t],
  );

  return (
    <section className="mx-auto grid max-w-6xl items-center gap-12 px-5 pt-10 pb-16 md:grid-cols-[1.05fr_1fr] md:pt-16 md:pb-24 lg:gap-16">
      <div className="flex flex-col items-start gap-6">
        <div className="flex items-center gap-3">
          <div data-guide="bub-home" className={touring ? "invisible" : ""}>
            <Bub size={76} word="cycle" />
          </div>
          <button
            type="button"
            onClick={() => setRun((n) => n + 1)}
            className="min-h-11 rounded-xl px-1 text-muted underline decoration-border underline-offset-4 hover:text-fg hover:decoration-fg"
          >
            {t("hero.meetBub")}
          </button>
        </div>
        <h1 className="max-w-[14ch] text-[2.75rem] leading-[1.04] font-semibold tracking-[-0.02em] text-balance sm:text-6xl">
          {t("hero.title")}
        </h1>
        <p className="max-w-[52ch] text-lg leading-relaxed text-muted">{t("hero.body")}</p>
        <div className="flex flex-wrap gap-3">
          <Link
            href="/start"
            data-guide="launch"
            className="flex min-h-14 items-center rounded-2xl bg-fg px-6 text-lg font-semibold text-bg"
          >
            {t("launch")}
          </Link>
          <a
            href="#how"
            className="flex min-h-14 items-center rounded-2xl border border-border px-6 text-lg font-semibold hover:bg-surface"
          >
            {t("hero.secondary")}
          </a>
        </div>
      </div>

      <div data-guide="demo">
        <CaptionDemo />
      </div>

      <Tour name="entry" steps={steps} autoStart runToken={run} home="[data-guide=bub-home]" onActiveChange={setTouring} />
    </section>
  );
}
