"use client";

import { toDbfs } from "@lt/shared/audio";
import { isSameLanguage } from "@lt/shared/script";
import type { ServerMessage } from "@lt/shared/protocol";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from "react";
import { api, ApiError, type Capabilities, websocketUrl } from "@/lib/api";
import { MicCapture } from "@/lib/audio/capture";
import { FileSource } from "@/lib/audio/file-source";
import { type AudioSource, CaptureError, type SourceCallbacks } from "@/lib/audio/source";
import { captionsReducer, EMPTY_CAPTIONS, finalCount } from "@/lib/captions";
import { downloadText, exportFilename, toMarkdown, toText } from "@/lib/export/transcript";
import { buildOptions, defaultTarget, reconcile } from "@/lib/languages";
import {
  DEFAULT_DISPLAY,
  DEFAULT_LANGUAGES,
  type DisplayPrefs,
  hasConsentFor,
  type LanguagePrefs,
  loadDisplay,
  loadLanguages,
  pushRecent,
  saveDisplay,
  saveLanguages,
} from "@/lib/storage/prefs";
import { CaptionSpeaker, type SynthLike } from "@/lib/tts/speaker";
import { ScreenWakeLock } from "@/lib/wake-lock";
import { CaptionSocket } from "@/lib/ws/client";
import { CaptionList } from "./captions/caption-list";
import { DisplayControls } from "./captions/display-controls";
import { DebugOverlay, type DebugSnapshot, snapshotStats } from "./debug-overlay";
import { AUTO, LanguagePicker } from "./language-picker";
import { ReadAloud } from "./read-aloud";

type Phase = "idle" | "starting" | "live" | "paused" | "reconnecting" | "ended";

const REFRESH_MS = 500;

/**
 * Live captioning screen.
 *
 * Language lists come from the server's provider capabilities. The spoken language defaults to
 * auto-detect and the caption language to the browser's preferred language; both are
 * remembered on the device. Changing either mid-session reconfigures the running session.
 * ?source=<BCP-47> and ?target=<BCP-47> override them for one page load (used by tests).
 */
export function LiveSession() {
  const t = useTranslations("live");
  const te = useTranslations("errors");
  const tl = useTranslations("languages");
  const tx = useTranslations("export");
  const locale = useLocale();
  const router = useRouter();

  const [ready, setReady] = useState(false);
  const [phase, setPhase] = useState<Phase>("idle");
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [captions, dispatch] = useReducer(captionsReducer, EMPTY_CAPTIONS);
  const [detected, setDetected] = useState<string | null>(null);
  const [caps, setCaps] = useState<Capabilities | null>(null);
  const [langs, setLangs] = useState<LanguagePrefs>(DEFAULT_LANGUAGES);
  const [target, setTarget] = useState("en-US");
  const [source, setSource] = useState<string>(AUTO);
  const [routeNotice, setRouteNotice] = useState<string | null>(null);
  const [ttsSupported, setTtsSupported] = useState(true);
  const [ttsOn, setTtsOn] = useState(false);
  const [voicesVersion, setVoicesVersion] = useState(0);
  const [sourceKind, setSourceKind] = useState<"microphone" | "file" | null>(null);
  const [display, setDisplay] = useState<DisplayPrefs>(DEFAULT_DISPLAY);
  const [held, setHeld] = useState(false);
  const [announcement, setAnnouncement] = useState("");
  const [levelDb, setLevelDb] = useState(-100);
  const [debugOpen, setDebugOpen] = useState(false);
  const [debug, setDebug] = useState<DebugSnapshot | null>(null);
  const [fileProgress, setFileProgress] = useState<number | null>(null);

  const socketRef = useRef<CaptionSocket | null>(null);
  const sourceRef = useRef<AudioSource | null>(null);
  const wakeRef = useRef<ScreenWakeLock | null>(null);
  const sessionRef = useRef({ id: "", route: "", audioSeconds: 0 });
  const fileInputRef = useRef<HTMLInputElement>(null);
  const speakerRef = useRef<CaptionSpeaker<SpeechSynthesisVoice> | null>(null);
  const spokenRef = useRef(new Set<string>());
  // The message handler is created once; it reads the latest choices through refs.
  const ttsRef = useRef(false);
  const targetRef = useRef(target);
  const startedAtRef = useRef(Date.now());
  targetRef.current = target;
  ttsRef.current = ttsOn;

  const names = useMemo(() => new Intl.DisplayNames([locale], { type: "language" }), [locale]);
  const languageName = useCallback(
    (tag: string) => {
      try {
        return names.of(tag) ?? tag;
      } catch {
        return tag;
      }
    },
    [names],
  );
  const errorKey = useCallback((code: string) => (te.has(code) ? code : "unknown"), [te]);

  // Entry gate: a valid grant and consent for the providers currently configured. Then pick the
  // starting languages: URL override, else the saved choice if still supported, else defaults.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    setDisplay(loadDisplay());
    let cancelled = false;
    Promise.all([api.info(), api.accessStatus(), api.capabilities()])
      .then(([info, access, capabilities]) => {
        if (cancelled) return;
        if (!access.granted || !hasConsentFor(info.providers.map((p) => p.id))) {
          router.replace("/");
          return;
        }
        const saved = loadLanguages();
        const fallbackSource = capabilities.autoDetect ? AUTO : (capabilities.sources[0] ?? AUTO);
        const savedSource = saved.source === AUTO ? fallbackSource : reconcile(saved.source, capabilities.sources);
        setSource(reconcile(params.get("source"), capabilities.sources) ?? savedSource ?? fallbackSource);
        setTarget(
          reconcile(params.get("target"), capabilities.targets) ??
            reconcile(saved.target, capabilities.targets) ??
            defaultTarget(capabilities.targets, navigator.languages) ??
            "en-US",
        );
        setLangs(saved);
        setCaps(capabilities);
        setReady(true);
      })
      .catch(() => !cancelled && setError("network"));
    return () => {
      cancelled = true;
    };
  }, [router]);

  // On-device speech synthesis for reading captions aloud. Voices load asynchronously.
  useEffect(() => {
    if (typeof window === "undefined" || !("speechSynthesis" in window)) {
      setTtsSupported(false);
      return;
    }
    const synth = window.speechSynthesis;
    speakerRef.current = new CaptionSpeaker(
      synth as unknown as SynthLike<SpeechSynthesisVoice>,
      (text) => new SpeechSynthesisUtterance(text) as never,
    );
    const onVoices = () => setVoicesVersion((v) => v + 1);
    synth.addEventListener("voiceschanged", onVoices);
    onVoices();
    return () => {
      synth.removeEventListener("voiceschanged", onVoices);
      speakerRef.current?.disable();
    };
  }, []);

  const voice = useMemo(
    () => (voicesVersion >= 0 ? (speakerRef.current?.voiceFor(target) ?? null) : null),
    [target, voicesVersion],
  );

  // No voice for a newly chosen caption language: switch reading off rather than go silent.
  useEffect(() => {
    if (ttsOn && !voice) {
      speakerRef.current?.disable();
      setTtsOn(false);
    }
  }, [ttsOn, voice]);

  const toggleReadAloud = () => {
    const speaker = speakerRef.current;
    if (!speaker) return;
    // enable() runs inside this click so iOS allows the speech that follows.
    if (ttsOn) speaker.disable();
    else speaker.enable();
    setTtsOn(!ttsOn);
  };

  const exportTranscript = (ext: "txt" | "md") => {
    const meta = {
      startedAt: startedAtRef.current,
      source,
      target,
      languageName,
      autoLabel: tl("auto"),
      labels: {
        title: tx("title"),
        date: tx("date"),
        speaker: tx("speaker"),
        captions: tx("captions"),
        count: tx("count"),
        translation: tx("translation"),
      },
    };
    const content = ext === "txt" ? toText(captions, meta) : toMarkdown(captions, meta);
    downloadText(content, exportFilename(startedAtRef.current, ext), ext === "txt" ? "text/plain" : "text/markdown");
  };

  // Release the microphone, socket and wake lock if the user navigates away.
  useEffect(
    () => () => {
      void sourceRef.current?.stop();
      socketRef.current?.close();
      void wakeRef.current?.release();
    },
    [],
  );

  // Periodic refresh of file progress and debug numbers.
  useEffect(() => {
    if (phase === "idle" || phase === "ended") return;
    let lastBytes = socketRef.current?.stats.bytesSent ?? 0;
    let lastAt = performance.now();
    const id = setInterval(() => {
      const src = sourceRef.current;
      if (src instanceof FileSource) setFileProgress(src.progress);
      const s = socketRef.current;
      if (!s) return;
      const now = performance.now();
      const kb = (s.stats.bytesSent - lastBytes) / 1024 / ((now - lastAt) / 1000);
      lastBytes = s.stats.bytesSent;
      lastAt = now;
      setDebug({
        route: sessionRef.current.route,
        sessionId: sessionRef.current.id,
        stats: snapshotStats(s.stats, kb),
        audioSeconds: sessionRef.current.audioSeconds,
      });
    }, REFRESH_MS);
    return () => clearInterval(id);
  }, [phase]);

  const changeDisplay = (prefs: DisplayPrefs) => {
    setDisplay(prefs);
    saveDisplay(prefs);
  };

  const sourceOptions = useMemo(() => buildOptions(caps?.sources ?? [], locale), [caps, locale]);
  const targetOptions = useMemo(() => buildOptions(caps?.targets ?? [], locale), [caps, locale]);

  /** Save the choice and, if a session is running, reconfigure it in place. */
  const changeLanguages = (next: { source?: string; target?: string }) => {
    const newSource = next.source ?? source;
    const newTarget = next.target ?? target;
    setSource(newSource);
    setTarget(newTarget);
    const prefs: LanguagePrefs = {
      source: newSource,
      target: newTarget,
      recentSources: next.source && next.source !== AUTO ? pushRecent(langs.recentSources, next.source) : langs.recentSources,
      recentTargets: next.target ? pushRecent(langs.recentTargets, next.target) : langs.recentTargets,
    };
    setLangs(prefs);
    saveLanguages(prefs);
    setNotice(null);
    if (next.source !== undefined) setDetected(null);
    socketRef.current?.reconfigure({ source: newSource, target: newTarget, tts: false });
  };

  /** Read a final caption aloud once: its translation, or the original if it is already in the caption language. */
  const speakFinal = (segmentId: string, msg: Extract<ServerMessage, { type: "final" }>) => {
    if (!ttsRef.current || spokenRef.current.has(segmentId)) return;
    const tr = msg.translation && !isSameLanguage(msg.lang, msg.translation.lang) ? msg.translation : null;
    const text = tr ? tr.text : msg.lang && isSameLanguage(msg.lang, targetRef.current) ? msg.text : null;
    if (!text) return; // Split route: the translation arrives in a second final.
    spokenRef.current.add(segmentId);
    speakerRef.current?.say(text, tr ? tr.lang : targetRef.current);
  };

  const onMessage = useCallback((msg: ServerMessage) => {
    switch (msg.type) {
      case "ready":
        sessionRef.current.id = msg.sessionId;
        sessionRef.current.route = `${msg.route.kind}: ${msg.route.providers.join(" + ")}`;
        setRouteNotice(null);
        break;
      case "route":
        sessionRef.current.route = `${msg.route.kind}: ${msg.route.providers.join(" + ")} (fallback)`;
        setRouteNotice(msg.route.providers.join(" + "));
        break;
      case "final":
      case "partial": {
        // Segment ids are unique per connection; a reconnect is a new connection, so scope them.
        const segmentId = `${sessionRef.current.id}:${msg.segmentId}`;
        dispatch({ type: "segment", msg: { ...msg, segmentId }, at: Date.now() });
        if (msg.type === "final") {
          setAnnouncement(msg.translation?.text ?? msg.text);
          speakFinal(segmentId, msg);
        }
        break;
      }
      case "lang-detected":
        setDetected(msg.lang);
        break;
      case "usage":
        sessionRef.current.audioSeconds = msg.audioSeconds;
        break;
      case "error":
        if (!msg.fatal) setNotice(msg.code);
        break;
      default:
        break;
    }
    // speakFinal only touches refs, so the handler can stay stable for the socket's lifetime.
  }, []);

  const finish = useCallback(
    (code: string | null) => {
      void sourceRef.current?.stop();
      void wakeRef.current?.release();
      setPhase("ended");
      setLevelDb(-100);
      if (code) setError(errorKey(code));
    },
    [errorKey],
  );

  const start = async (kind: "microphone" | "file", file?: File) => {
    setError(null);
    setNotice(null);
    setRouteNotice(null);
    setDetected(null);
    setPhase("starting");
    setFileProgress(kind === "file" ? 0 : null);
    dispatch({ type: "reset" });
    setHeld(false);
    spokenRef.current.clear();
    startedAtRef.current = Date.now();
    setSourceKind(kind);

    const audio: AudioSource =
      kind === "microphone" || !file
        ? new MicCapture({ noiseSuppression: false, autoGainControl: true })
        : new FileSource(file);
    sourceRef.current = audio;
    if (kind === "microphone") void (wakeRef.current ??= new ScreenWakeLock(() => undefined)).acquire();

    const socket = new CaptionSocket({
      url: websocketUrl(),
      getToken: async () => (await api.sessionToken()).token,
      config: { source, target, tts: false },
      events: {
        onMessage,
        onState: (state) => {
          if (state === "reconnecting") setPhase("reconnecting");
          if (state === "ready") setPhase((p) => (p === "reconnecting" ? "live" : p));
        },
        onClose: (info) => {
          if (info.retrying) return;
          finish(info.error ?? (info.code === 1000 ? null : "connection-lost"));
        },
      },
    });
    socketRef.current = socket;

    const callbacks: SourceCallbacks = {
      onChunk: (c) => socket.sendAudio(c.seq, c.data),
      onLevel: ({ rms }) => setLevelDb(toDbfs(rms)),
      onFault: (err) => {
        setError(errorKey(err.code));
        socket.end();
      },
      onEnded: () => socket.end(),
    };

    try {
      if (kind === "microphone") {
        // The microphone starts in the same tap (iOS requirement); frames sent before the
        // server is ready are dropped, which costs a few hundred milliseconds at most.
        await Promise.all([audio.start(callbacks), socket.connect()]);
      } else {
        // A file must not start playing until the server is ready, or its beginning is lost.
        await socket.connect();
        await audio.start(callbacks);
      }
      setPhase("live");
    } catch (err) {
      await audio.stop();
      socket.close();
      const code =
        err instanceof CaptureError || err instanceof ApiError ? err.code : err instanceof Error ? err.message : "unknown";
      setError(errorKey(code));
      setPhase("idle");
    }
  };

  const stop = async () => {
    await sourceRef.current?.stop();
    socketRef.current?.end();
  };

  const togglePause = () => {
    const source = sourceRef.current;
    const socket = socketRef.current;
    if (!source || !socket) return;
    if (phase === "paused") {
      socket.resume();
      source.resume();
      setPhase("live");
    } else {
      source.pause();
      socket.pause();
      setPhase("paused");
    }
  };

  const onFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (file) void start("file", file);
  };

  if (!ready) {
    return (
      <main className="mx-auto max-w-xl px-5 py-10 text-muted" aria-live="polite">
        {error ? te(error) : null}
      </main>
    );
  }

  const active = phase === "live" || phase === "paused" || phase === "reconnecting";
  const statusColor = phase === "live" ? "bg-ok" : phase === "paused" || phase === "reconnecting" ? "bg-warn" : "bg-muted";

  return (
    <main className="mx-auto flex h-dvh max-w-3xl flex-col">
      <header className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-border px-4 py-3">
        <span className={`size-3 rounded-full ${statusColor}`} aria-hidden />
        <span className="font-semibold" role="status">
          {t(`status.${phase}`)}
        </span>
        <button
          type="button"
          onClick={() => setDebugOpen((v) => !v)}
          aria-pressed={debugOpen}
          className="ms-auto min-h-9 rounded-md border border-border px-3 text-sm"
        >
          {t("debug")}
        </button>
      </header>

      <div className="flex gap-2 border-b border-border px-4 py-2">
        <LanguagePicker
          label={tl("speaker")}
          title={tl("chooseSpeaker")}
          value={source}
          options={sourceOptions}
          recent={langs.recentSources}
          allowAuto={caps?.autoDetect ?? false}
          onChange={(tag) => changeLanguages({ source: tag })}
        />
        <LanguagePicker
          label={tl("captions")}
          title={tl("chooseCaptions")}
          value={target}
          options={targetOptions}
          recent={langs.recentTargets}
          onChange={(tag) => changeLanguages({ target: tag })}
        />
      </div>

      <p className="min-h-8 px-4 pt-2 text-sm text-muted">
        {detected ? (
          <>
            {t("detected", { language: "" })}
            <bdi className="rounded-md bg-surface-2 px-2 py-0.5 font-semibold text-fg">{languageName(detected)}</bdi>
          </>
        ) : active ? (
          t("detecting")
        ) : null}
      </p>

      {error && (
        <div role="alert" className="mx-4 mb-2 rounded-lg border border-danger/50 bg-danger/10 p-3 text-danger">
          {te(error)}{" "}
          {(error === "unauthorized" || error === "no-grant") && (
            <Link href="/" className="underline">
              {t("backHome")}
            </Link>
          )}
        </div>
      )}
      {routeNotice && !error && (
        <div role="status" className="mx-4 mb-2 rounded-lg border border-warn/50 bg-warn/10 p-3 text-warn">
          {t("routeFallback", { providers: routeNotice })}
        </div>
      )}
      {notice && !error && (
        <div role="status" className="mx-4 mb-2 rounded-lg border border-warn/50 bg-warn/10 p-3 text-warn">
          {te(errorKey(notice))}
        </div>
      )}

      <DisplayControls prefs={display} onChange={changeDisplay} held={held} onHeldChange={setHeld} />

      <CaptionList
        captions={captions}
        view={display.view}
        size={display.size}
        held={held}
        onHeldChange={setHeld}
        languageName={languageName}
      />

      {/* Finished captions only; partials would flood a screen reader. */}
      <p className="sr-only" aria-live="polite" aria-atomic="true">
        {announcement}
      </p>

      {debugOpen && debug && <DebugOverlay data={debug} onClose={() => setDebugOpen(false)} />}

      <footer className="flex flex-col gap-3 border-t border-border p-4">
        <div className="h-1.5 overflow-hidden rounded-full bg-surface-2" aria-hidden>
          <div
            className={`h-full transition-[width] duration-75 ${levelDb > -12 ? "bg-warn" : "bg-ok"}`}
            style={{ width: `${Math.max(0, Math.min(100, ((levelDb + 60) / 60) * 100))}%` }}
          />
        </div>

        <ReadAloud
          supported={ttsSupported}
          voiceName={voice?.name ?? null}
          languageName={languageName(target)}
          on={ttsOn}
          usingMicrophone={sourceKind === "microphone" && (active || phase === "starting")}
          onToggle={toggleReadAloud}
        />

        {active || phase === "starting" ? (
          <div className="flex gap-3">
            <button
              type="button"
              onClick={togglePause}
              disabled={phase !== "live" && phase !== "paused"}
              className="min-h-14 flex-1 rounded-xl border border-border bg-surface px-6 text-lg font-semibold disabled:opacity-50"
            >
              {phase === "paused" ? t("resume") : t("pause")}
            </button>
            <button
              type="button"
              onClick={stop}
              className="min-h-14 flex-1 rounded-xl bg-danger px-6 text-lg font-semibold text-bg"
            >
              {t("stop")}
            </button>
          </div>
        ) : (
          <div className="flex flex-wrap gap-3">
            <button
              type="button"
              onClick={() => void start("microphone")}
              className="min-h-14 flex-[2] rounded-xl bg-fg px-6 text-lg font-semibold text-bg"
            >
              {phase === "ended" ? t("newSession") : t("start")}
            </button>
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="min-h-14 flex-1 rounded-xl border border-border bg-surface px-6 font-semibold"
            >
              {t("startFile")}
            </button>
            <input ref={fileInputRef} type="file" accept="audio/*" className="hidden" onChange={onFile} />
          </div>
        )}

        {fileProgress !== null && active && (
          <p className="text-sm text-muted">{t("fileProgress", { percent: Math.round(fileProgress * 100) })}</p>
        )}
        {phase === "idle" && <p className="text-sm text-muted">{t("fileHint")}</p>}

        {(phase === "ended" || phase === "idle") && finalCount(captions) > 0 && (
          <div className="flex flex-col gap-2">
            <div className="flex gap-3">
              <button
                type="button"
                onClick={() => exportTranscript("txt")}
                className="min-h-12 flex-1 rounded-xl border border-border bg-surface px-4 font-semibold"
              >
                {tx("txt")}
              </button>
              <button
                type="button"
                onClick={() => exportTranscript("md")}
                className="min-h-12 flex-1 rounded-xl border border-border bg-surface px-4 font-semibold"
              >
                {tx("md")}
              </button>
            </div>
            <p className="text-xs text-muted">{tx("note")}</p>
          </div>
        )}
      </footer>

    </main>
  );
}
