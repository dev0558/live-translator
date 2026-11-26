import { bestMatch, canonicalizeTag, scriptOf } from "@lt/shared/bcp47";
import type { TranslateRequest, Translator, TranslatorCapabilities } from "@lt/shared/interfaces";
import floresCodes from "./nllb-languages.json";
import { joinSentences, splitSentences } from "./sentences";

/**
 * NLLB-200 machine translation, run locally with transformers.js (ONNX Runtime, CPU).
 *
 * The model is downloaded from Hugging Face on first use into the configured cache directory;
 * after that no network access is needed. Text never leaves the server.
 *
 * License: the NLLB-200 weights are CC-BY-NC-4.0 (non-commercial use only).
 */

/** FLORES-200 code ("arb_Arab") to a canonical BCP-47 tag ("ar"), adding the script only when it is not the language's usual one ("zho_Hant" -> "zh-Hant"). */
export function floresToBcp47(code: string): string | null {
  const [lang, script] = code.split("_");
  if (!lang || !script) return null;
  const base = canonicalizeTag(lang); // Intl maps ISO 639-3 to 639-1 where one exists (arb -> ar)
  if (!base) return null;
  return scriptOf(base) === script ? base : canonicalizeTag(`${base}-${script}`);
}

const TAG_TO_FLORES = new Map<string, string>();
for (const code of floresCodes) {
  const tag = floresToBcp47(code);
  // Keep the first code per tag; the list is sorted, so the standard variety wins over dialects
  // only where they share a tag (rare: most dialects have their own ISO 639-3 code).
  if (tag && !TAG_TO_FLORES.has(tag)) TAG_TO_FLORES.set(tag, code);
}
export const NLLB_TAGS = [...TAG_TO_FLORES.keys()].sort();

/** Closest FLORES code for a BCP-47 tag ("ar-AE" -> "arb_Arab", "zh-TW" -> "zho_Hant"). */
export function bcp47ToFlores(tag: string): string | null {
  const match = bestMatch(tag, NLLB_TAGS);
  return match ? (TAG_TO_FLORES.get(match) ?? null) : null;
}

type TranslationPipeline = (
  text: string,
  options: { src_lang: string; tgt_lang: string; max_new_tokens?: number },
) => Promise<{ translation_text: string }[] | { translation_text: string }>;

export interface NllbOptions {
  model: string;
  cacheDir: string;
  /** Quantization: "q8" is about 4x smaller and faster than fp32 with little quality loss. */
  dtype: "q8" | "fp32" | "fp16" | "q4";
  /**
   * Optional translator into English, tried first for non-English speech (Opus-MT). Its English
   * comes back punctuated even when the recognizer wrote none, so NLLB can then work sentence by
   * sentence from English, its strongest direction. Without punctuation (Whisper's Arabic, for
   * example) NLLB gets one long "sentence" and drops parts of it.
   */
  toEnglish?: Translator;
  log?: (msg: string) => void;
}

export class NllbTranslator implements Translator {
  readonly id = "nllb";
  private pipe: Promise<TranslationPipeline> | null = null;
  /** ONNX Runtime sessions are used one call at a time. */
  private queue: Promise<unknown> = Promise.resolve();

  constructor(private readonly opts: NllbOptions) {}

  capabilities(): TranslatorCapabilities {
    return { sources: NLLB_TAGS, targets: NLLB_TAGS, glossary: false };
  }

  /** Load (and on first run download) the model now, so the first caption is not slow. */
  warmUp(): Promise<void> {
    return this.load().then(() => undefined);
  }

  async translate(req: TranslateRequest): Promise<string> {
    const tgt = bcp47ToFlores(req.to);
    if (!tgt) throw new Error(`NLLB does not support ${req.to}`);
    // Unknown source: NLLB needs one; English is the most common fallback in talks.
    let src = (req.from && bcp47ToFlores(req.from)) ?? "eng_Latn";
    if (src === tgt) return req.text;

    let text = req.text;
    if (this.opts.toEnglish && req.from && src !== "eng_Latn" && tgt !== "eng_Latn") {
      try {
        text = await this.opts.toEnglish.translate({ text, from: req.from, to: "en", ...(req.signal ? { signal: req.signal } : {}) });
        src = "eng_Latn";
      } catch {
        req.signal?.throwIfAborted(); // no English model for this language: translate directly
      }
    }

    const sentences = splitSentences(text);
    const run = async () => {
      const pipe = await this.load();
      const parts: string[] = [];
      for (const sentence of sentences) {
        req.signal?.throwIfAborted();
        const maxTokens = Math.min(400, Math.max(32, Math.ceil(sentence.length * 1.5)));
        const out = await pipe(sentence, { src_lang: src, tgt_lang: tgt, max_new_tokens: maxTokens });
        const first = Array.isArray(out) ? out[0] : out;
        const translated = (first?.translation_text ?? "").trim();
        if (translated) parts.push(translated);
      }
      return joinSentences(parts, req.to);
    };
    const result = this.queue.then(run, run);
    this.queue = result.catch(() => undefined);
    return result;
  }

  private load(): Promise<TranslationPipeline> {
    this.pipe ??= (async () => {
      const started = Date.now();
      const { pipeline, env } = await import("@huggingface/transformers");
      env.cacheDir = this.opts.cacheDir;
      env.allowLocalModels = true;
      const pipe = (await pipeline("translation", this.opts.model, { dtype: this.opts.dtype })) as unknown as TranslationPipeline;
      this.opts.log?.(`NLLB model ${this.opts.model} (${this.opts.dtype}) ready in ${Date.now() - started} ms`);
      return pipe;
    })();
    this.pipe.catch(() => {
      this.pipe = null; // allow a retry after a failed download
    });
    return this.pipe;
  }
}
