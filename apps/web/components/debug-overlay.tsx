"use client";

import { useTranslations } from "next-intl";
import type { SocketStats } from "@/lib/ws/client";

export interface DebugSnapshot {
  route: string;
  sessionId: string;
  stats: {
    partialP50: number | null;
    partialP95: number | null;
    finalP50: number | null;
    finalP95: number | null;
    lastFinal: number | null;
    rttMs: number | null;
    framesSent: number;
    framesDropped: number;
    kbPerSecond: number;
    reconnects: number;
  };
  audioSeconds: number;
}

export function snapshotStats(s: SocketStats, kbPerSecond: number): DebugSnapshot["stats"] {
  return {
    partialP50: s.partialLatency.percentile(50),
    partialP95: s.partialLatency.percentile(95),
    finalP50: s.finalLatency.percentile(50),
    finalP95: s.finalLatency.percentile(95),
    lastFinal: s.finalLatency.last,
    rttMs: s.rttMs,
    framesSent: s.framesSent,
    framesDropped: s.framesDropped,
    kbPerSecond,
    reconnects: s.reconnects,
  };
}

/** Latency target from the requirements: speech to translated caption under 2 s. */
const TARGET_MS = 2000;

export function DebugOverlay({ data, onClose }: { data: DebugSnapshot; onClose: () => void }) {
  const t = useTranslations("debug");
  const ms = (v: number | null) => (v === null ? t("dash") : t("ms", { value: Math.round(v) }));
  const pair = (a: number | null, b: number | null) =>
    a === null || b === null ? t("dash") : t("pair", { a: Math.round(a), b: Math.round(b) });
  const s = data.stats;
  const over = (v: number | null) => (v !== null && v > TARGET_MS ? "text-danger" : "");

  const rows: [string, string, string?][] = [
    [t("route"), data.route || t("dash")],
    [t("session"), data.sessionId || t("dash")],
    [t("partialLatency"), pair(s.partialP50, s.partialP95), over(s.partialP95)],
    [t("finalLatency"), pair(s.finalP50, s.finalP95), over(s.finalP95)],
    [t("lastFinal"), ms(s.lastFinal), over(s.lastFinal)],
    [t("rtt"), ms(s.rttMs)],
    [t("framesSent"), String(s.framesSent)],
    [t("framesDropped"), String(s.framesDropped), s.framesDropped > 0 ? "text-warn" : ""],
    [t("kbps"), t("kbpsValue", { value: s.kbPerSecond.toFixed(1) })],
    [t("reconnects"), String(s.reconnects)],
    [t("audioSeconds"), t("seconds", { value: data.audioSeconds.toFixed(0) })],
  ];

  return (
    <aside
      aria-label={t("title")}
      // Phones: in the layout flow above the controls, so it never covers Pause and Stop.
      // Wider screens: floats top right, clear of the captions' reading column and the footer.
      className="mx-3 mb-2 max-h-[35dvh] overflow-y-auto rounded-xl border border-border bg-surface/95 p-4 text-sm sm:fixed sm:top-16 sm:right-3 sm:z-20 sm:m-0 sm:max-h-[60dvh] sm:w-96 sm:shadow-lg sm:backdrop-blur"
    >
      <div className="mb-2 flex items-center justify-between">
        <h2 className="font-semibold">{t("title")}</h2>
        <button type="button" onClick={onClose} className="min-h-9 rounded-md px-3 text-muted underline">
          {t("close")}
        </button>
      </div>
      <dl className="grid grid-cols-[1fr_auto] gap-x-4 gap-y-1">
        {rows.map(([label, value, cls]) => (
          <div key={label} className="contents">
            <dt className="text-muted">{label}</dt>
            <dd className={`text-end font-mono tabular-nums ${cls ?? ""}`}>{value}</dd>
          </div>
        ))}
      </dl>
    </aside>
  );
}
