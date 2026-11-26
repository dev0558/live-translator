"use client";

import { decodeFrame, encodeWav, PcmRingBuffer, TARGET_SAMPLE_RATE, toDbfs } from "@lt/shared/audio";
import { useTranslations } from "next-intl";
import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { type CaptureInfo, MicCapture } from "@/lib/audio/capture";
import { CaptureError, type CaptureErrorCode } from "@/lib/audio/source";
import { ScreenWakeLock, type WakeLockStatus } from "@/lib/wake-lock";
import { LevelMeter } from "./level-meter";

const PEAK_HOLD_MS = 1500;
const STATS_INTERVAL_MS = 250;
const RING_SECONDS = 10;

interface Stats {
  chunks: number;
  lastSeq: number | null;
  bytesPerSecond: number;
  chunkIntervalMs: number | null;
}

const EMPTY_STATS: Stats = { chunks: 0, lastSeq: null, bytesPerSecond: 0, chunkIntervalMs: null };

export function AudioCheck() {
  const t = useTranslations("audioCheck");
  const te = useTranslations("errors");

  const [status, setStatus] = useState<"idle" | "starting" | "running">("idle");
  const [error, setError] = useState<CaptureErrorCode | null>(null);
  const [paused, setPaused] = useState(false);
  const [options, setOptions] = useState({ noiseSuppression: false, autoGainControl: true });
  const [info, setInfo] = useState<CaptureInfo | null>(null);
  const [wake, setWake] = useState<WakeLockStatus>("inactive");
  const [level, setLevel] = useState({ db: -100, peakDb: -100 });
  const [stats, setStats] = useState<Stats>(EMPTY_STATS);

  const captureRef = useRef<MicCapture | null>(null);
  const wakeRef = useRef<ScreenWakeLock | null>(null);
  const ringRef = useRef(new PcmRingBuffer(TARGET_SAMPLE_RATE * RING_SECONDS));
  const holdRef = useRef({ db: -100, at: 0 });
  const tally = useRef({ chunks: 0, lastSeq: null as number | null, window: [] as [number, number][], lastAt: 0, ema: 0 });

  const getWake = () => (wakeRef.current ??= new ScreenWakeLock(setWake));

  const onChunk = useCallback((chunk: { seq: number; data: ArrayBuffer }) => {
    ringRef.current.push(decodeFrame(chunk.data).pcm);
    const now = performance.now();
    const s = tally.current;
    s.chunks += 1;
    s.lastSeq = chunk.seq;
    s.window.push([now, chunk.data.byteLength]);
    if (s.lastAt) s.ema = s.ema ? s.ema * 0.9 + (now - s.lastAt) * 0.1 : now - s.lastAt;
    s.lastAt = now;
  }, []);

  const onLevel = useCallback(({ rms, peak }: { rms: number; peak: number }) => {
    const now = Date.now();
    const peakDb = toDbfs(peak);
    const hold = holdRef.current;
    if (peakDb >= hold.db || now - hold.at > PEAK_HOLD_MS) holdRef.current = { db: peakDb, at: now };
    setLevel({ db: toDbfs(rms), peakDb: holdRef.current.db });
  }, []);

  // Refresh pipeline stats a few times per second instead of on every chunk.
  useEffect(() => {
    if (status !== "running") return;
    const id = setInterval(() => {
      const s = tally.current;
      const cutoff = performance.now() - 1000;
      s.window = s.window.filter(([at]) => at >= cutoff);
      setStats({
        chunks: s.chunks,
        lastSeq: s.lastSeq,
        bytesPerSecond: s.window.reduce((sum, [, b]) => sum + b, 0),
        chunkIntervalMs: s.ema || null,
      });
    }, STATS_INTERVAL_MS);
    return () => clearInterval(id);
  }, [status]);

  // Release the microphone and wake lock if the user navigates away mid-capture.
  useEffect(
    () => () => {
      void captureRef.current?.stop();
      void wakeRef.current?.release();
    },
    [],
  );

  const start = async () => {
    setError(null);
    setStatus("starting");
    setPaused(false);
    tally.current = { chunks: 0, lastSeq: null, window: [], lastAt: 0, ema: 0 };
    setStats(EMPTY_STATS);
    ringRef.current.clear();
    // Requested before any await so it still counts as part of the user gesture.
    void getWake().acquire();

    const capture = new MicCapture(options);
    captureRef.current = capture;
    try {
      const result = await capture.start({
        onChunk,
        onLevel,
        onFault: (err) => {
          setError(err.code);
          setStatus("idle");
          void getWake().release();
        },
      });
      setInfo(result);
      setStatus("running");
    } catch (err) {
      captureRef.current = null;
      setError(err instanceof CaptureError ? err.code : "unknown");
      setStatus("idle");
      void getWake().release();
    }
  };

  const stop = async () => {
    await captureRef.current?.stop();
    captureRef.current = null;
    setStatus("idle");
    setLevel({ db: -100, peakDb: -100 });
    void getWake().release();
  };

  const togglePause = () => {
    const capture = captureRef.current;
    if (!capture) return;
    if (paused) capture.resume();
    else capture.pause();
    setPaused(!paused);
  };

  const download = () => {
    const pcm = ringRef.current.snapshot();
    if (pcm.length === 0) return;
    const url = URL.createObjectURL(new Blob([encodeWav(pcm, TARGET_SAMPLE_RATE)], { type: "audio/wav" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = "audio-check-16k.wav";
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const running = status === "running";
  const fmtDb = (db: number) => (db <= -100 ? "-inf" : db.toFixed(1));

  return (
    <>
      <header className="flex flex-col gap-2">
        <Link href="/start" className="text-sm text-fg underline decoration-border underline-offset-4">
          {t("back")}
        </Link>
        <h1 className="text-2xl font-semibold tracking-tight">{t("title")}</h1>
        <p className="text-muted">{t("intro")}</p>
      </header>

      {error && (
        <div role="alert" className="rounded-lg border border-danger/50 bg-danger/10 p-4 text-danger">
          {te(error)}
        </div>
      )}

      <div className="flex flex-wrap gap-3">
        {running ? (
          <>
            <button
              type="button"
              onClick={stop}
              className="min-h-14 flex-1 rounded-xl bg-danger px-6 text-lg font-semibold text-bg"
            >
              {t("stop")}
            </button>
            <button
              type="button"
              onClick={togglePause}
              aria-pressed={paused}
              className="min-h-14 flex-1 rounded-xl border border-border bg-surface px-6 text-lg font-semibold"
            >
              {paused ? t("resume") : t("pause")}
            </button>
          </>
        ) : (
          <button
            type="button"
            onClick={start}
            disabled={status === "starting"}
            className="min-h-14 flex-1 rounded-xl bg-fg px-6 text-lg font-semibold text-bg disabled:opacity-60"
          >
            {status === "starting" ? t("starting") : t("start")}
          </button>
        )}
      </div>

      <section className="rounded-xl border border-border bg-surface p-4">
        <LevelMeter
          db={level.db}
          peakDb={level.peakDb}
          label={t("level")}
          valueText={t("levelValue", { db: fmtDb(level.db) })}
          peakText={t("peak", { db: fmtDb(level.peakDb) })}
        />
      </section>

      <section className="flex flex-col gap-3 rounded-xl border border-border bg-surface p-4">
        <h2 className="font-semibold">{t("options")}</h2>
        {(
          [
            ["noiseSuppression", t("noiseSuppression")],
            ["autoGainControl", t("autoGain")],
          ] as const
        ).map(([key, label]) => (
          <label key={key} className="flex min-h-11 items-center justify-between gap-4">
            <span>{label}</span>
            <input
              type="checkbox"
              className="size-6 accent-accent"
              checked={options[key]}
              disabled={status !== "idle"}
              onChange={(e) => setOptions((o) => ({ ...o, [key]: e.target.checked }))}
            />
          </label>
        ))}
        <p className="text-sm text-muted">{t("optionsNote")}</p>
      </section>

      <section className="rounded-xl border border-border bg-surface p-4">
        <h2 className="mb-3 font-semibold">{t("stats")}</h2>
        <dl className="grid grid-cols-[1fr_auto] gap-x-4 gap-y-2 text-sm">
          <Stat label={t("inputRate")} value={info ? t("hz", { value: info.inputSampleRate }) : t("dash")} />
          <Stat label={t("outputRate")} value={t("hz", { value: TARGET_SAMPLE_RATE })} />
          <Stat label={t("chunks")} value={String(stats.chunks)} />
          <Stat label={t("lastSeq")} value={stats.lastSeq === null ? t("dash") : String(stats.lastSeq)} />
          <Stat label={t("bytesPerSecond")} value={String(stats.bytesPerSecond)} />
          <Stat
            label={t("chunkInterval")}
            value={stats.chunkIntervalMs === null ? t("dash") : t("ms", { value: stats.chunkIntervalMs.toFixed(1) })}
          />
          <Stat
            label={t("wakeLock")}
            value={
              wake === "active" ? t("wakeLockActive") : wake === "unsupported" ? t("wakeLockUnsupported") : t("wakeLockInactive")
            }
          />
        </dl>
      </section>

      <section className="flex flex-col gap-2">
        <button
          type="button"
          onClick={download}
          disabled={stats.chunks === 0}
          className="min-h-12 rounded-xl border border-border bg-surface px-6 font-semibold disabled:opacity-50"
        >
          {t("download")}
        </button>
        <p className="text-sm text-muted">{t("downloadNote")}</p>
      </section>
    </>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <>
      <dt className="text-muted">{label}</dt>
      <dd className="text-end font-mono tabular-nums">{value}</dd>
    </>
  );
}
