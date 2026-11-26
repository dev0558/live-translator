import { pickVoice, type VoiceLike } from "./voices";

/** The subset of speechSynthesis used here, injectable for tests. */
export interface SynthLike<V extends VoiceLike = VoiceLike> {
  getVoices(): V[];
  speak(utterance: UtteranceLike<V>): void;
  cancel(): void;
}

export interface UtteranceLike<V extends VoiceLike = VoiceLike> {
  text: string;
  lang: string;
  voice: V | null;
  rate: number;
  volume: number;
  onend: (() => void) | null;
  onerror: (() => void) | null;
}

export interface SpeakerOptions {
  /** Unspoken captions kept waiting; older ones are dropped so speech stays near live. */
  maxQueue?: number;
  rate?: number;
}

/**
 * Reads final captions aloud, one at a time, in order. If speech falls behind the talk, the
 * oldest unspoken captions are dropped rather than letting the delay grow without bound.
 */
export class CaptionSpeaker<V extends VoiceLike = VoiceLike> {
  private queue: { text: string; lang: string }[] = [];
  private current: UtteranceLike<V> | null = null;
  private watchdog: ReturnType<typeof setTimeout> | null = null;
  private enabled = false;
  dropped = 0;
  failures = 0;

  constructor(
    private readonly synth: SynthLike<V>,
    private readonly makeUtterance: (text: string) => UtteranceLike<V>,
    private readonly opts: SpeakerOptions = {},
  ) {}

  voiceFor(lang: string): V | null {
    return pickVoice(this.synth.getVoices(), lang);
  }

  get isEnabled(): boolean {
    return this.enabled;
  }

  /**
   * Call from a user gesture: iOS Safari only allows speech that starts inside one, so a silent
   * utterance unlocks it for the captions that follow.
   */
  enable(): void {
    this.enabled = true;
    try {
      const primer = this.makeUtterance(" ");
      primer.volume = 0;
      this.synth.speak(primer);
    } catch {
      this.failures++;
    }
  }

  disable(): void {
    this.enabled = false;
    this.queue = [];
    this.finishCurrent();
    this.synth.cancel();
  }

  say(text: string, lang: string): void {
    if (!this.enabled || text.trim() === "") return;
    this.queue.push({ text, lang });
    const max = this.opts.maxQueue ?? 2;
    if (this.queue.length > max) {
      this.dropped += this.queue.length - max;
      this.queue.splice(0, this.queue.length - max);
    }
    this.pump();
  }

  get backlog(): number {
    return this.queue.length + (this.current ? 1 : 0);
  }

  private pump(): void {
    if (this.current || !this.enabled) return;
    const next = this.queue.shift();
    if (!next) return;
    const voice = this.voiceFor(next.lang);
    if (!voice) return this.pump();

    // Speech is optional: an engine error must never propagate into caption handling.
    try {
      const u = this.makeUtterance(next.text);
      u.lang = voice.lang;
      u.voice = voice;
      u.rate = this.opts.rate ?? 1.05;
      // Keep a reference until it ends: some engines drop end events for collected utterances.
      this.current = u;
      const done = () => {
        if (this.current !== u) return;
        this.finishCurrent();
        this.pump();
      };
      u.onend = done;
      u.onerror = done;
      // Some engines occasionally never fire end; do not let one lost event stall speech forever.
      this.watchdog = setTimeout(done, 5000 + next.text.length * 150);
      this.synth.speak(u);
    } catch {
      this.finishCurrent();
      this.failures++;
    }
  }

  private finishCurrent(): void {
    if (this.watchdog) clearTimeout(this.watchdog);
    this.watchdog = null;
    this.current = null;
  }
}
