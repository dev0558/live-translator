import { rms, int16ToFloat, TARGET_SAMPLE_RATE, toDbfs } from "@lt/shared/audio";
import { bestMatch } from "@lt/shared/bcp47";
import type {
  RecognitionOptions,
  RecognitionStream,
  SpeechToText,
  SpeechTranslation,
  SpeechTranslationCapabilities,
  SpeechTranslationOptions,
  SttCapabilities,
  TranslateRequest,
  Translator,
  TranslatorCapabilities,
} from "@lt/shared/interfaces";
import { ECHO_LANGUAGES, ECHO_SENTENCES } from "./fixtures";

export interface EchoOptions {
  /** Fixture languages to rotate through when the source is auto-detected. */
  rotation?: string[];
  /** Frames louder than this count as speech. */
  speechThresholdDb?: number;
  partialIntervalMs?: number;
  /** Silence that ends an utterance. */
  hangoverMs?: number;
  maxSegmentMs?: number;
  /** Speech duration at which a partial shows the whole sentence. */
  revealMs?: number;
  /**
   * Development only: report a retriable provider failure after this many final captions, to
   * exercise the session's switch to the next route. 0 disables it.
   */
  failAfterFinals?: number;
}

const MS = TARGET_SAMPLE_RATE / 1000;

/**
 * Fake combined speech-translation provider for development and tests.
 *
 * It segments audio with a simple energy detector and "recognizes" each utterance as the next
 * fixture sentence. Partials reveal the sentence word by word (Intl.Segmenter, so CJK works).
 * With source "auto" the detected language rotates per utterance, which exercises the
 * mid-talk language switch path in the UI.
 */
export class EchoSpeechTranslation implements SpeechTranslation {
  readonly id = "echo";
  private readonly opts: Required<EchoOptions>;

  constructor(opts: EchoOptions = {}) {
    this.opts = resolveEchoOptions(opts);
  }

  capabilities(): SpeechTranslationCapabilities {
    return {
      languages: [...ECHO_LANGUAGES],
      openDetection: true,
      maxCandidates: 10,
      phraseHints: false,
      targets: [...ECHO_LANGUAGES],
      maxTargets: 2,
    };
  }

  async start(options: SpeechTranslationOptions): Promise<RecognitionStream> {
    return new EchoStream(this.opts, options, options.targets);
  }
}

function resolveEchoOptions(opts: EchoOptions): Required<EchoOptions> {
  const rotation = (opts.rotation ?? []).map((t) => bestMatch(t, ECHO_LANGUAGES)).filter((t): t is string => !!t);
  return {
    rotation: rotation.length > 0 ? rotation : ECHO_LANGUAGES.filter((t) => t !== "en-US"),
    speechThresholdDb: opts.speechThresholdDb ?? -45,
    partialIntervalMs: opts.partialIntervalMs ?? 300,
    hangoverMs: opts.hangoverMs ?? 600,
    maxSegmentMs: opts.maxSegmentMs ?? 7000,
    revealMs: opts.revealMs ?? 2500,
    failAfterFinals: opts.failAfterFinals ?? 0,
  };
}

/** Recognition-only half of the echo provider, for the split (STT + translator) route. */
export class EchoSpeechToText implements SpeechToText {
  readonly id = "echo-stt";
  private readonly opts: Required<EchoOptions>;

  constructor(opts: EchoOptions = {}) {
    this.opts = { ...resolveEchoOptions(opts), failAfterFinals: 0 };
  }

  capabilities(): SttCapabilities {
    return { languages: [...ECHO_LANGUAGES], openDetection: true, maxCandidates: 10, phraseHints: false };
  }

  async start(options: RecognitionOptions): Promise<RecognitionStream> {
    return new EchoStream(this.opts, options, []);
  }
}

/**
 * Text translator for the echo split route. Fixture sentences translate to their fixture
 * counterparts. The extra targets below get a visibly fake "[tag] English" rendering, so the UI
 * can be tested with languages the combined echo route does not offer.
 */
export const ECHO_TRANSLATOR_EXTRA_TARGETS = [
  "fr-FR",
  "it-IT",
  "nl-NL",
  "pl-PL",
  "tr-TR",
  "uk-UA",
  "el-GR",
  "sv-SE",
  "vi-VN",
  "id-ID",
  "sw-KE",
  "ta-IN",
  "te-IN",
  "mr-IN",
  "gu-IN",
  "pa-IN",
  "ml-IN",
  "kn-IN",
] as const;

export class EchoTranslator implements Translator {
  readonly id = "echo-translator";

  constructor(private readonly delayMs = 120) {}

  capabilities(): TranslatorCapabilities {
    return {
      sources: [...ECHO_LANGUAGES],
      targets: [...ECHO_LANGUAGES, ...ECHO_TRANSLATOR_EXTRA_TARGETS].sort(),
      glossary: false,
    };
  }

  async translate(req: TranslateRequest): Promise<string> {
    await delay(this.delayMs, req.signal);
    const index = findSentence(req.text);
    const target = bestMatch(req.to, ECHO_LANGUAGES);
    if (index !== null && target) return ECHO_SENTENCES[target]?.[index] ?? req.text;
    const english = index !== null ? ECHO_SENTENCES["en-US"]?.[index] : req.text;
    return `[${req.to}] ${english ?? req.text}`;
  }
}

function findSentence(text: string): number | null {
  for (const sentences of Object.values(ECHO_SENTENCES)) {
    const i = sentences.indexOf(text);
    if (i >= 0) return i;
  }
  return null;
}

function delay(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(new Error("aborted"));
    const t = setTimeout(resolve, ms);
    signal?.addEventListener("abort", () => {
      clearTimeout(t);
      reject(new Error("aborted"));
    });
  });
}

class EchoStream implements RecognitionStream {
  private pos = 0;
  private inSpeech = false;
  private segStart = 0;
  private lastVoice = 0;
  private lastPartial = 0;
  private segIndex = 0;
  private segLang = "";
  private closed = false;
  private finals = 0;

  constructor(
    private readonly opts: Required<EchoOptions>,
    private readonly options: RecognitionOptions,
    private readonly targets: readonly string[],
  ) {}

  write(pcm: Int16Array): void {
    if (this.closed || pcm.length === 0) return;
    const before = this.pos;
    this.pos += pcm.length;
    const voiced = toDbfs(rms(int16ToFloat(pcm))) > this.opts.speechThresholdDb;

    if (voiced) {
      if (!this.inSpeech) this.begin(before);
      this.lastVoice = this.pos;
    }
    if (!this.inSpeech) return;

    const elapsedMs = (this.pos - this.segStart) / MS;
    const silenceMs = (this.pos - this.lastVoice) / MS;
    if (silenceMs >= this.opts.hangoverMs || elapsedMs >= this.opts.maxSegmentMs) {
      this.finish();
    } else if ((this.pos - this.lastPartial) / MS >= this.opts.partialIntervalMs) {
      this.lastPartial = this.pos;
      this.emit("partial", Math.min(0.95, ((this.lastVoice - this.segStart) / MS) / this.opts.revealMs));
    }
  }

  async end(): Promise<void> {
    if (this.inSpeech) this.finish();
    this.closed = true;
  }

  abort(): void {
    this.closed = true;
  }

  private begin(at: number): void {
    this.inSpeech = true;
    this.segStart = at;
    this.lastPartial = at;
    this.segLang = this.pickLanguage();
  }

  private finish(): void {
    this.emit("final", 1);
    this.inSpeech = false;
    this.segIndex++;
    this.finals++;
    if (this.opts.failAfterFinals > 0 && this.finals >= this.opts.failAfterFinals) {
      this.closed = true;
      this.options.onError({ retriable: true, message: "Simulated provider failure" });
    }
  }

  private pickLanguage(): string {
    const sel = this.options.languages;
    if (sel.mode === "fixed") return bestMatch(sel.language, ECHO_LANGUAGES) ?? "en-US";
    const pool =
      sel.mode === "candidates"
        ? sel.candidates.map((c) => bestMatch(c, ECHO_LANGUAGES)).filter((t): t is string => !!t)
        : [];
    const rotation = pool.length > 0 ? pool : this.opts.rotation;
    return rotation[this.segIndex % rotation.length] as string;
  }

  private emit(kind: "partial" | "final", progress: number): void {
    const sentence = this.segIndex % 3;
    const source = ECHO_SENTENCES[this.segLang]?.[sentence] ?? "";
    const translations: Record<string, string> = {};
    for (const target of this.targets) {
      const match = bestMatch(target, ECHO_LANGUAGES);
      const full = match ? (ECHO_SENTENCES[match]?.[sentence] ?? "") : "";
      translations[target] = reveal(full, match ?? "en", progress);
    }
    const end = kind === "final" ? this.lastVoice : this.pos;
    this.options.onSegment({
      kind,
      segmentId: `echo-${this.segIndex}`,
      text: reveal(source, this.segLang, progress),
      lang: this.segLang,
      offsetMs: this.segStart / MS,
      durationMs: Math.max(0, end - this.segStart) / MS,
      ...(this.targets.length > 0 ? { translations } : {}),
    });
  }
}

/** First `progress` fraction of a sentence, cut on word boundaries for any script. */
export function reveal(text: string, lang: string, progress: number): string {
  if (progress >= 1) return text;
  const parts = [...new Intl.Segmenter(lang, { granularity: "word" }).segment(text)];
  const words = parts.filter((p) => p.isWordLike).length;
  const keep = Math.max(1, Math.ceil(words * progress));
  let seen = 0;
  let out = "";
  for (const p of parts) {
    if (p.isWordLike) {
      if (seen === keep) break;
      seen++;
    }
    out += p.segment;
  }
  return out.trimEnd();
}
