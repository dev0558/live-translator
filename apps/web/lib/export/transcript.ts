import { isSameLanguage } from "@lt/shared/script";
import type { Caption, CaptionState } from "../captions";

export interface TranscriptMeta {
  /** Wall-clock start of the session (ms since epoch). */
  startedAt: number;
  source: string;
  target: string;
  /** Display name for a BCP-47 tag in the UI language. */
  languageName: (tag: string) => string;
  /** Label used for an auto-detected source. */
  autoLabel: string;
  labels: { title: string; date: string; speaker: string; captions: string; count: string; translation: string };
}

/** Final captions in order. Unfinished partials are left out of exports. */
export function finalCaptions(state: CaptionState): Caption[] {
  return state.order.map((id) => state.byId[id]).filter((c): c is Caption => c !== undefined && c.final);
}

/** Offset from the session start as HH:MM:SS. */
export function offsetStamp(at: number, startedAt: number): string {
  const total = Math.max(0, Math.floor((at - startedAt) / 1000));
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${pad(Math.floor(total / 3600))}:${pad(Math.floor((total % 3600) / 60))}:${pad(total % 60)}`;
}

function localDateTime(ms: number): string {
  const d = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function languageLabel(tag: string | null, meta: TranscriptMeta): string {
  return tag ? `${meta.languageName(tag)} (${tag})` : "?";
}

function translationOf(c: Caption): Caption["translation"] {
  return c.translation && c.translation.text !== "" && !isSameLanguage(c.lang, c.translation.lang) ? c.translation : null;
}

function header(meta: TranscriptMeta, count: number) {
  return {
    date: localDateTime(meta.startedAt),
    speaker: meta.source === "auto" ? meta.autoLabel : languageLabel(meta.source, meta),
    captions: languageLabel(meta.target, meta),
    count: String(count),
  };
}

export function toText(state: CaptionState, meta: TranscriptMeta): string {
  const captions = finalCaptions(state);
  const h = header(meta, captions.length);
  const L = meta.labels;
  const lines = [
    L.title,
    `${L.date}: ${h.date}`,
    `${L.speaker}: ${h.speaker}`,
    `${L.captions}: ${h.captions}`,
    `${L.count}: ${h.count}`,
    "",
  ];
  for (const c of captions) {
    lines.push(`[${offsetStamp(c.firstSeenAt, meta.startedAt)}] ${languageLabel(c.lang, meta)}`);
    lines.push(c.text);
    const tr = translationOf(c);
    if (tr) lines.push(`${meta.languageName(tr.lang)}: ${tr.text}`);
    lines.push("");
  }
  return lines.join("\n");
}

/**
 * Escape recognized text for Markdown. Speech output is untrusted: it must not become HTML,
 * links, headings or list markers in a Markdown viewer.
 */
export function escapeMarkdown(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/[\\`*_{}[\]()#+!|~-]/g, "\\$&")
    .replace(/^(\s*)(\d+)\./gm, "$1$2\\.")
    .replace(/\r?\n/g, "  \n");
}

export function toMarkdown(state: CaptionState, meta: TranscriptMeta): string {
  const captions = finalCaptions(state);
  const h = header(meta, captions.length);
  const L = meta.labels;
  const e = escapeMarkdown;
  const lines = [
    `# ${e(L.title)}`,
    "",
    `| | |`,
    `|---|---|`,
    `| ${e(L.date)} | ${e(h.date)} |`,
    `| ${e(L.speaker)} | ${e(h.speaker)} |`,
    `| ${e(L.captions)} | ${e(h.captions)} |`,
    `| ${e(L.count)} | ${e(h.count)} |`,
    "",
  ];
  for (const c of captions) {
    lines.push(`### ${offsetStamp(c.firstSeenAt, meta.startedAt)} - ${e(languageLabel(c.lang, meta))}`, "");
    lines.push(e(c.text), "");
    const tr = translationOf(c);
    if (tr) lines.push(`**${e(meta.languageName(tr.lang))}:** ${e(tr.text)}`, "");
  }
  return lines.join("\n");
}

export function exportFilename(startedAt: number, ext: "txt" | "md"): string {
  return `transcript-${localDateTime(startedAt).replace(/[: ]/g, "-")}.${ext}`;
}

/** Trigger a download of text content (UTF-8 with BOM so Windows editors detect the encoding). */
export function downloadText(content: string, filename: string, type: string): void {
  const blob = new Blob(["﻿", content], { type: `${type};charset=utf-8` });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
