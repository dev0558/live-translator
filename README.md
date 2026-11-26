# Live Translator

Live translated captions for talks in any language, as a mobile-first web app. Point a phone at
the speaker and read captions in your own language: grey while a sentence is still being
recognized, white once it is final, with the original next to the translation. Captions can
also be read aloud through earphones, and the session can be exported as `.txt` or `.md`.

The app is not built around a language pair. The spoken and caption languages come from
whatever the configured speech providers support, and the server picks a route for each pair.

## Status

| Step | Scope | State |
|---|---|---|
| 1 | Mic capture, 16 kHz resampling, 100 ms chunking, level meter | Done |
| 2 | WebSocket streaming, access code, limits, consent, CSP, file test mode, Docker | Done |
| 3 | Real speech provider | Done: local Whisper + NLLB-200, free, no keys, no third party ([Local models](#local-models-no-keys)). Cloud adapters not built |
| 4 | Caption UI, right-to-left, per-script fonts | Done |
| 5 | Language pickers, any-to-any routing, fallback | Done |
| 6 | Read-aloud, export, this README | Done |

Two provider setups ship:

- **Local models (real recognition and translation).**
  - Whisper (whisper.cpp, on the Mac's GPU) recognizes about 100 spoken languages with
    auto-detect.
  - Opus-MT translates the pairs where it tested as good as or better than NLLB (English with
    Arabic, French, Spanish and German, and Chinese to English), 3 to 8x faster. Pairs between
    those go through English.
  - NLLB-200 covers the remaining caption languages (200 in all), working from Opus-MT's English
    where it can.
  - Both translate one sentence at a time: given several at once they tend to drop some.
  - Everything runs on the server machine, needs no account or key, and no audio or text leaves
    it.
- **The echo provider** is a test double that returns fixed sentences in 17 languages. The
  browser tests and Docker use it. It needs no models and makes every pipeline stage
  deterministic.

## Quick start

Requirements: Node.js 22.12 or later (24 LTS recommended), pnpm 10 (`corepack enable`), and
Google Chrome for the browser tests. Docker Desktop only for the HTTPS / phone setup.

```sh
pnpm install
cp .env.example .env
openssl rand -base64 32        # paste as TOKEN_SECRET in .env
pnpm hash-code                 # type an access code (hidden); paste the printed line into .env
pnpm dev                       # backend on :8080, web on http://localhost:3000
```

Open http://localhost:3000, read and accept the notice, enter the access code, and press
**Start listening**. Speak in short bursts with pauses: each burst becomes one caption.

That runs on the echo provider (`ROUTE_PRIORITY=echo,echo-stt+echo-translator`). For real
recognition and translation, set up the [local models](#local-models-no-keys).

## Local models (no keys)

### One-time setup (macOS, Apple Silicon)

```sh
# 1. Build whisper.cpp's server with Metal (needs Xcode command line tools and CMake)
git clone --depth 1 --branch v1.9.5 https://github.com/ggml-org/whisper.cpp.git .tools/whisper.cpp
cmake -S .tools/whisper.cpp -B .tools/whisper.cpp/build -DCMAKE_BUILD_TYPE=Release -DGGML_METAL=ON
cmake --build .tools/whisper.cpp/build -j 8 --target whisper-server

# 2. Download a Whisper model (193 MB) and check it against the published SHA-256
curl -fL -o models/ggml-small-q5_1.bin https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-small-q5_1.bin
shasum -a 256 models/ggml-small-q5_1.bin   # compare with the hash shown on the Hugging Face file page

# 3. Download NLLB-200 (about 880 MB) and the common Opus-MT pairs (about 100 MB each), and run a
#    timing check. Other Opus-MT pairs download the first time they are used.
pnpm --filter @lt/server setup-local-models
```

### Running

```sh
.tools/whisper.cpp/build/bin/whisper-server -m models/ggml-small-q5_1.bin \
  --host 127.0.0.1 --port 8178 -l auto -t 4 --suppress-nst --no-language-probabilities
# in .env: ROUTE_PRIORITY=whisper+opus,whisper+nllb
pnpm dev
```

`whisper-server` listens on localhost only. The Node server loads NLLB at startup, which takes
about 9 s, and logs when it is ready.

### Measured results

Measured on an Apple M1 with 8 GB of memory, using `pnpm make-samples` clips streamed with
`pnpm stream-file` at real-time pace:

| Spoken | Detected | Grey partials | Final caption | Translation arrives | Quality |
|---|---|---|---|---|---|
| Arabic | ar | about 1.5 to 2 s | 3.1 s | 12 to 18 s | Good |
| Mandarin | zh-Hant | about 1.5 to 2 s | 4.5 s | 14.7 s | Good (Whisper writes Traditional characters) |
| Japanese | ja | about 1.5 to 2 s | 3.3 s | 6.8 s | Good |
| Hindi | hi | about 1.5 to 2 s | 12.0 s | 17.0 s | **Poor**: the small model mishears words |
| Spanish | es | about 1.5 to 2 s | 1.6 to 2.4 s | 5.3 to 6.3 s | Good |
| German | de | about 1.5 to 2 s | 1.9 to 2.9 s | 5.2 to 9.6 s | Good |

- **Hindi (2026-11-22):** the small model mishears Hindi badly ("तक्नी की सम्यलन" for
  "तकनीकी सम्मेलन") and its retries made finals take 17 to 19 s. With large-v3-turbo running as a
  second whisper-server for South Asian finals (`WHISPER_FINAL_URL`, started on :8179 by
  `scripts/start-local.sh` when `models/ggml-large-v3-turbo-q5_0.bin` exists;
  `WHISPER_FINAL_LANGUAGES=all` sends every language to it), the Hindi sample is recognized
  correctly and its final arrives in about 5 to 6 s. Other languages stay on the small model at
  2 to 4 s. Opus-MT's Hindi models were far worse than NLLB, so Hindi translates with NLLB.
- **Language switch:** a mid-talk switch (Arabic, then English, then Japanese) is detected per
  utterance.
- **Any-to-any:** Japanese to Assamese and English to Arabic both translate well.
- **With Opus-MT (2026-11-21):** the "Translation arrives" column above is NLLB only. With
  `whisper+opus,whisper+nllb`, translations into English arrive 2 to 4 s after speech (Arabic,
  Spanish, German), Arabic to French through English in about 3.5 s, and NLLB-only targets such
  as Traditional Chinese in about 6 to 7 s. NLLB alone had dropped whole clauses from multi-sentence
  captions (Arabic "Welcome everyone, today we'll talk about renewable energy in the region" came
  out as "Welcome to the region."); both translators now work sentence by sentence.

**Against the 2 s target:** the original-language captions are close to it on this machine.
Translations are not, because NLLB runs on the CPU at about 4 to 6 s per sentence.

The models I tried and rejected:

- Whisper large-v3-turbo is far more accurate (Hindi included) but takes 7 to 13 s per utterance
  on an M1.
- Shrinking its audio window made it fast but wrecked accuracy.
- ONNX Runtime's CoreML backend gave NLLB no speed-up.

On a faster Mac (M2 Pro or later) or a GPU server, use
`ggml-large-v3-turbo-q5_0.bin`.

### How the Whisper adapter streams

- It segments speech with an energy detector that follows the room's noise floor.
- About once a second it sends the utterance-so-far for a grey partial caption.
- At the end of each utterance it sends one request with Whisper's temperature fallback on,
  which repairs repetition loops.
- It drops Whisper's known silence hallucinations ("Thank you.", subtitle credits).
- It labels Chinese as Simplified or Traditional from the characters used.

### Licenses

- Whisper and whisper.cpp are MIT.
- Opus-MT models (Helsinki-NLP) are CC-BY-4.0: commercial use is allowed with attribution.
- **NLLB-200 weights are CC-BY-NC-4.0: non-commercial use only.** For commercial use, drop
  `whisper+nllb` from `ROUTE_PRIORITY` (captions are then limited to the Opus-MT languages) or
  add a commercial translator behind the same `Translator` interface.

## How it works

```mermaid
flowchart LR
  subgraph Browser["Browser (PWA)"]
    Mic["Microphone or audio file"] --> AW["AudioWorklet: mono, anti-aliased resample to 16 kHz, Int16"]
    AW --> Chunks["100 ms frames with sequence numbers"]
    Chunks --> WSC["WebSocket client: reconnect, backpressure, latency"]
    WSC --> UI["Captions: partial grey / final white, RTL, per-script fonts"]
    UI --> TTS["Read-aloud: on-device voices"]
    UI --> Export["Export .txt / .md"]
  end
  subgraph Edge["Caddy (TLS, one origin)"]
  end
  subgraph Server["Node server: Fastify + ws"]
    Gate["Upgrade checks: path, Origin, connect rate, concurrency"] --> Conn["Connection: single-use token, schema validation, quotas"]
    Conn --> Router["Router: all viable routes, best first"]
    Router --> Session["Session: provider stream, frame timeline, fallback"]
    Session --> Combined["Combined: speech to translated text"]
    Session --> Split["Split: speech to text, then translator chain"]
  end
  WSC <--> Edge <--> Gate
  Combined --> P1[("echo / future: Azure, Gemini, OpenAI")]
  Split --> P2[("echo-stt + echo-translator / future: Whisper, Deepgram + NLLB, Translator")]
```

1. **Capture.** The browser captures audio at the device rate (44.1 or 48 kHz). An AudioWorklet
   mixes it to mono and resamples it to 16 kHz with a windowed-sinc low-pass filter, so content
   above 8 kHz does not alias into the speech band. It then cuts the audio into 100 ms frames:
   a uint32 sequence number followed by 1600 Int16 samples, 3204 bytes in all. File test mode
   feeds the same chunker at real-time pace.
2. **Connect.** The client gets a single-use session token, opens the WebSocket, sends `hello`
   and then `config` (source and target language), and streams frames.
3. **Route.** The server resolves every route in `ROUTE_PRIORITY` that supports the pair and
   starts the first:
   - A **combined** route does recognition and translation in one stream.
   - A **split** route recognizes speech, then translates each final caption. Other configured
     translators are tried per caption if one fails or times out.
4. **Fall back.** If a provider fails with a retriable error mid-session, the session moves to
   the next route without dropping the connection and sends a `route` message.
5. **Captions.** Every caption carries `audioEndSeq`, the frame holding the end of that speech.
   The client computes latency as now minus the send time of that frame, so no clock
   synchronization is needed. The Debug panel shows p50/p95 against the 2 s target.

Message schemas are in `packages/shared/src/protocol.ts` and are validated on both ends.

## Providers

Providers implement the interfaces in `packages/shared/src/interfaces.ts`:

- `SpeechToText`: streaming recognition with language detection
- `SpeechTranslation`: speech to translated text in one stream, usually the lowest latency
- `Translator`: text to text
- `TextToSpeech`

Each declares its capabilities as BCP-47 lists. The language pickers, the routing and the table
below are all derived from those declarations.

To add a provider, without touching the UI:

1. Implement the interface in `apps/server/src/providers/<name>/`.
2. Run the shared contract tests against it (`apps/server/src/testing/speech-translation-contract.ts`).
3. Register it in `apps/server/src/providers/registry.ts`, along with a consent notice naming the
   service and its data-handling terms.
4. Reference it in `ROUTE_PRIORITY`. Keys come from env vars.

The consent screen asks again whenever the set of services that receive audio changes.

### Choosing a real provider

These were checked against the providers' current documentation in November 2026:

| Provider | One-stream speech translation | Auto-detect without a list | Coverage | Notes |
|---|---|---|---|---|
| Azure AI Speech | Yes; Live Interpreter (preview) | Live Interpreter yes; GA mode needs up to 10 candidates | 76 input languages / 143 locales; 100+ text targets | Phrase lists, short-lived tokens, 5 free hours/month. Planned primary, but needs keys |
| Google Chirp 3 | No (STT + Cloud Translation) | Yes (`auto`) | Very wide | Streaming; preview/GA status inconsistent across doc versions |
| OpenAI gpt-realtime-translate | Yes | Yes, 70+ inputs | **13 output languages** | Source transcript needs a second model |
| Gemini 3.5 Live Translate | Yes (speech to speech) | Yes, 70+ | 70+ | Preview; free AI Studio keys exist |
| Deepgram Nova-3 | No | `multi`: 55 languages, not Hindi | More in single-language mode | Very low latency and cost; keyterm prompting |
| Local Whisper + NLLB-200 | No | Yes, about 99 languages | NLLB: 200 languages | Free; runs on the server's own hardware; partials by re-transcribing a window |

Recommendation:

- **Without keys (built):** local Whisper plus NLLB as a split route. It costs nothing and no
  audio leaves the machine. Original-language captions arrive in about 2 to 3 s; translations
  take longer on a laptop (see the measurements above).
- **With an Azure account:** Azure Speech Translation as the combined route, with Azure STT plus
  Azure Translator as the split fallback.
- **With a free key:** Gemini Live Translate is the strongest cloud option for latency.

## Supported languages

<!-- languages:start -->

Generated by `pnpm gen:readme` for `ROUTE_PRIORITY=whisper+nllb`: 100 spoken
languages (with auto-detect), 200 caption languages.

| Language | Tag | Speech recognition | Captions via route |
|---|---|---|---|
| Acehnese | `ace` | - | split |
| Acehnese (Arabic) | `ace-Arab` | - | split |
| acm | `acm` | - | split |
| acq | `acq` | - | split |
| Afrikaans | `af` | yes | split |
| Akan | `ak` | - | split |
| Albanian | `sq` | yes | split |
| Amharic | `am` | yes | split |
| apc | `apc` | - | split |
| Arabic | `ar` | yes | split |
| Armenian | `hy` | yes | split |
| Assamese | `as` | yes | split |
| Asturian | `ast` | - | split |
| Awadhi | `awa` | - | split |
| Aymara | `ay` | - | split |
| azb | `azb` | - | split |
| Azerbaijani | `az` | yes | split |
| Balinese | `ban` | - | split |
| Bambara | `bm` | - | split |
| Bangla | `bn` | yes | split |
| Banjar | `bjn` | - | split |
| Banjar (Arabic) | `bjn-Arab` | - | split |
| Bashkir | `ba` | yes | split |
| Basque | `eu` | yes | split |
| Belarusian | `be` | yes | split |
| Bemba | `bem` | - | split |
| Bhojpuri | `bho` | - | split |
| Bosnian | `bs` | yes | split |
| Breton | `br` | yes | - |
| Buginese | `bug` | - | split |
| Bulgarian | `bg` | yes | split |
| Burmese | `my` | yes | split |
| Cantonese | `yue` | yes | split |
| Catalan | `ca` | yes | split |
| Cebuano | `ceb` | - | split |
| Central Atlas Tamazight (Tifinagh) | `tzm-Tfng` | - | split |
| Central Kurdish | `ckb` | - | split |
| Chinese | `zh` | yes | split |
| cjk | `cjk` | - | split |
| Crimean Tatar (Latin) | `crh-Latn` | - | split |
| Croatian | `hr` | yes | split |
| Czech | `cs` | yes | split |
| Danish | `da` | yes | split |
| Dari | `fa-AF` | - | split |
| Dinka | `din` | - | split |
| Dutch | `nl` | yes | split |
| Dyula | `dyu` | - | split |
| Dzongkha | `dz` | - | split |
| Egyptian Arabic | `arz` | - | split |
| English | `en` | yes | split |
| Esperanto | `eo` | - | split |
| Estonian | `et` | yes | split |
| Ewe | `ee` | - | split |
| Faroese | `fo` | yes | split |
| Fijian | `fj` | - | split |
| Filipino | `fil` | yes | split |
| Finnish | `fi` | yes | split |
| Fon | `fon` | - | split |
| French | `fr` | yes | split |
| Friulian | `fur` | - | split |
| fuv | `fuv` | - | split |
| Galician | `gl` | yes | split |
| Ganda | `lg` | - | split |
| Georgian | `ka` | yes | split |
| German | `de` | yes | split |
| Greek | `el` | yes | split |
| Guarani | `gn` | - | split |
| Gujarati | `gu` | yes | split |
| Haitian Creole | `ht` | yes | split |
| Hausa | `ha` | yes | split |
| Hawaiian | `haw` | yes | - |
| Hebrew | `he` | yes | split |
| Hindi | `hi` | yes | split |
| hne | `hne` | - | split |
| Hungarian | `hu` | yes | split |
| Icelandic | `is` | yes | split |
| Igbo | `ig` | - | split |
| Iloko | `ilo` | - | split |
| Indonesian | `id` | yes | split |
| Irish | `ga` | - | split |
| Italian | `it` | yes | split |
| Japanese | `ja` | yes | split |
| Javanese | `jv` | yes | split |
| Kabuverdianu | `kea` | - | split |
| Kabyle | `kab` | - | split |
| Kachin | `kac` | - | split |
| Kamba | `kam` | - | split |
| Kannada | `kn` | yes | split |
| Kanuri | `kr` | - | split |
| Kanuri (Arabic) | `kr-Arab` | - | split |
| Kashmiri | `ks` | - | split |
| Kashmiri (Devanagari) | `ks-Deva` | - | split |
| Kazakh | `kk` | yes | split |
| kbp | `kbp` | - | split |
| Khmer | `km` | yes | split |
| Kikuyu | `ki` | - | split |
| Kimbundu | `kmb` | - | split |
| Kinyarwanda | `rw` | - | split |
| Kongo | `kg` | - | split |
| Korean | `ko` | yes | - |
| Korean (Hangul) | `ko-Hang` | - | split |
| Kurdish | `ku` | - | split |
| Kyrgyz | `ky` | - | split |
| Lao | `lo` | yes | split |
| Latgalian | `ltg` | - | split |
| Latin | `la` | yes | - |
| Latvian | `lv` | yes | split |
| Ligurian | `lij` | - | split |
| Limburgish | `li` | - | split |
| Lingala | `ln` | yes | split |
| Lithuanian | `lt` | yes | split |
| Lombard | `lmo` | - | split |
| Luba-Lulua | `lua` | - | split |
| Luo | `luo` | - | split |
| Luxembourgish | `lb` | yes | split |
| Macedonian | `mk` | yes | split |
| Magahi | `mag` | - | split |
| Maithili | `mai` | - | split |
| Malagasy | `mg` | yes | split |
| Malay | `ms` | yes | split |
| Malayalam | `ml` | yes | split |
| Maltese | `mt` | yes | split |
| Manipuri | `mni` | - | split |
| Māori | `mi` | yes | split |
| Marathi | `mr` | yes | split |
| Minangkabau | `min` | - | split |
| Mizo | `lus` | - | split |
| Mongolian | `mn` | yes | split |
| Moroccan Arabic | `ary` | - | split |
| Mossi | `mos` | - | split |
| Najdi Arabic | `ars` | - | split |
| Nepali | `ne` | yes | split |
| Northern Sotho | `nso` | - | split |
| Norwegian | `no` | yes | - |
| Norwegian Bokmål | `nb` | - | split |
| Norwegian Nynorsk | `nn` | yes | split |
| Nuer | `nus` | - | split |
| Nyanja | `ny` | - | split |
| Occitan | `oc` | yes | split |
| Odia | `or` | - | split |
| Oromo | `om` | - | split |
| Pangasinan | `pag` | - | split |
| Papiamento | `pap` | - | split |
| Pashto | `ps` | yes | - |
| pbt | `pbt` | - | split |
| Persian | `fa` | yes | split |
| Polish | `pl` | yes | split |
| Portuguese | `pt` | yes | split |
| Punjabi | `pa` | yes | split |
| quy | `quy` | - | split |
| Romanian | `ro` | yes | split |
| Rundi | `rn` | - | split |
| Russian | `ru` | yes | split |
| Samoan | `sm` | - | split |
| Sango | `sg` | - | split |
| Sanskrit | `sa` | yes | split |
| Santali (Bangla) | `sat-Beng` | - | split |
| Sardinian | `sc` | - | split |
| Scottish Gaelic | `gd` | - | split |
| Serbian | `sr` | yes | split |
| Shan | `shn` | - | split |
| Shona | `sn` | yes | split |
| Sicilian | `scn` | - | split |
| Silesian | `szl` | - | split |
| Sindhi | `sd` | yes | split |
| Sinhala | `si` | yes | split |
| Slovak | `sk` | yes | split |
| Slovenian | `sl` | yes | split |
| Somali | `so` | yes | split |
| Southern Sotho | `st` | - | split |
| Spanish | `es` | yes | split |
| Sundanese | `su` | yes | split |
| Swahili | `sw` | yes | split |
| Swati | `ss` | - | split |
| Swedish | `sv` | yes | split |
| Tajik | `tg` | yes | split |
| Tamil | `ta` | yes | split |
| taq | `taq` | - | split |
| taq (Tifinagh) | `taq-Tfng` | - | split |
| Tatar | `tt` | yes | split |
| Telugu | `te` | yes | split |
| Thai | `th` | yes | split |
| Tibetan | `bo` | yes | split |
| Tigrinya | `ti` | - | split |
| Tok Pisin | `tpi` | - | split |
| Traditional Chinese | `zh-Hant` | - | split |
| Tsonga | `ts` | - | split |
| Tswana | `tn` | - | split |
| Tumbuka | `tum` | - | split |
| Tunisian Arabic | `aeb` | - | split |
| Turkish | `tr` | yes | split |
| Turkmen | `tk` | yes | split |
| Ukrainian | `uk` | yes | split |
| Umbundu | `umb` | - | split |
| Urdu | `ur` | yes | split |
| Uyghur | `ug` | - | split |
| Uzbek | `uz` | yes | split |
| Venetian | `vec` | - | split |
| Vietnamese | `vi` | yes | split |
| Waray | `war` | - | split |
| Welsh | `cy` | yes | split |
| Wolof | `wo` | - | split |
| Xhosa | `xh` | - | split |
| Yiddish | `yi` | yes | split |
| Yoruba | `yo` | yes | split |
| Zulu | `zu` | - | split |

Read-aloud uses the device's own voices, so it depends on the phone or computer, not on the
provider; the app hides the option and explains why when no on-device voice exists.

<!-- languages:end -->

## Cost per hour of speech

| Option | Approximate cost per hour | Basis |
|---|---|---|
| Echo provider | $0 | Test only, no real recognition |
| Local Whisper + NLLB (built) | $0 in fees | Your hardware and electricity; measured above |
| Read-aloud (on-device voices) | $0 | Runs on the listener's device |
| OpenAI gpt-realtime-translate | about $2.04, or about $3.06 with the original transcript | $0.034/min; transcript via Realtime Whisper at $0.017/min |
| Gemini 3.5 Live Translate (preview) | about $2.21 | 25 audio tokens/s, about $0.0368/min; preview pricing may change |
| Deepgram Nova-3 streaming, recognition only | about $0.29 to $0.55, plus translation | $0.0048 to $0.0092/min; published figures conflict |
| Machine translation of the captions | about $0.50 to $1.00 | About 50,000 characters per hour of speech at typical per-million-character prices |
| Azure Speech Translation | **not verified** | The pricing pages returned no figures during research; use the Azure pricing calculator |

Limits that bound the cost:

- **Per session:** an audio byte cap per minute, an idle timeout and a maximum session length.
- **Per server:** a global `DAILY_AUDIO_MINUTES_BUDGET`, which defaults to 10 hours a day.

## Using the app

- **Languages.**
  - "Speaker" defaults to Auto-detect, which follows mid-talk switches; "Captions in" defaults to
    the browser language.
  - Search matches either name or the BCP-47 code and ignores accents.
  - Choices and recent picks are remembered on the device. Changing a language mid-session
    reconfigures the running session, and earlier captions stay.
  - `?source=..&target=..` in the URL overrides the choice for one page load.
- **Reading.**
  - The view can show the translation, both, or the original. "Both" is side by side on wide
    screens.
  - Text size has five steps. Scrolling up, or pressing **Hold**, stops auto-scroll, and
    **Jump to live** returns.
  - A label marks each change of speaker language.
- **Read-aloud.** Off by default. It reads final captions only, in order, and drops older
  captions if speech falls behind. It uses on-device voices only. When there is no on-device
  voice for the caption language, the option is replaced by an explanation. Use earphones so
  the microphone does not pick the speech back up.
- **Export.** After a session ends, **Export .txt** or **Export .md** saves the final captions
  with timestamps, the detected language, and the translation. Recognized text is escaped in
  Markdown so it cannot become HTML or formatting.
- **File test mode.** **Stream a file** plays any audio file to the server at real-time pace.
  `pnpm make-samples` generates spoken WAVs with the Mac's built-in voices: Arabic, Mandarin,
  Japanese, Hindi, Spanish, German, Hebrew, Thai, English, plus an Arabic, English and Japanese
  switch. These are clean synthetic voices, not venue audio. The CLI streams any WAV file and
  prints latency:

  ```sh
  LT_ACCESS_CODE=... pnpm stream-file --synthetic --bursts 3
  LT_ACCESS_CODE=... pnpm stream-file talk.wav --target en    # convert others: ffmpeg -i in.mp3 -ac 1 -ar 16000 talk.wav
  ```

## Scripts and fonts

Each caption's writing system is detected from its own text; the language tag only tells
Simplified, Traditional and Japanese Han apart. The script decides the caption's direction
(`dir="rtl"` for Arabic, Hebrew, Thaana and others), its font and its line height.

Fonts are self-hosted Noto families covering 28 scripts, including CJK, Devanagari,
Bengali/Assamese, Arabic, Hebrew, Thai, Tamil, Ethiopic, Cyrillic and Greek. Urdu uses Nastaliq.
A family's stylesheet is linked only when a caption in that script appears, and the browser
downloads only the `unicode-range` slices it renders. `apps/web/scripts/build-fonts.mjs` copies
the 400-weight WOFF2 files at build time, 10.7 MB on disk for all families.

## Security model

- **Keys.** Provider keys live only in the server environment. The browser never receives
  provider keys or provider tokens; audio goes through the server.
- **Access.**
  - A shared access code, stored only as an scrypt hash, is exchanged for an HttpOnly,
    SameSite=Strict grant cookie scoped to `/api`.
  - Each socket needs a fresh session token minted from the grant: HMAC-signed, valid for 60 s,
    single use, bound to the client IP, and sent in the first message rather than the URL.
- **Before the handshake.** Upgrades are rejected for a wrong path, an Origin not in an exact
  allowlist, too many connects per IP, or too many concurrent sessions per IP or globally.
- **Input validation.**
  - Every text message is size-checked, then parsed with a strict zod schema; unknown fields are
    rejected.
  - Language codes are canonical BCP-47, and frames are length-checked.
  - State-changing HTTP routes require an allowed Origin.
- **Cost controls.** Per-socket message rate, an audio byte cap per sliding minute (which rejects
  faster-than-real-time audio), idle timeout, maximum session length, and a global daily budget.
  All are set by env vars.
- **Privacy.**
  - No audio or transcripts are stored server-side.
  - Logs carry no caption text, cookies or raw IPs; only keyed IP hashes.
  - Caddy's access log drops Cookie and Set-Cookie.
  - Read-aloud never uses network voices.
  - Captions stay in the browser unless exported.
- **Headers.**
  - Pages get a per-request nonce CSP: `script-src` is `'self'` plus the nonce, with no
    `unsafe-inline` or `unsafe-eval` in production.
  - Also: `frame-ancestors 'none'`, a `Permissions-Policy` limited to the microphone, COOP/CORP,
    `nosniff` and `no-referrer`.
  - API responses get `default-src 'none'` and `no-store`. Caddy adds HSTS.
  - The browser tests fail on any CSP violation, in both dev and production builds.
- **Consent.** The consent screen lists the services that receive audio, taken from the server's
  configuration, and asks again when that list changes.

## Testing

```sh
pnpm test                         # unit and integration tests (Vitest)
pnpm typecheck
LT_ACCESS_CODE=... pnpm e2e       # end-to-end tests in your installed Google Chrome
```

`pnpm e2e` starts its own stack on ports 3100 and 8180, independent of `pnpm dev`. That stack is
the backend with the echo routes plus a production build of the web app, so the strict production
CSP is what gets tested.

- **Unit and integration tests** cover:
  - the resampler (frequency, level, aliasing rejection, block-size independence), chunker,
    frame codec and WAV
  - the protocol schemas, including hostile inputs, and BCP-47 handling
  - script detection, plus fixture integrity per language
  - tokens, the access code, rate limits and quotas
  - the router and session fallback, with the provider contract run against the echo provider
  - the WebSocket gateway end to end on a real socket: auth, limits, routing, fallback, and a
    mid-session language change
  - read-aloud voice choice and queueing, and export formatting and escaping
- **End-to-end tests** feed a generated WAV in as Chrome's microphone and check:
  - caption direction, `lang` attributes and the loaded font for nine scripts
  - view modes, scroll hold, and the pickers (search, recents, a mid-session change, a split-only
    language)
  - read-aloud, with a recording speech engine
  - export downloads
  - zero CSP violations
- **Fallback by hand.** Set `ECHO_FAIL_AFTER_FINALS=2` to see it live: after two captions the
  combined route fails and the session continues on the split route.

## Deployment

### Free hosting on Hugging Face Spaces

A free Docker Space (CPU basic: 2 vCPU, 16 GB RAM) runs the whole app from one image,
`docker/space.Dockerfile`: whisper.cpp, the backend, the web app and Caddy on port 7860, with
the translation models baked in. The GitHub Action `.github/workflows/space.yml` copies this
repository to the Space on every push to `main`, and the Space rebuilds itself.

Trade-offs: 2 shared vCPUs make captions trail the speaker by much more than on a Mac, two talks
at a time at most, and the Space sleeps after about two days without visitors (the first visit
then takes a minute or two).

1. On huggingface.co: **New Space**, SDK **Docker**, template **Blank**, hardware **CPU basic
   (free)**, visibility **Public**. Note its id, for example `your-hf-name/live-translator`.
2. In the Space's **Settings > Variables and secrets**, add a secret `ACCESS_CODE`: the code
   listeners type (8+ characters). The container hashes it at start-up and makes its own token
   key. Optionally add `TOKEN_SECRET` too, so visitors stay signed in across Space restarts.
3. On huggingface.co: **Settings > Access Tokens > Create new token**, type **Fine-grained**, with
   write access to that one Space only.
4. In this GitHub repository's **Settings > Secrets and variables > Actions**, add the secret
   `HF_TOKEN` (the token from step 3) and the variable `HF_SPACE` (the id from step 1).
5. **Actions > Deploy to Hugging Face Space > Run workflow.** The first build takes about 15 to 25
   minutes.

Open the app at `https://<owner>-<space>.hf.space`, not on the Space page: the app refuses to be
framed, and the microphone needs the direct address.

### Coolify

**Coolify, with the real models.** `docker-compose.coolify.yml` runs the whole app
on one server's CPU: whisper.cpp for recognition, Opus-MT and NLLB for translation, a small Caddy
router that keeps `/api` and `/ws` on the same origin, and Coolify's proxy for HTTPS.

The server needs at least 8 GB RAM and 4 vCPU (dedicated vCPU if you can). A CPU is several times
slower than the Mac's GPU, so captions trail the speaker by more than they do locally, and a 4 vCPU
machine handles about 2 or 3 talks at once.

1. In Coolify: **New resource > Public repository**, this repository, build pack **Docker Compose**,
   compose file `/docker-compose.coolify.yml`.
2. Give the `router` service your domain (for example `https://live.example.com`) and point the
   domain's DNS at the server.
3. Create the access code hash on the server rather than on a laptop. In Coolify's terminal for the
   server, after the first build:

   ```sh
   docker run --rm -it --entrypoint node "$(docker images --format '{{.Repository}}:{{.Tag}}' | grep -m1 server)" dist/hash-code.mjs
   ```

   It asks for the code without echoing it and prints `ACCESS_CODE_HASH=...`.
4. Under **Environment Variables**, set:
   - `PUBLIC_ORIGIN` to the domain from step 2, with `https://`
   - `ACCESS_CODE_HASH` to the value from step 3

   Coolify generates and keeps `SERVICE_BASE64_64_TOKENSECRET` (the token key) itself.
5. Deploy. On the first start the server downloads the translation models (about 1.5 GB) into the
   `models` volume, so the first translations take a few minutes; later starts load them from the
   volume in seconds.

Optional settings: `MAX_CONCURRENT_SESSIONS` (3), `DAILY_AUDIO_MINUTES_BUDGET` (600),
`WHISPER_THREADS` (4), `WHISPER_PARTIAL_INTERVAL_MS` (2500), `WHISPER_TIMEOUT_MS` (90000).
The whisper image builds for the CPU of the machine that builds it; that is right when Coolify
builds on the server itself.

**Single VPS with the echo test provider.** Point a DNS name at the server, then set these in `.env`:

- `SITE_ADDRESS=live.example.com`
- `DOCKER_ALLOWED_ORIGINS=https://live.example.com`
- fresh values for `TOKEN_SECRET` and `ACCESS_CODE_HASH`

Then run:

```sh
docker compose up -d --build
```

Caddy obtains a certificate automatically and serves the app, `/api` and `/ws` from one origin.
Only ports 80 and 443 are published. The app containers run read-only, with no capabilities and
`no-new-privileges`.

**Container service.** Run the two images, `docker/web.Dockerfile` and
`docker/server.Dockerfile`, behind the platform's TLS load balancer. Route `/api/*` and `/ws` to
the server and everything else to the web image. Set `TRUST_PROXY_HOPS` to the number of proxies
in front of the server, and make sure the balancer allows long-lived WebSockets.

Rate limits, token replay protection and the daily budget are in memory. That's fine for one
server instance; more than one needs those stores moved to Redis behind the existing interfaces.

`docker-compose.yml` runs the echo routes by default (`DOCKER_ROUTE_PRIORITY`); use
`docker-compose.coolify.yml` above for the real models. On a Mac, run the models natively instead
(`./scripts/start-local.sh`): Docker on macOS cannot use the GPU, and Docker Desktop's default
4 GB of memory is not enough for the translators.

**Testing on a phone with the local models.** Run `pnpm dev` and `whisper-server` natively, and
put Caddy in front of them with HTTPS on port 8443:

1. In `.env`, set `PHONE_SITE_ADDRESS=192.168.x.y` (your Mac's LAN IP) and add
   `https://192.168.x.y:8443` to `ALLOWED_ORIGINS`.
2. Put `DEV_ALLOWED_ORIGINS=192.168.x.y` in `apps/web/.env.development.local`.
3. Start the proxy:

   ```sh
   docker compose --profile phone up -d caddy-phone
   docker compose cp caddy-phone:/data/caddy/pki/authorities/local/root.crt ./caddy-root.crt
   ```

4. Install `caddy-root.crt` on the phone and trust it:
   - **iOS:** Settings > General > VPN & Device Management, then Settings > General > About >
     Certificate Trust Settings.
   - **Android:** Settings > Security > Encryption & credentials > Install a certificate.
5. Open `https://192.168.x.y:8443`.

For the full Docker stack on a LAN instead, set `SITE_ADDRESS=localhost, 192.168.x.y`,
`DEFAULT_SNI=192.168.x.y`, and add `https://192.168.x.y` to `DOCKER_ALLOWED_ORIGINS`.

`.env.example` documents every setting.

## Phase 2 design

The code already has seams for these:

- **Broadcast mode.** `TranslationSession.onSegment` is where recognition and translation split.
  A host session would run recognition once and publish segments. Each listener subscribes with
  their own caption language, and a cache keyed on (segment, target, glossary version) means ten
  Hindi readers cost one translation. A listener joins with a QR code carrying a signed invite
  that mints session tokens like the access grant does.
- **Phrase hints and glossary.** `config.phraseHints` is already validated and passed to
  providers. `TranslateRequest.keepVerbatim` carries do-not-translate terms to translators.
- **Noise handling.** The worklet already reports level every 50 ms; a "move closer" warning is
  a threshold on that stream.
- **Offline fallback.** The provider interfaces are isomorphic, so an in-browser Whisper on WebGPU
  can implement `SpeechToText` and become a client-side route.

## Known limitations

- **Local-model speed.** On an M1 with 8 GB, translations arrive about 5 to 15 s after speech,
  well above the 2 s target. Hindi recognition with the small Whisper model is poor. Chinese
  comes out in Traditional characters, and is labelled as such.
- **CPU servers.** Whisper on a CPU is several times slower than on Apple's GPU, so a hosted copy
  (Hugging Face Space or `docker-compose.coolify.yml`) trails the speaker further. Both were only tested in
  Docker on an 8 GB M1, which was swapping: there, captions arrived 45 to 100 s late. Expect much
  better on a dedicated 4 vCPU / 8 GB server, but measure it before relying on it.
- **NLLB license.** The NLLB-200 weights are non-commercial only.
- **NLLB quality.** Languages that only NLLB writes (Chinese, Japanese, Urdu, Turkish and
  others) are weaker than the Opus-MT ones, especially for short greetings.
- **Echo provider.** Its sentences are fixed test strings that I wrote and native speakers haven't
  reviewed. Its extra caption languages are visibly fake (`[fr-FR] ...`).
- **Testing gaps.**
  - Tested in Chrome on macOS: headless, and through the phone proxy at the LAN address.
  - Safari, iOS and Android have not been tested on real devices.
- **Language names** come from the browser, so some languages lack a native name in some browsers
  (Chrome has none for Assamese).

## Layout

```
apps/web            Next.js app (App Router, Tailwind, next-intl)
  proxy.ts          per-request nonce Content-Security-Policy
  components/       live session, captions, language picker, read-aloud, consent
  lib/audio/        microphone, file source, AudioWorklet (bundled by esbuild)
  lib/ws/           caption WebSocket client
  lib/tts/          voice choice and read-aloud queue
  lib/export/       transcript export
apps/server         Fastify + ws server
  src/security/     access code, tokens, rate limits, quotas, origin and IP handling
  src/ws/           upgrade gateway and per-connection state machine
  src/routing/      route resolution and capability summaries
  src/pipeline/     session (fallback, timeline)
  src/providers/    provider adapters (echo; local Whisper and NLLB) and registry
packages/shared     shared code: resampler, chunker, frames, protocol, BCP-47, scripts
scripts/            CLI file streamer, sample generator, README and provider-language generators
e2e/                Playwright tests (Chrome, fake microphone)
docker/             Dockerfiles and Caddyfile
```

## Sources

Provider research (November 2026):

- Azure:
  - [language identification](https://learn.microsoft.com/azure/ai-services/speech-service/language-identification)
  - [speech translation](https://learn.microsoft.com/en-us/azure/ai-services/speech-service/speech-translation)
  - [Live Interpreter preview](https://tech.slator.com/microsoft-live-interpreter-api-ai-live-speech-translation/)
  - [pricing](https://azure.microsoft.com/en-us/pricing/details/speech/)
- Google: [Chirp 3](https://docs.cloud.google.com/speech-to-text/docs/models/chirp-3)
- OpenAI:
  - [realtime translation](https://developers.openai.com/api/docs/guides/realtime-translation)
  - [gpt-realtime-translate](https://developers.openai.com/api/docs/models/gpt-realtime-translate)
  - [third-party comparison](https://soniox.com/compare-translation/openai)
- Gemini:
  - [Live Translate](https://ai.google.dev/gemini-api/docs/live-api/live-translate)
  - [model page](https://docs.cloud.google.com/gemini-enterprise-agent-platform/models/gemini/3-5-live-translate)
- Deepgram:
  - [multilingual changelog](https://developers.deepgram.com/changelog/2026/7/21)
  - [pricing](https://deepgram.com/pricing)
