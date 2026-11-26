import { baseLanguage, bestMatch } from "@lt/shared/bcp47";
import type { TranslateRequest, Translator, TranslatorCapabilities } from "@lt/shared/interfaces";
import { joinSentences, splitSentences } from "./sentences";

/**
 * Opus-MT (Helsinki-NLP) translation, run locally with transformers.js. Each model covers one
 * language pair, is about 100 MB, and translates a sentence in a few hundred milliseconds on a
 * laptop CPU. For the pairs listed below it matches or beats NLLB-200 600M.
 *
 * Pairs without a direct model go through English when both halves exist (ar -> en -> fr).
 * Anything else throws, so the session falls back to the next translator (NLLB) for that caption.
 *
 * Models are downloaded from Hugging Face the first time a pair is used, then run offline.
 * Text never leaves the server. License: CC-BY-4.0 (commercial use allowed, with attribution).
 */

/**
 * Pairs that run on Opus-MT (Xenova/opus-mt-{from}-{to}), as ISO 639-1 codes. Only pairs checked
 * against NLLB on conference-style sentences (2026-11-21) are listed; Opus-MT quality varies a lot
 * by pair, so every other pair stays on NLLB until it has been checked the same way.
 *
 * - Better than or equal to NLLB, 3 to 8x faster: ar, fr, es, de to and from English; zh to English.
 * - Worse than NLLB, so left out: hi-en and en-hi ("wait for the Eskimo"), ru-en and en-ru.
 * - Left out by design: en-zh writes only Simplified Chinese, and the router matches zh-Hant to a
 *   plain "zh" target. The multi-language models (en-mul, mul-en ...) need a target-language tag
 *   that the transformers.js tokenizer splits into ordinary text.
 */
export const OPUS_PAIRS: readonly string[] = ["ar-en", "de-en", "en-ar", "en-de", "en-es", "en-fr", "es-en", "fr-en", "zh-en"];
const PAIRS = new Set(OPUS_PAIRS);

const SOURCES = [...new Set(OPUS_PAIRS.map((p) => p.split("-")[0]!))].sort();
const TARGETS = [...new Set(OPUS_PAIRS.map((p) => p.split("-")[1]!))].sort();

/** The model pairs to run, in order, for from -> to; null when Opus-MT cannot do it. */
export function opusPlan(from: string, to: string): string[] | null {
  const a = baseLanguage(from);
  const b = baseLanguage(to);
  if (a === b) return [];
  if (PAIRS.has(`${a}-${b}`)) return [`${a}-${b}`];
  if (a !== "en" && b !== "en" && PAIRS.has(`${a}-en`) && PAIRS.has(`en-${b}`)) return [`${a}-en`, `en-${b}`];
  return null;
}

type TranslationPipeline = ((text: string, options?: { max_new_tokens?: number }) => Promise<{ translation_text: string }[]>) & {
  dispose?: () => Promise<void>;
};

export interface OpusOptions {
  cacheDir: string;
  /** Loaded pair models kept in memory (about 300 MB each); the least recently used is unloaded. */
  maxLoaded?: number;
  log?: (msg: string) => void;
}

export class OpusTranslator implements Translator {
  readonly id = "opus";
  private readonly loaded = new Map<string, Promise<TranslationPipeline>>();
  /** ONNX Runtime sessions are used one call at a time. */
  private queue: Promise<unknown> = Promise.resolve();

  constructor(private readonly opts: OpusOptions) {}

  capabilities(): TranslatorCapabilities {
    return { sources: SOURCES, targets: TARGETS, glossary: false };
  }

  async translate(req: TranslateRequest): Promise<string> {
    if (!req.from) throw new Error("Opus-MT needs a known source language");
    const target = bestMatch(req.to, TARGETS) ?? req.to;
    const plan = opusPlan(req.from, target);
    if (!plan) throw new Error(`Opus-MT has no model for ${req.from} -> ${req.to}`);
    if (plan.length === 0) return req.text;

    // Load (and on first use download) outside the queue, so a download does not hold up
    // captions for pairs that are already loaded.
    const pipes = await Promise.all(plan.map((pair) => this.load(pair)));
    const run = async () => {
      let sentences = splitSentences(req.text);
      for (const [i, pair] of plan.entries()) {
        const pipe = pipes[i]!;
        const out: string[] = [];
        for (const sentence of sentences) {
          req.signal?.throwIfAborted();
          const maxTokens = Math.min(400, Math.max(32, Math.ceil(sentence.length * 1.5)));
          const [first] = await pipe(sentence, { max_new_tokens: maxTokens });
          const text = (first?.translation_text ?? "").trim();
          if (text) out.push(text);
        }
        // One sentence can come back as two ("Welcome, everyone. Today ..."); split again so the
        // second model sees single sentences too.
        sentences = out.flatMap(splitSentences);
      }
      return joinSentences(sentences, target);
    };
    const result = this.queue.then(run, run);
    this.queue = result.catch(() => undefined);
    return result;
  }

  private load(pair: string): Promise<TranslationPipeline> {
    const existing = this.loaded.get(pair);
    if (existing) {
      // Most recently used goes to the end.
      this.loaded.delete(pair);
      this.loaded.set(pair, existing);
      return existing;
    }
    const model = `Xenova/opus-mt-${pair}`;
    const promise = (async () => {
      const started = Date.now();
      const { pipeline, env } = await import("@huggingface/transformers");
      env.cacheDir = this.opts.cacheDir;
      env.allowLocalModels = true;
      const pipe = (await pipeline("translation", model, { dtype: "q8" })) as unknown as TranslationPipeline;
      this.opts.log?.(`Opus-MT ${pair} ready in ${Date.now() - started} ms`);
      return pipe;
    })();
    promise.catch(() => this.loaded.delete(pair)); // allow a retry after a failed download
    this.loaded.set(pair, promise);

    const max = this.opts.maxLoaded ?? 4;
    while (this.loaded.size > max) {
      const [oldest, evicted] = this.loaded.entries().next().value!;
      this.loaded.delete(oldest);
      // Unload after any queued call that may still be using it.
      void this.queue.then(() => evicted).then((p) => p.dispose?.()).catch(() => undefined);
    }
    return promise;
  }
}
