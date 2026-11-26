"use client";

import { useEffect, useState } from "react";

/** "Hello" in a few of the languages the app handles; Bub cycles through them while idle. */
export const GREETINGS = ["Hello", "Hola", "مرحبا", "नमस्ते", "你好", "Bonjour"] as const;

export type BubMood = "idle" | "talking" | "walking";

interface BubProps {
  size?: number;
  mood?: BubMood;
  /** A word shown as Bub's mouth. "cycle" rotates through GREETINGS. */
  word?: string | "cycle" | null;
  waving?: boolean;
  className?: string;
}

/**
 * Bub, the app's guide: a speech bubble with eyes and feet. Drawn inline so it costs no
 * requests, inherits the palette, and needs no asset handling under the CSP.
 * Purely decorative to assistive tech; the guide's words are rendered as text elsewhere.
 */
export function Bub({ size = 88, mood = "idle", word = null, waving = false, className = "" }: BubProps) {
  const cycled = useGreeting(word === "cycle");
  const mouthWord = word === "cycle" ? cycled : word;

  return (
    <svg
      aria-hidden
      width={size}
      height={size * (124 / 120)}
      viewBox="0 0 120 124"
      className={`overflow-visible ${mood === "walking" ? "animate-bub-hop" : "animate-bub-bob"} ${className}`}
    >
      <ellipse cx="60" cy="119" rx="28" ry="3.5" fill="rgb(6 9 16 / 0.45)" />

      {/* Legs and feet */}
      <path d="M48 88 L46 106 M72 88 L74 106" stroke="var(--color-fg)" strokeWidth="4" strokeLinecap="round" />
      <ellipse cx="44" cy="109" rx="9" ry="5" fill="var(--color-accent)" />
      <ellipse cx="76" cy="109" rx="9" ry="5" fill="var(--color-accent)" />

      {/* Waving hand, behind the body */}
      <g className={waving ? "animate-bub-wave" : ""} style={{ transformOrigin: "104px 58px" }}>
        <path d="M104 58 L114 44" stroke="var(--color-fg)" strokeWidth="4" strokeLinecap="round" />
        <circle cx="115" cy="42" r="6" fill="var(--color-fg)" />
      </g>

      {/* Body: a speech bubble with its tail at the lower left */}
      <path
        d="M40 8 H80 A32 32 0 0 1 112 40 V56 A32 32 0 0 1 80 88 H42 L22 104 L28 84 A32 32 0 0 1 8 56 V40 A32 32 0 0 1 40 8 Z"
        fill="var(--color-fg)"
      />

      {/* Eyes */}
      <g className="animate-bub-blink" style={{ transformOrigin: "60px 38px" }}>
        <ellipse cx="44" cy="38" rx="6" ry="7.5" fill="var(--color-bg)" />
        <ellipse cx="76" cy="38" rx="6" ry="7.5" fill="var(--color-bg)" />
        <circle cx="46" cy="35" r="2" fill="var(--color-fg)" />
        <circle cx="78" cy="35" r="2" fill="var(--color-fg)" />
      </g>

      {/* Cheeks */}
      <circle cx="30" cy="54" r="5" fill="var(--color-accent)" opacity="0.4" />
      <circle cx="90" cy="54" r="5" fill="var(--color-accent)" opacity="0.4" />

      {/* Mouth: a word, a talking mouth, or a smile */}
      {mouthWord ? (
        <text
          key={mouthWord}
          x="60"
          y="70"
          textAnchor="middle"
          fontSize="15"
          fontWeight="700"
          fill="var(--color-bg)"
          className="animate-bub-word"
          style={{ fontFamily: "var(--font-sans)" }}
        >
          {mouthWord}
        </text>
      ) : mood === "talking" ? (
        <ellipse
          cx="60"
          cy="62"
          rx="7"
          ry="5"
          fill="var(--color-bg)"
          className="animate-bub-talk"
          style={{ transformOrigin: "60px 62px" }}
        />
      ) : (
        <path d="M51 58 Q60 67 69 58" stroke="var(--color-bg)" strokeWidth="3.5" fill="none" strokeLinecap="round" />
      )}
    </svg>
  );
}

/** Rotate through GREETINGS every 1.6 s, unless the reader prefers reduced motion. */
function useGreeting(active: boolean): string {
  const [i, setI] = useState(0);
  useEffect(() => {
    if (!active || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const id = setInterval(() => setI((n) => (n + 1) % GREETINGS.length), 1600);
    return () => clearInterval(id);
  }, [active]);
  return GREETINGS[i] as string;
}
