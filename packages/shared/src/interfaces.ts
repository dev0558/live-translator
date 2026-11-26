/**
 * Provider contracts. These are isomorphic on purpose: a later in-browser recognizer
 * (for example Whisper on WebGPU for the offline fallback) implements the same interfaces.
 *
 * Capability lists use canonical BCP-47 tags. Adding a provider means implementing one or more
 * of these interfaces and registering it in config; nothing in the UI changes.
 */

export type LanguageSelection =
  | { mode: "auto" }
  | { mode: "candidates"; candidates: string[] }
  | { mode: "fixed"; language: string };

export interface RecognitionSegment {
  kind: "partial" | "final";
  /** Stable for all partials and the final of one utterance. */
  segmentId: string;
  text: string;
  /** Detected or configured BCP-47 language, null if not known yet. */
  lang: string | null;
  /** Position in the provider stream, relative to the first sample written to it. */
  offsetMs: number;
  durationMs: number;
  /** Translations keyed by target tag (combined speech translation providers only). */
  translations?: Record<string, string>;
}

export interface ProviderError {
  /** Retriable errors let the router fall back to another path for the same session. */
  retriable: boolean;
  /** Safe to show to the user; must not contain secrets or provider internals. */
  message: string;
  cause?: unknown;
}

export interface RecognitionCallbacks {
  onSegment(segment: RecognitionSegment): void;
  onError(error: ProviderError): void;
  /**
   * The speaker's language was chosen, but the audio keeps sounding like another language (BCP-47
   * tag). Optional: providers that can detect it call it at most once per heard language.
   */
  onLanguageMismatch?(heard: string): void;
}

export interface RecognitionOptions extends RecognitionCallbacks {
  /** Always 16000 Hz mono Int16 in this app. */
  sampleRate: number;
  languages: LanguageSelection;
  phraseHints?: string[];
}

export interface SpeechTranslationOptions extends RecognitionOptions {
  targets: string[];
}

export interface RecognitionStream {
  write(pcm: Int16Array): void;
  /** Flush pending audio and emit remaining finals, then release provider resources. */
  end(): Promise<void>;
  /** Release immediately without waiting for finals. */
  abort(): void;
}

export interface SttCapabilities {
  /** Languages the recognizer can transcribe. */
  languages: string[];
  /** Detects the spoken language without a candidate list. */
  openDetection: boolean;
  /** Maximum candidate languages when openDetection is false (0 = no detection). */
  maxCandidates: number;
  phraseHints: boolean;
}

export interface SpeechTranslationCapabilities extends SttCapabilities {
  /** Text translation targets reachable in the same stream. */
  targets: string[];
  /** Maximum targets per stream. */
  maxTargets: number;
}

export interface TranslatorCapabilities {
  sources: string[];
  targets: string[];
  glossary: boolean;
}

export interface TtsVoice {
  name: string;
  locale: string;
}

export interface TtsCapabilities {
  voices: TtsVoice[];
}

interface ProviderBase<C> {
  /** Stable id used in config and route descriptions, e.g. "azure-speech". */
  readonly id: string;
  capabilities(): C;
}

export interface SpeechToText extends ProviderBase<SttCapabilities> {
  start(options: RecognitionOptions): Promise<RecognitionStream>;
}

export interface SpeechTranslation extends ProviderBase<SpeechTranslationCapabilities> {
  start(options: SpeechTranslationOptions): Promise<RecognitionStream>;
}

export interface TranslateRequest {
  text: string;
  from: string | null;
  to: string;
  /** Terms that must be kept verbatim (product names, speaker names). */
  keepVerbatim?: string[];
  signal?: AbortSignal;
}

export interface Translator extends ProviderBase<TranslatorCapabilities> {
  translate(request: TranslateRequest): Promise<string>;
}

export interface SynthesizeRequest {
  text: string;
  lang: string;
  voice?: string;
  signal?: AbortSignal;
}

export interface TextToSpeech extends ProviderBase<TtsCapabilities> {
  synthesize(request: SynthesizeRequest): AsyncIterable<Uint8Array>;
}
