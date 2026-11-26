import Link from "next/link";
import { getTranslations } from "next-intl/server";
import type { ReactNode } from "react";
import { Bub } from "@/components/guide/bub";
import { GitHubIcon, LinkedInIcon } from "@/components/guide/entry-guide";
import { LandingHero } from "@/components/landing/hero";
import { AUTHOR } from "@/lib/site";

const NAV = ["about", "features", "how", "why", "access", "team"] as const;
const FEATURES = ["detect", "read", "both", "aloud", "private", "save"] as const;
const STEPS = ["launch", "choose", "point", "read"] as const;
const WHY = ["booth", "phone", "room", "server"] as const;
const STATS = ["hear", "read", "delay", "third"] as const;

export default async function LandingPage() {
  const t = await getTranslations("landing");
  const year = new Date().getFullYear();

  return (
    <>
      <nav className="sticky top-0 z-30 border-b border-border/70 bg-bg/85 backdrop-blur-md">
        <div className="mx-auto flex h-16 max-w-6xl items-center gap-6 px-5">
          <Link href="/" className="me-auto flex items-center gap-2.5 rounded-xl font-semibold">
            <Bub size={34} />
            {t("name")}
          </Link>
          <ul className="hidden items-center gap-6 md:flex">
            {NAV.map((id) => (
              <li key={id}>
                <a href={`#${id}`} className="text-muted hover:text-fg">
                  {t(`nav.${id}`)}
                </a>
              </li>
            ))}
          </ul>
          <Link href="/start" className="flex min-h-10 items-center rounded-xl bg-fg px-4 font-semibold text-bg">
            {t("launch")}
          </Link>
        </div>
      </nav>

      <main>
        <LandingHero />

        <div className="border-y border-border">
          <dl className="mx-auto grid max-w-6xl grid-cols-2 md:grid-cols-4">
            {STATS.map((id, i) => (
              <div
                key={id}
                className={`flex flex-col gap-1 px-5 py-7 ${i % 2 === 1 ? "border-s border-border" : ""} ${
                  i >= 2 ? "border-t border-border md:border-t-0" : ""
                } ${i === 2 ? "md:border-s" : ""}`}
              >
                <dt className="order-2 text-muted">{t(`stats.${id}.label`)}</dt>
                <dd className="order-1 text-4xl font-semibold tracking-tight">{t(`stats.${id}.value`)}</dd>
              </div>
            ))}
          </dl>
        </div>

        <Section id="about" title={t("about.title")}>
          <div className="grid gap-10 md:grid-cols-[1fr_1fr] md:items-start">
            <div className="flex max-w-[60ch] flex-col gap-4 text-lg leading-relaxed text-muted">
              <p>{t("about.p1")}</p>
              <p>{t("about.p2")}</p>
              <p className="text-fg">{t("about.p3")}</p>
            </div>
            <figure className="overflow-hidden rounded-2xl border border-border bg-surface">
              <figcaption className="flex items-center gap-2 border-b border-border px-4 py-3 text-sm text-muted">
                <FileIcon />
                {t("about.file")}
              </figcaption>
              <pre className="overflow-x-auto px-4 py-4 font-mono text-[0.8rem] leading-relaxed whitespace-pre-wrap text-fg/90">
                {t("about.transcript")}
              </pre>
            </figure>
          </div>
        </Section>

        <Section id="features" title={t("features.title")} guide="features">
          <ul className="grid gap-x-10 gap-y-10 sm:grid-cols-2 lg:grid-cols-3">
            {FEATURES.map((id) => (
              <li key={id} className="flex flex-col gap-2 border-t border-border pt-5">
                <span className="text-accent">{FEATURE_ICONS[id]}</span>
                <h3 className="text-xl font-semibold">{t(`features.${id}.title`)}</h3>
                <p className="leading-relaxed text-muted">{t(`features.${id}.body`)}</p>
              </li>
            ))}
          </ul>
        </Section>

        <Section id="how" title={t("how.title")}>
          <ol className="grid gap-8 sm:grid-cols-2 lg:grid-cols-4">
            {STEPS.map((id, i) => (
              <li key={id} className="flex flex-col gap-2">
                <span
                  aria-hidden
                  className="flex size-10 items-center justify-center rounded-full border border-border text-lg font-semibold"
                >
                  {i + 1}
                </span>
                <h3 className="mt-2 text-xl font-semibold">{t(`how.${id}.title`)}</h3>
                <p className="leading-relaxed text-muted">{t(`how.${id}.body`)}</p>
              </li>
            ))}
          </ol>

          <figure data-guide="pipeline" className="mt-14 flex flex-col gap-3">
            <div className="flex flex-col items-stretch gap-2 md:flex-row md:items-center">
              <PipeBox>{t("how.pipe.mic")}</PipeBox>
              <PipeArrow />
              <div className="relative flex flex-col items-stretch gap-2 rounded-2xl border border-dashed border-border p-3 pt-8 md:flex-[2] md:flex-row md:items-center">
                <span className="absolute top-2.5 left-4 text-sm text-muted">{t("how.pipe.server")}</span>
                <PipeBox>{t("how.pipe.stt")}</PipeBox>
                <PipeArrow />
                <PipeBox>{t("how.pipe.mt")}</PipeBox>
              </div>
              <PipeArrow />
              <PipeBox accent>{t("how.pipe.screen")}</PipeBox>
            </div>
            <figcaption className="text-muted">{t("how.pipe.note")}</figcaption>
          </figure>
        </Section>

        <Section id="why" title={t("why.title")}>
          <ul className="grid gap-x-12 gap-y-8 md:grid-cols-2">
            {WHY.map((id) => (
              <li key={id} className="flex flex-col gap-2">
                <h3 className="text-xl font-semibold">{t(`why.${id}.title`)}</h3>
                <p className="max-w-[52ch] leading-relaxed text-muted">{t(`why.${id}.body`)}</p>
              </li>
            ))}
          </ul>
        </Section>

        <Section id="access" title={t("access.title")}>
          <div className="flex flex-col items-start gap-5 rounded-3xl border border-border bg-surface p-7 md:flex-row md:items-center md:justify-between md:p-10">
            <div className="flex max-w-[52ch] flex-col gap-2">
              <h3 className="text-2xl font-semibold">{t("access.heading")}</h3>
              <p className="leading-relaxed text-muted">{t("access.body")}</p>
            </div>
            <Link
              href="/start"
              className="flex min-h-14 shrink-0 items-center rounded-2xl bg-fg px-6 text-lg font-semibold text-bg"
            >
              {t("launch")}
            </Link>
          </div>
        </Section>

        <Section id="team" title={t("team.title")}>
          <div className="grid gap-5 md:grid-cols-2">
            <article data-guide="team" className="flex gap-5 rounded-3xl border border-border bg-surface p-6">
              <span
                aria-hidden
                className="flex size-16 shrink-0 items-center justify-center rounded-full bg-fg text-xl font-semibold text-bg"
              >
                BD
              </span>
              <div className="flex flex-col gap-1.5">
                <h3 className="text-xl font-semibold">{AUTHOR.name}</h3>
                <p className="text-accent">{t("team.me.role")}</p>
                <p className="leading-relaxed text-muted">{t("team.me.body")}</p>
                <div className="mt-2 flex flex-wrap gap-2">
                  <SocialLink href={AUTHOR.linkedin} icon={<LinkedInIcon />} label="LinkedIn" />
                  <SocialLink href={AUTHOR.github} icon={<GitHubIcon />} label="GitHub" />
                </div>
              </div>
            </article>
            <article className="flex gap-5 rounded-3xl border border-border bg-surface p-6">
              <span aria-hidden className="flex size-16 shrink-0 items-center justify-center">
                <Bub size={60} />
              </span>
              <div className="flex flex-col gap-1.5">
                <h3 className="text-xl font-semibold">{t("team.bub.name")}</h3>
                <p className="text-accent">{t("team.bub.role")}</p>
                <p className="leading-relaxed text-muted">{t("team.bub.body")}</p>
              </div>
            </article>
          </div>
        </Section>

        <section className="border-t border-border">
          <div className="mx-auto flex max-w-3xl flex-col items-center gap-5 px-5 py-20 text-center md:py-28">
            <h2 className="text-4xl font-semibold tracking-tight text-balance md:text-5xl">{t("cta.title")}</h2>
            <p className="max-w-[48ch] text-lg leading-relaxed text-muted">{t("cta.body")}</p>
            <Link href="/start" className="mt-2 flex min-h-14 items-center rounded-2xl bg-fg px-7 text-lg font-semibold text-bg">
              {t("launch")}
            </Link>
          </div>
        </section>
      </main>

      <footer className="border-t border-border">
        <div className="mx-auto flex max-w-6xl flex-col gap-5 px-5 py-8 md:flex-row md:items-center">
          <p className="flex items-center gap-3 text-muted md:me-auto">
            <Bub size={28} />
            {t("footer", { year, name: AUTHOR.name })}
          </p>
          <ul className="flex flex-wrap gap-x-5 gap-y-2">
            {NAV.map((id) => (
              <li key={id}>
                <a href={`#${id}`} className="text-muted hover:text-fg">
                  {t(`nav.${id}`)}
                </a>
              </li>
            ))}
            <li>
              <a href={AUTHOR.linkedin} target="_blank" rel="noopener noreferrer" className="text-muted hover:text-fg">
                LinkedIn
              </a>
            </li>
            <li>
              <a href={AUTHOR.github} target="_blank" rel="noopener noreferrer" className="text-muted hover:text-fg">
                GitHub
              </a>
            </li>
          </ul>
        </div>
      </footer>
    </>
  );
}

function Section({ id, title, guide, children }: { id: string; title: string; guide?: string; children: ReactNode }) {
  return (
    <section id={id} className="scroll-mt-16 border-t border-border">
      <div className="mx-auto flex max-w-6xl flex-col gap-10 px-5 py-16 md:py-24">
        <h2 data-guide={guide} className="text-3xl font-semibold tracking-tight md:text-4xl">
          {title}
        </h2>
        {children}
      </div>
    </section>
  );
}

function PipeBox({ children, accent }: { children: ReactNode; accent?: boolean }) {
  return (
    <div
      className={`flex min-h-16 flex-1 items-center justify-center rounded-xl px-4 py-3 text-center font-semibold ${
        accent ? "border-2 border-accent bg-surface" : "border border-border bg-surface"
      }`}
    >
      {children}
    </div>
  );
}

function PipeArrow() {
  return (
    <span aria-hidden className="flex justify-center text-muted md:rotate-0">
      <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="rotate-90 md:rotate-0">
        <path d="M5 12h14M13 6l6 6-6 6" />
      </svg>
    </span>
  );
}

function SocialLink({ href, icon, label }: { href: string; icon: ReactNode; label: string }) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      className="flex min-h-11 items-center gap-2 rounded-xl border border-border px-3.5 font-semibold hover:bg-surface-2"
    >
      {icon}
      {label}
    </a>
  );
}

const icon = (d: ReactNode) => (
  <svg aria-hidden width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
    {d}
  </svg>
);

const FEATURE_ICONS: Record<(typeof FEATURES)[number], ReactNode> = {
  detect: icon(
    <>
      <path d="M2 12h2M6 8v8M10 5v14M14 9v6M18 7v10M22 12h-2" />
    </>,
  ),
  read: icon(
    <>
      <path d="M4 5h9M8.5 3v2M6 5c0 4 3 7 6 8M11 5c-.5 3.5-3 6.5-6.5 8" />
      <path d="M13 21l4-10 4 10M14.5 17.5h5" />
    </>,
  ),
  both: icon(
    <>
      <rect x="3" y="4" width="8" height="16" rx="2" />
      <rect x="13" y="4" width="8" height="16" rx="2" />
    </>,
  ),
  aloud: icon(
    <>
      <path d="M4 10v4h3l5 4V6L7 10H4z" />
      <path d="M16 9a4 4 0 0 1 0 6M18.5 6.5a7.5 7.5 0 0 1 0 11" />
    </>,
  ),
  private: icon(
    <>
      <rect x="5" y="10" width="14" height="10" rx="2" />
      <path d="M8 10V7a4 4 0 0 1 8 0v3" />
    </>,
  ),
  save: icon(
    <>
      <path d="M12 3v12M7 10l5 5 5-5" />
      <path d="M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2" />
    </>,
  ),
};

function FileIcon() {
  return (
    <svg aria-hidden width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z" />
      <path d="M14 3v5h5M9 13h6M9 17h4" />
    </svg>
  );
}
