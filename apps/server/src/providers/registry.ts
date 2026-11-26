import type { SpeechToText, SpeechTranslation, Translator } from "@lt/shared/interfaces";
import type { Config } from "../config";
import type { ProviderRegistry } from "../routing/router";
import { EchoSpeechToText, EchoSpeechTranslation, EchoTranslator } from "./echo/echo";
import { resolveModelDir } from "./local/model-dir";
import { NllbTranslator } from "./local/nllb";
import { WhisperSpeechToText } from "./local/whisper";

/**
 * Builds provider instances from configuration. A provider is only constructed when some route
 * in ROUTE_PRIORITY references it, so missing keys for unused providers are not an error.
 */
export type RegistryConfig = Pick<Config, "ROUTE_PRIORITY" | "ECHO_LANGUAGES" | "ECHO_FAIL_AFTER_FINALS"> &
  Partial<Pick<Config, "WHISPER_URL" | "NLLB_MODEL" | "NLLB_DTYPE" | "LOCAL_MODELS_DIR">>;

export function buildRegistry(
  config: RegistryConfig,
  log: (msg: string) => void = () => undefined,
  { warmUp = true }: { warmUp?: boolean } = {},
): ProviderRegistry {
  const ids = new Set(config.ROUTE_PRIORITY.flatMap((r) => r.split("+")));
  const speechTranslation = new Map<string, SpeechTranslation>();
  const stt = new Map<string, SpeechToText>();
  const translators = new Map<string, Translator>();

  const rotation = config.ECHO_LANGUAGES;
  if (ids.has("echo")) {
    speechTranslation.set(
      "echo",
      new EchoSpeechTranslation({ rotation, failAfterFinals: config.ECHO_FAIL_AFTER_FINALS }),
    );
  }
  if (ids.has("echo-stt")) stt.set("echo-stt", new EchoSpeechToText({ rotation }));
  if (ids.has("echo-translator")) translators.set("echo-translator", new EchoTranslator());

  if (ids.has("whisper")) stt.set("whisper", new WhisperSpeechToText({ url: config.WHISPER_URL ?? "http://127.0.0.1:8178" }));
  if (ids.has("nllb")) {
    const nllb = new NllbTranslator({
      model: config.NLLB_MODEL ?? "Xenova/nllb-200-distilled-600M",
      dtype: config.NLLB_DTYPE ?? "q8",
      cacheDir: resolveModelDir(config.LOCAL_MODELS_DIR ?? "models/hf"),
      log,
    });
    translators.set("nllb", nllb);
    // Load in the background so the first caption does not wait for a model load.
    if (warmUp) nllb.warmUp().catch((err: unknown) => log(`NLLB warm-up failed: ${(err as Error).message}`));
  }

  return { speechTranslation, stt, translators };
}

export interface ProviderNotice {
  id: string;
  name: string;
  /** True when audio or text leaves this server for an outside service. */
  thirdParty: boolean;
  privacyUrl: string | null;
}

const NOTICES: Record<string, ProviderNotice> = {
  echo: { id: "echo", name: "Echo test provider (runs on this server)", thirdParty: false, privacyUrl: null },
  "echo-stt": { id: "echo-stt", name: "Echo test recognizer (runs on this server)", thirdParty: false, privacyUrl: null },
  whisper: {
    id: "whisper",
    name: "Whisper speech recognition (runs on this server, no third party)",
    thirdParty: false,
    privacyUrl: null,
  },
  nllb: {
    id: "nllb",
    name: "NLLB-200 translation (runs on this server, no third party)",
    thirdParty: false,
    privacyUrl: null,
  },
  "echo-translator": {
    id: "echo-translator",
    name: "Echo test translator (runs on this server)",
    thirdParty: false,
    privacyUrl: null,
  },
};

/** What the consent screen tells users about where their audio goes. */
export function providerNotices(config: Pick<Config, "ROUTE_PRIORITY">): ProviderNotice[] {
  const ids = [...new Set(config.ROUTE_PRIORITY.flatMap((r) => r.split("+")))];
  return ids.map(
    (id) => NOTICES[id] ?? { id, name: id, thirdParty: true, privacyUrl: null },
  );
}
