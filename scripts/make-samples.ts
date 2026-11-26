// Generates spoken test samples with macOS's built-in voices (`say`), converted to 16 kHz mono
// WAV with `afconvert`. No downloads, no third parties. These are clean synthetic voices: good
// for checking the pipeline and language handling, not a substitute for real venue audio.
//
//   pnpm make-samples        -> samples/<tag>.wav, samples/switch-ar-en-ja.wav
import { execFileSync } from "node:child_process";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { decodeWav, encodeWav, floatToInt16, StreamingResampler } from "@lt/shared/audio";

/** Same meaning in every language, so translations can be compared against the English line. */
export const SAMPLES: { tag: string; voice: string; text: string }[] = [
  {
    tag: "en-US",
    voice: "Samantha",
    text: "Welcome to the technology conference. Today we will talk about artificial intelligence and cloud computing.",
  },
  { tag: "ar", voice: "Majed", text: "مرحبا بكم في مؤتمر التقنية. سنتحدث اليوم عن الذكاء الاصطناعي والحوسبة السحابية." },
  { tag: "zh-CN", voice: "Tingting", text: "欢迎来到技术大会。今天我们将讨论人工智能和云计算。" },
  { tag: "ja-JP", voice: "Kyoko", text: "技術カンファレンスへようこそ。今日は人工知能とクラウドコンピューティングについてお話しします。" },
  {
    tag: "hi-IN",
    voice: "Lekha",
    text: "तकनीकी सम्मेलन में आपका स्वागत है। आज हम कृत्रिम बुद्धिमत्ता और क्लाउड कंप्यूटिंग के बारे में बात करेंगे।",
  },
  {
    tag: "es-ES",
    voice: "Mónica",
    text: "Bienvenidos a la conferencia de tecnología. Hoy hablaremos de inteligencia artificial y computación en la nube.",
  },
  {
    tag: "de-DE",
    voice: "Anna",
    text: "Willkommen zur Technologiekonferenz. Heute sprechen wir über künstliche Intelligenz und Cloud Computing.",
  },
  { tag: "he-IL", voice: "Carmit", text: "ברוכים הבאים לכנס הטכנולוגיה. היום נדבר על בינה מלאכותית ומחשוב ענן." },
  { tag: "th-TH", voice: "Kanya", text: "ยินดีต้อนรับสู่งานประชุมเทคโนโลยี วันนี้เราจะพูดถึงปัญญาประดิษฐ์และการประมวลผลแบบคลาวด์" },
];

const RATE = 16_000;

async function synthesize(s: (typeof SAMPLES)[number]): Promise<Int16Array> {
  const aiff = `samples/.${s.tag}.aiff`;
  const wav = `samples/${s.tag}.wav`;
  // execFile with an argument array: the text never passes through a shell.
  execFileSync("say", ["-v", s.voice, "-o", aiff, s.text]);
  execFileSync("afconvert", ["-f", "WAVE", "-d", `LEI16@${RATE}`, "-c", "1", aiff, wav]);
  await rm(aiff);
  const decoded = decodeWav(await readFile(wav));
  const mono = decoded.sampleRate === RATE ? decoded.samples : new StreamingResampler(decoded.sampleRate, RATE).process(decoded.samples);
  return floatToInt16(mono);
}

await mkdir("samples", { recursive: true });
const pcm = new Map<string, Int16Array>();
for (const s of SAMPLES) {
  try {
    pcm.set(s.tag, await synthesize(s));
    console.log(`samples/${s.tag}.wav  (${s.voice})`);
  } catch {
    console.warn(`skipped ${s.tag}: voice "${s.voice}" is not installed (System Settings > Accessibility > Spoken Content)`);
  }
}

// Language switch mid-talk: Arabic, English, Japanese with short pauses between.
const parts = ["ar", "en-US", "ja-JP"].map((t) => pcm.get(t)).filter((p): p is Int16Array => p !== undefined);
if (parts.length === 3) {
  const gap = new Int16Array(RATE); // 1 s of silence
  const total = parts.reduce((n, p) => n + p.length + gap.length, 0);
  const out = new Int16Array(total);
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length + gap.length;
  }
  await writeFile("samples/switch-ar-en-ja.wav", Buffer.from(encodeWav(out, RATE)));
  console.log("samples/switch-ar-en-ja.wav  (language switch)");
}
