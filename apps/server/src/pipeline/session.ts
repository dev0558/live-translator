import { randomBytes } from "node:crypto";
import { TARGET_SAMPLE_RATE } from "@lt/shared/audio";
import { sameLanguage } from "@lt/shared/bcp47";
import type { ProviderError, RecognitionSegment, RecognitionStream } from "@lt/shared/interfaces";
import type { ServerMessageInput } from "@lt/shared/protocol";
import { describeRoute, type Route } from "../routing/router";
import { SeqTimeline } from "./seq-timeline";

export interface SessionDeps {
  /** Viable routes, best first. Later routes are fallbacks. */
  routes: Route[];
  phraseHints?: string[];
  send: (msg: ServerMessageInput) => void;
  /** Unrecoverable failure (no route left, or a non-retriable error). */
  onFatal: (error: ProviderError) => void;
  /** Logging hook for route switches. */
  onFallback?: (from: Route, to: Route, error: ProviderError) => void;
  /** Per-caption translation timeout on the split route. */
  translateTimeoutMs?: number;
}

/**
 * One recognition pipeline for one connection. Owns the provider stream, maps provider timing
 * back to client frame numbers, and turns provider segments into protocol messages.
 *
 * Failure handling:
 * - A retriable error from the recognizer switches to the next route without dropping the
 *   client connection, and the client is told with a "route" message.
 * - On the split route, a failed translation falls back to the next translator for that caption.
 *
 * Phase 2 (broadcast) splits this class: recognition runs once per host, and translation becomes
 * a per-target subscriber with a shared cache. onSegment below is the seam for that.
 */
export class TranslationSession {
  private stream: RecognitionStream | null = null;
  private readonly timeline = new SeqTimeline();
  private routeIndex = 0;
  /** Unique per provider stream, so segment ids never repeat within a connection. */
  private streamTag = "";
  private lastLang: string | null = null;
  private pending: Promise<void> = Promise.resolve();
  private stopped = false;
  private switching = false;

  constructor(private readonly deps: SessionDeps) {
    if (deps.routes.length === 0) throw new Error("TranslationSession needs at least one route");
  }

  get route(): Route {
    return this.deps.routes[this.routeIndex] as Route;
  }

  get routeDescription(): { kind: "combined" | "split"; providers: string[] } {
    return describeRoute(this.route);
  }

  async start(): Promise<void> {
    if (this.stream || this.stopped) return;
    this.timeline.reset();
    this.streamTag = randomBytes(3).toString("hex");
    const r = this.route;
    const streamRoute = r;
    const common = {
      sampleRate: TARGET_SAMPLE_RATE,
      languages: r.languages,
      ...(this.deps.phraseHints ? { phraseHints: this.deps.phraseHints } : {}),
      onSegment: (s: RecognitionSegment) => {
        if (this.route === streamRoute) this.onSegment(s);
      },
      onError: (e: ProviderError) => {
        if (this.route === streamRoute) void this.onProviderError(e);
      },
      onLanguageMismatch: (heard: string) => {
        if (this.route !== streamRoute || this.stopped || r.languages.mode !== "fixed") return;
        this.deps.send({ type: "lang-mismatch", chosen: r.languages.language, heard });
      },
    };
    this.stream =
      r.kind === "combined"
        ? await r.provider.start({ ...common, targets: [r.target] })
        : await r.stt.start(common);
  }

  write(seq: number, pcm: Int16Array): void {
    if (!this.stream || this.stopped) return;
    this.timeline.record(seq, pcm.length);
    this.stream.write(pcm);
  }

  get audioSeconds(): number {
    return this.timeline.samplesWritten / TARGET_SAMPLE_RATE;
  }

  /** End the provider stream (flushing finals) so a paused session does not bill audio time. */
  async pause(): Promise<void> {
    const s = this.stream;
    this.stream = null;
    await s?.end();
    await this.pending;
  }

  async resume(): Promise<void> {
    await this.start();
  }

  async end(): Promise<void> {
    await this.pause();
    this.stopped = true;
  }

  abort(): void {
    this.stopped = true;
    this.stream?.abort();
    this.stream = null;
  }

  private async onProviderError(error: ProviderError): Promise<void> {
    if (this.stopped || this.switching) return;
    const next = this.deps.routes[this.routeIndex + 1];
    if (!error.retriable || !next) {
      this.deps.onFatal(error);
      return;
    }
    this.switching = true;
    const from = this.route;
    this.stream?.abort();
    this.stream = null;
    this.routeIndex++;
    this.deps.onFallback?.(from, next, error);
    try {
      await this.start();
      this.deps.send({ type: "route", route: describeRoute(next), reason: "fallback" });
    } catch (cause) {
      this.deps.onFatal({ retriable: false, message: "Fallback provider failed to start", cause });
    } finally {
      this.switching = false;
    }
  }

  private onSegment(seg: RecognitionSegment): void {
    if (this.stopped) return;
    const r = this.route;
    const audioEndSeq = this.timeline.seqAtEnd(seg.offsetMs + seg.durationMs) ?? this.timeline.lastSeq ?? 0;

    if (seg.lang && seg.lang !== this.lastLang) {
      this.lastLang = seg.lang;
      this.deps.send({ type: "lang-detected", lang: seg.lang });
    }

    const base = {
      type: seg.kind,
      segmentId: `${this.streamTag}-${seg.segmentId}`.slice(0, 64),
      text: seg.text,
      lang: seg.lang,
      audioEndSeq,
      offsetMs: seg.offsetMs,
      durationMs: seg.durationMs,
    } as const;

    if (r.kind === "combined") {
      const text = seg.translations?.[r.target];
      this.deps.send({ ...base, translation: text === undefined ? null : { lang: r.target, text } });
      return;
    }

    // Split route: show the original immediately; translate finals only (partials would multiply
    // translation calls by about 10x). The translation arrives as a second final for the segment.
    this.deps.send({ ...base, translation: null });
    if (seg.kind !== "final" || seg.text.trim() === "") return;
    // Already in the caption language: nothing to translate (the translator is the slow part).
    if (seg.lang && sameLanguage(seg.lang, r.target)) return;
    const task = this.translate(seg.text, seg.lang, r.translators).then((result) => {
      if (this.stopped) return;
      if (result) this.deps.send({ ...base, translation: result });
      else this.deps.send({ type: "error", code: "provider-error", message: "Translation failed for one caption", fatal: false });
    });
    this.pending = this.pending.then(() => task);
  }

  /** Try each translator in order; null if all fail. */
  private async translate(
    text: string,
    from: string | null,
    chain: Extract<Route, { kind: "split" }>["translators"],
  ): Promise<{ lang: string; text: string } | null> {
    for (const { translator, target } of chain) {
      try {
        const signal = AbortSignal.timeout(this.deps.translateTimeoutMs ?? 5000);
        // Enforce the timeout here too: a translator that ignores the signal must not stall
        // the caption.
        const translated = await Promise.race([
          translator.translate({ text, from, to: target, signal }),
          new Promise<never>((_, reject) => signal.addEventListener("abort", () => reject(signal.reason))),
        ]);
        return { lang: target, text: translated };
      } catch {
        // Next translator.
      }
    }
    return null;
  }
}
