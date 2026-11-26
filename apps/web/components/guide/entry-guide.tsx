"use client";

import { useTranslations } from "next-intl";
import { AUTHOR } from "@/lib/site";

/** "Made by" credit with LinkedIn and GitHub, under the launch button. */
export function Credits() {
  const t = useTranslations("guide");
  const link =
    "flex min-h-11 items-center gap-2 rounded-xl border border-border px-3.5 font-semibold hover:bg-surface";
  return (
    <footer
      data-guide="credits"
      className="mt-2 flex flex-wrap items-center justify-between gap-x-4 gap-y-3 border-t border-border pt-6"
    >
      <p className="text-muted">
        {t.rich("madeBy", { name: () => <span className="font-semibold text-fg">{AUTHOR.name}</span> })}
      </p>
      <div className="flex gap-2">
        <a href={AUTHOR.linkedin} target="_blank" rel="noopener noreferrer" className={link}>
          <LinkedInIcon />
          LinkedIn
        </a>
        <a href={AUTHOR.github} target="_blank" rel="noopener noreferrer" className={link}>
          <GitHubIcon />
          GitHub
        </a>
      </div>
    </footer>
  );
}

export function LinkedInIcon() {
  return (
    <svg aria-hidden width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <rect x="3" y="3" width="18" height="18" rx="4" />
      <path d="M8 10.5V16.5M8 7.5v.01M12 16.5v-3.5a2.5 2.5 0 0 1 5 0v3.5M12 10.5v6" />
    </svg>
  );
}

export function GitHubIcon() {
  return (
    <svg aria-hidden width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <path d="M9 19c-4.3 1.4-4.3-2.5-6-3m12 5v-3.5c0-1 .1-1.4-.5-2 2.8-.3 5.5-1.4 5.5-6a4.6 4.6 0 0 0-1.3-3.2 4.2 4.2 0 0 0-.1-3.2s-1.1-.3-3.5 1.3a12.3 12.3 0 0 0-6.2 0C6.5 2.8 5.4 3.1 5.4 3.1a4.2 4.2 0 0 0-.1 3.2A4.6 4.6 0 0 0 4 9.5c0 4.6 2.7 5.7 5.5 6-.6.6-.6 1.2-.5 2V21" />
    </svg>
  );
}
