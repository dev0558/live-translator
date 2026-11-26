import { encodeWav, int16ToFloat, rms, TARGET_SAMPLE_RATE, toDbfs } from "@lt/shared/audio";
import { baseLanguage, canonicalizeTag, sameLanguage } from "@lt/shared/bcp47";
import type {
  RecognitionOptions,
  RecognitionSegment,
  RecognitionStream,
  SpeechToText,
  SttCapabilities,
} from "@lt/shared/interfaces";
import whisperLanguages from "./whisper-languages.json";

/**
 * Streaming adapter for a whisper.cpp server (`whisper-server`), which transcribes one audio
 * clip per HTTP request. Whisper is not a streaming model, so this adapter:
 *
 *  - segments speech with an energy detector that tracks the room's noise floor,
 *  - sends the utterance-so-far about once a second for grey partial captions (fast settings),
 *  - sends the whole utterance once at the end for the final caption (temperature fallback on,
 *    which repairs Whisper's occasional repetition loops at the cost of time).
 *
 * Requests are strictly sequential: whisper-server handles one at a time anyway, and a partial
 * is skipped rather than queued if one is already running, so partials never delay finals.
 */

const MS = TARGET_SAMPLE_RATE / 1000;
const NAME_TO_CODE = new Map(Object.entries(whisperLanguages as Record<string, string>).map(([code, name]) => [name, code]));

/** Whisper code to BCP-47. Whisper uses the retired "jw" for Javanese. */
export function whisperCodeToBcp47(code: string): string | null {
  return canonicalizeTag(code === "jw" ? "jv" : code);
}

export const WHISPER_TAGS = [
  ...new Set(Object.keys(whisperLanguages).map(whisperCodeToBcp47).filter((t): t is string => t !== null)),
].sort();

/** Whisper's language parameter for a BCP-47 tag ("zh-TW" -> "zh"), or null if unsupported. */
export function bcp47ToWhisperCode(tag: string): string | null {
  const base = baseLanguage(tag);
  const code = base === "jv" ? "jw" : base;
  return code in whisperLanguages ? code : null;
}

// Characters that exist in only one of the two Chinese scripts, among the most frequent.
const TRADITIONAL = new Set("們來這個會時說為對還過開關與實點機現發問題經樣當麼國學後幾種興應從認讓請電話們歡迎討論計雲");
const SIMPLIFIED = new Set("们来这个会时说为对还过开关与实点机现发问题经样当么国学后几种兴应从认让请电话们欢迎讨论计云");

/** Whisper labels all Chinese "zh"; tell Simplified from Traditional by the characters used. */
export function chineseScriptTag(text: string): "zh-Hans" | "zh-Hant" {
  let trad = 0;
  let simp = 0;
  for (const ch of text) {
    if (TRADITIONAL.has(ch)) trad++;
    else if (SIMPLIFIED.has(ch)) simp++;
  }
  return trad > simp ? "zh-Hant" : "zh-Hans";
}

/**
 * Phrases Whisper is known to produce from silence or noise (learned from subtitled video).
 * Compared after lower-casing and trimming punctuation.
 */
const HALLUCINATIONS = new Set(
  [
    // Lone words Whisper emits for pauses, breathing and background music.
    "you",
    "and",
    "the",
    "i",
    "or",
    "so",
    "a",
    "hmm",
    "mm",
    "um",
    "uh",
    "oh",
    "bye",
    "thank you",
    "thanks for watching",
    "thank you for watching",
    "thank you very much",
    "please subscribe",
    "subscribe to the channel",
    "please like and subscribe",
    "see you in the next video",
    "subtitles by the amara.org community",
    "ご視聴ありがとうございました",
    "字幕由amara.org社区提供",
    "字幕by索兰娅",
    "请不吝点赞 订阅 转发 打赏支持明镜与点点栏目",
    "sous-titres réalisés par la communauté d'amara.org",
    "merci d'avoir regardé",
    "untertitel der amara.org-community",
    "vielen dank fürs zuschauen",
    "untertitelung des zdf 2020",
    "gracias por ver el video",
    "subtítulos realizados por la comunidad de amara.org",
    "продолжение следует",
    "спасибо за просмотр",
    "シーユーネクストタイム",
    "시청해주셔서 감사합니다",
    // Arabic YouTube outros and subtitle credits, produced on silence and room noise.
    "اشتركوا في القناة",
    "اشتركوا في القناة ليصلكم كل جديد",
    "لا تنسوا الاشتراك في القناة",
    "شكرا للمشاهدة",
    "شكرا على المشاهدة",
    "شكرا لكم على المشاهدة",
    "شكرا لمشاهدتكم",
    "ترجمة نانسي قنقر",
    "المترجم نانسي قنقر",
    "शुक्रिया",
    "देखने के लिए धन्यवाद",
  ].map((s) => normalizeForCompare(s)),
);

/** Subtitle credits Whisper invents on noise; dropped wherever they appear in the text. */
const CREDIT_MARKERS = ["amara.org", "نانسي قنقر", "dimatorzok", "untertitel im auftrag des zdf"];

/**
 * Average log-probability (per token) below which output is treated as noise. Real speech
 * measured about -0.07 to -0.5; room noise came back as "سرقب" at -2.4. OpenAI's own Whisper
 * treats below -1.0 as a failed decode; this is a little more lenient for noisy rooms.
 */
export const MIN_AVG_LOGPROB = -1.5;

function normalizeForCompare(s: string): string {
  return s
    .toLowerCase()
    .replace(/[\p{P}\p{S}\s]+/gu, " ")
    .trim();
}

/** Clean recognizer output; returns "" for hallucinations and text without letters. */
export function cleanTranscript(raw: string): string {
  const text = raw.replace(/\s+/g, " ").trim();
  if (!/\p{L}/u.test(text)) return "";
  if (HALLUCINATIONS.has(normalizeForCompare(text))) return "";
  const lower = text.toLowerCase();
  if (CREDIT_MARKERS.some((m) => lower.includes(m))) return "";
  // A bracketed sound description only, e.g. "[Music]" or "(applause)".
  if (/^[[(（【].*[\])）】]$/u.test(text)) return "";
  return text;
}

/** whisper-server emits raw control characters inside JSON strings; make it parseable. */
export function parseWhisperJson(body: string): { text: string; language?: string; avgLogprob?: number } {
  const parsed = JSON.parse(body.replace(/[\u0000-\u001f]/g, " ")) as { text?: unknown; language?: unknown; segments?: unknown };
  // verbose_json: weight each segment's average log-probability by its text length.
  let weighted = 0;
  let total = 0;
  if (Array.isArray(parsed.segments)) {
    for (const seg of parsed.segments as { text?: unknown; avg_logprob?: unknown }[]) {
      if (typeof seg.avg_logprob !== "number" || typeof seg.text !== "string") continue;
      const n = Math.max(1, seg.text.trim().length);
      weighted += seg.avg_logprob * n;
      total += n;
    }
  }
  return {
    text: typeof parsed.text === "string" ? parsed.text : "",
    ...(typeof parsed.language === "string" ? { language: parsed.language } : {}),
    ...(total > 0 ? { avgLogprob: weighted / total } : {}),
  };
}

/** Languages the small model mishears badly (measured for Hindi: "तक्नी की सम्यलन" for "तकनीकी सम्मेलन"). */
const ACCURATE_BY_DEFAULT = ["hi", "ur", "bn", "ta", "te", "mr", "gu", "pa", "kn", "ml", "ne", "si", "as", "or"];

export interface WhisperOptions {
  /** Base URL of whisper-server, e.g. http://127.0.0.1:8178 */
  url: string;
  /**
   * Optional second whisper-server running a larger, slower, more accurate model, for the final
   * captions (what gets translated) of the languages in `finalLanguages`. Partials always use
   * `url`, a small fast model, so grey text keeps up. If it fails, the fast result is used.
   */
  finalUrl?: string;
  /**
   * Languages whose finals go to `finalUrl`, or "all". With auto-detect, the fast model's
   * detection decides. Default: South Asian languages, which the small model mishears badly;
   * for most others it is accurate and about 3x faster.
   */
  finalLanguages?: readonly string[] | "all";
  partialIntervalMs?: number;
  /** Silence that ends an utterance. */
  hangoverMs?: number;
  maxSegmentMs?: number;
  /** Speech shorter than this is ignored (coughs, clicks). */
  minSpeechMs?: number;
  /** Speech must be this far above the tracked noise floor. */
  speechMarginDb?: number;
  /** Never treat anything quieter than this as speech. */
  minSpeechDb?: number;
  requestTimeoutMs?: number;
  fetch?: typeof fetch;
}

export class WhisperSpeechToText implements SpeechToText {
  readonly id = "whisper";
  private readonly opts: Required<Omit<WhisperOptions, "fetch">> & { fetch: typeof fetch };

  constructor(opts: WhisperOptions) {
    this.opts = {
      url: opts.url.replace(/\/$/, ""),
      finalUrl: (opts.finalUrl ?? opts.url).replace(/\/$/, ""),
      finalLanguages: opts.finalLanguages ?? ACCURATE_BY_DEFAULT,
      partialIntervalMs: opts.partialIntervalMs ?? 1000,
      hangoverMs: opts.hangoverMs ?? 700,
      maxSegmentMs: opts.maxSegmentMs ?? 12_000,
      minSpeechMs: opts.minSpeechMs ?? 400,
      speechMarginDb: opts.speechMarginDb ?? 12,
      minSpeechDb: opts.minSpeechDb ?? -50,
      requestTimeoutMs: opts.requestTimeoutMs ?? 30_000,
      fetch: opts.fetch ?? fetch,
    };
  }

  capabilities(): SttCapabilities {
    return { languages: WHISPER_TAGS, openDetection: true, maxCandidates: 0, phraseHints: true };
  }

  async start(options: RecognitionOptions): Promise<RecognitionStream> {
    return new WhisperStream(this.opts, options);
  }
}

interface Utterance {
  id: number;
  startSample: number;
  chunks: Int16Array[];
  samples: number;
  lastVoiceSample: number;
  /** Language the latest partial detected, so the final can pick its recognizer up front. */
  partialLang?: string | null;
}

class WhisperStream implements RecognitionStream {
  private pos = 0;
  private noiseFloorDb = -60;
  private preroll: Int16Array[] = [];
  private current: Utterance | null = null;
  private nextId = 0;
  private lastPartialAt = 0;
  private partialInFlight = false;
  private finals: Promise<void> = Promise.resolve();
  private pendingFinals = 0;
  private closed = false;
  private failed = false;
  private readonly controller = new AbortController();
  private readonly fixedLanguage: string | null;
  private readonly prompt: string | null;
  /** Chosen-language check: finals seen, and the language the last check heard instead. */
  private checkedFinals = 0;
  private mismatchLang: string | null = null;
  private readonly reportedMismatches = new Set<string>();

  constructor(
    private readonly opts: Required<Omit<WhisperOptions, "fetch">> & { fetch: typeof fetch },
    private readonly options: RecognitionOptions,
  ) {
    const sel = options.languages;
    this.fixedLanguage = sel.mode === "fixed" ? bcp47ToWhisperCode(sel.language) : null;
    const hints = (options.phraseHints ?? []).join(", ").slice(0, 300);
    this.prompt = hints || null;
  }

  write(pcm: Int16Array): void {
    if (this.closed || this.failed || pcm.length === 0) return;
    const db = toDbfs(rms(int16ToFloat(pcm)));
    this.trackNoiseFloor(db);
    const voiced = db > Math.max(this.opts.minSpeechDb, this.noiseFloorDb + this.opts.speechMarginDb);
    const start = this.pos;
    this.pos += pcm.length;

    if (!this.current) {
      if (voiced) {
        // Include a little audio from before the onset so the first syllable is not clipped.
        const pre = this.preroll;
        const preSamples = pre.reduce((n, c) => n + c.length, 0);
        this.current = {
          id: this.nextId++,
          startSample: start - preSamples,
          chunks: [...pre, pcm],
          samples: preSamples + pcm.length,
          lastVoiceSample: this.pos,
        };
        this.preroll = [];
        this.lastPartialAt = this.pos;
      } else {
        this.preroll.push(pcm);
        while (this.preroll.reduce((n, c) => n + c.length, 0) > 300 * MS) this.preroll.shift();
      }
      return;
    }

    const u = this.current;
    u.chunks.push(pcm);
    u.samples += pcm.length;
    if (voiced) u.lastVoiceSample = this.pos;

    const silenceMs = (this.pos - u.lastVoiceSample) / MS;
    const lengthMs = u.samples / MS;
    if (silenceMs >= this.opts.hangoverMs || lengthMs >= this.opts.maxSegmentMs) {
      this.finish(u);
    } else if ((this.pos - this.lastPartialAt) / MS >= this.opts.partialIntervalMs) {
      this.lastPartialAt = this.pos;
      this.partial(u);
    }
  }

  async end(): Promise<void> {
    if (this.current) this.finish(this.current);
    this.closed = true;
    await this.finals;
  }

  abort(): void {
    this.closed = true;
    this.controller.abort();
  }

  /** Slow to rise, quick to fall: follows the quietest recent level, which is the room noise. */
  private trackNoiseFloor(db: number): void {
    this.noiseFloorDb = db < this.noiseFloorDb ? db : this.noiseFloorDb + Math.min(0.5, db - this.noiseFloorDb);
  }

  private partial(u: Utterance): void {
    // Skip rather than queue: the next partial covers more audio anyway, and finals come first.
    if (this.partialInFlight || this.pendingFinals > 0) return;
    if ((u.lastVoiceSample - u.startSample) / MS < this.opts.minSpeechMs) return;
    this.partialInFlight = true;
    const audio = concat(u.chunks, u.samples);
    // The partial describes the audio that was sent, not whatever arrived while it was processed;
    // otherwise the client's latency measurement would leave out the recognition time.
    const audioEnd = u.startSample + u.samples;
    void this.transcribe(audio, false)
      .then((r) => {
        // Drop a partial that returns after its utterance ended or was superseded, and empty
        // ones (an empty final means "retract"; an empty partial means nothing).
        if (!r || this.current?.id !== u.id || this.closed) return;
        // Keep the detection even from an empty partial: on Hindi the small model often returns
        // no text but the right language, which is enough to send the final to the accurate model.
        if (r.lang) u.partialLang = r.lang;
        if (r.text === "") return;
        this.emit("partial", u, r, audioEnd);
      })
      .finally(() => {
        this.partialInFlight = false;
      });
  }

  private finish(u: Utterance): void {
    this.current = null;
    if ((u.lastVoiceSample - u.startSample) / MS < this.opts.minSpeechMs) return;
    const audio = concat(u.chunks, u.samples);
    if (this.fixedLanguage) this.checkLanguage(audio, (u.lastVoiceSample - u.startSample) / MS);
    this.pendingFinals++;
    this.finals = this.finals.then(async () => {
      try {
        const r = await this.transcribe(audio, true, u.partialLang ?? null);
        // An empty final retracts any partial shown for this utterance.
        this.emit("final", u, r ?? { text: "", lang: null }, u.lastVoiceSample);
      } finally {
        this.pendingFinals--;
      }
    });
  }

  private emit(kind: "partial" | "final", u: Utterance, r: { text: string; lang: string | null }, endSample: number) {
    if (this.failed) return;
    const segment: RecognitionSegment = {
      kind,
      segmentId: `w${u.id}`,
      text: r.text,
      lang: r.lang,
      offsetMs: Math.max(0, u.startSample) / MS,
      durationMs: Math.max(0, endSample - Math.max(0, u.startSample)) / MS,
    };
    this.options.onSegment(segment);
  }

  /**
   * With a chosen language Whisper never reports what it hears: it forces the audio into that
   * language (Hindi with "English" chosen comes out as made-up English). So for the first finals,
   * then every fifth, ask the fast model to detect the language too, and report a mismatch after
   * two checks in a row hear the same other language. Runs alongside the final, adding no delay.
   */
  private checkLanguage(audio: Int16Array, speechMs: number): void {
    const n = this.checkedFinals++;
    if (speechMs < 1500 || (n >= 3 && n % 5 !== 0)) return;
    void this.tryRequest(this.opts.url, audio, false, null).then((r) => {
      if (!r?.lang || this.closed || !this.fixedLanguage) return;
      const chosen = whisperCodeToBcp47(this.fixedLanguage) ?? this.fixedLanguage;
      if (sameLanguage(r.lang, chosen)) {
        this.mismatchLang = null;
        return;
      }
      const heard = baseLanguage(r.lang) === "zh" ? r.lang : baseLanguage(r.lang);
      if (this.mismatchLang === heard && !this.reportedMismatches.has(heard)) {
        this.reportedMismatches.add(heard);
        this.options.onLanguageMismatch?.(heard);
      }
      this.mismatchLang = heard;
    });
  }

  private needsAccurate(tag: string): boolean {
    const langs = this.opts.finalLanguages;
    return langs === "all" || langs.includes(baseLanguage(tag));
  }

  private async transcribe(
    audio: Int16Array,
    final: boolean,
    partialLang: string | null = null,
  ): Promise<{ text: string; lang: string | null } | null> {
    if (this.failed) return null;
    const accurate = final && this.opts.finalUrl !== this.opts.url;
    try {
      // The language is chosen, or the partials already detected it, and it needs the accurate
      // model (or all do): skip the fast pass. On a language the small model mishears, that pass
      // is also slow, because its garbled output triggers the temperature-fallback re-decodes.
      const known = this.fixedLanguage ?? (partialLang ? bcp47ToWhisperCode(partialLang) : null);
      const direct = accurate && (this.opts.finalLanguages === "all" || (known !== null && this.needsAccurate(known)));
      if (direct) {
        const r = await this.tryRequest(this.opts.finalUrl, audio, final, known);
        if (r) return r;
      }
      const fast = await this.request(this.opts.url, audio, final, this.fixedLanguage);
      if (accurate && !direct && fast.lang && this.needsAccurate(fast.lang)) {
        // Detected a language the fast model gets wrong: redo it accurately, keeping the detection.
        return (await this.tryRequest(this.opts.finalUrl, audio, final, bcp47ToWhisperCode(fast.lang))) ?? fast;
      }
      return fast;
    } catch (cause) {
      if (this.controller.signal.aborted) return null;
      if (!this.failed) {
        this.failed = true;
        this.options.onError({ retriable: true, message: "The speech recognizer is not responding", cause });
      }
      return null;
    }
  }

  /** request(), but null instead of throwing, so the caller can fall back to the fast model. */
  private async tryRequest(base: string, audio: Int16Array, final: boolean, language: string | null) {
    try {
      return await this.request(base, audio, final, language);
    } catch {
      return null;
    }
  }

  private async request(
    base: string,
    audio: Int16Array,
    final: boolean,
    language: string | null,
  ): Promise<{ text: string; lang: string | null }> {
    const form = new FormData();
    form.append("file", new Blob([encodeWav(audio, TARGET_SAMPLE_RATE)], { type: "audio/wav" }), "audio.wav");
    form.append("response_format", "verbose_json");
    form.append("language", language ?? "auto");
    form.append("temperature", "0");
    // Fallback re-decodes when output looks degenerate; worth the time only for finals.
    form.append("temperature_inc", final ? "0.2" : "0");
    form.append("no_timestamps", "true");
    if (this.prompt) form.append("prompt", this.prompt);

    const timeout = AbortSignal.timeout(this.opts.requestTimeoutMs);
    const res = await this.opts.fetch(`${base}/inference`, {
      method: "POST",
      body: form,
      signal: AbortSignal.any([timeout, this.controller.signal]),
    });
    if (!res.ok) throw new Error(`whisper-server HTTP ${res.status}`);
    const body = parseWhisperJson(await res.text());
    // Very unsure output is the model guessing words into noise, not speech.
    const text = body.avgLogprob !== undefined && body.avgLogprob < MIN_AVG_LOGPROB ? "" : cleanTranscript(body.text);
    const code = body.language ? NAME_TO_CODE.get(body.language.toLowerCase()) : undefined;
    let lang = code ? whisperCodeToBcp47(code) : null;
    if (lang === "zh") lang = chineseScriptTag(text);
    return { text, lang };
  }
}

function concat(chunks: Int16Array[], total: number): Int16Array {
  const out = new Int16Array(total);
  let o = 0;
  for (const c of chunks) {
    out.set(c, o);
    o += c.length;
  }
  return out;
}
