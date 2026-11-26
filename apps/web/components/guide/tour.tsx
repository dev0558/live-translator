"use client";

import { useTranslations } from "next-intl";
import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { type GuideName, hasSeenGuide, markGuideSeen } from "@/lib/storage/prefs";
import { Bub, type BubMood } from "./bub";

export interface TourStep {
  /** CSS selector of the element Bub explains; null for a step with nothing to point at. */
  target: string | null;
  text: string;
  /** "on": Bub stands exactly where the target is (its resting spot). Default: perched on top of it. */
  place?: "on" | "perch";
  word?: string | "cycle" | null;
  wave?: boolean;
}

interface TourProps {
  name: GuideName;
  steps: TourStep[];
  /** Start on its own the first time this device opens the screen. */
  autoStart: boolean;
  /** Increment to replay the tour ("Show me around"). */
  runToken: number;
  /** Where Bub rests between tours; it walks there at the end. Without one it walks off screen. */
  home?: string;
  onActiveChange?: (active: boolean) => void;
}

const BUB_W = 76;
const BUB_H = BUB_W * (124 / 120);
const WALK_MS = 650;
const WORD_MS = 55;
const GAP = 8;

interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

const reducedMotion = () =>
  typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/**
 * A short guided tour led by Bub. Bub walks to each part of the screen and stands on it; the
 * words appear in a caption-style panel (bottom of the screen, or top when the thing being
 * explained is down there). Non-modal: the page stays usable, Escape or Skip ends it, and
 * it is shown once per device.
 */
export function Tour({ name, steps, autoStart, runToken, home, onActiveChange }: TourProps) {
  const t = useTranslations("guide");
  const titleId = useId();
  const [active, setActive] = useState(false);
  const [index, setIndex] = useState(0);
  const [bub, setBub] = useState({ x: -200, y: 0 });
  const [mood, setMood] = useState<BubMood>("walking");
  const [spot, setSpot] = useState<Box | null>(null);
  const [panelTop, setPanelTop] = useState(false);
  const [shown, setShown] = useState(0);
  const [leaving, setLeaving] = useState(false);
  const panelRef = useRef<HTMLDivElement>(null);
  const nextRef = useRef<HTMLButtonElement>(null);
  const returnFocus = useRef<HTMLElement | null>(null);
  const walkTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const step = steps[index];
  const words = step ? step.text.split(" ") : [];
  const typing = shown < words.length;

  const start = useCallback(() => {
    returnFocus.current = document.activeElement as HTMLElement | null;
    // Enter from the resting spot if there is one, else from just off the right edge.
    const homeEl = home ? document.querySelector(home) : null;
    const r = homeEl?.getBoundingClientRect();
    setBub(r ? { x: r.left, y: r.top } : { x: window.innerWidth + 20, y: window.innerHeight * 0.4 });
    setIndex(0);
    setLeaving(false);
    setActive(true);
  }, [home]);

  // First visit: wait until the first target exists (the page may still be loading), then start.
  useEffect(() => {
    if (!autoStart || hasSeenGuide(name)) return;
    const first = steps.find((s) => s.target)?.target;
    let tries = 0;
    const id = setInterval(() => {
      tries++;
      if (!first || document.querySelector(first) || tries > 30) {
        clearInterval(id);
        start();
      }
    }, 100);
    return () => clearInterval(id);
    // The start decision is made once per screen; steps and start() are deliberately not deps.
  }, [autoStart, name]);

  useEffect(() => {
    if (runToken > 0) start();
  }, [runToken, start]);

  useEffect(() => onActiveChange?.(active), [active, onActiveChange]);

  const walkTo = useCallback((pos: { x: number; y: number }, then?: () => void) => {
    if (walkTimer.current) clearTimeout(walkTimer.current);
    setMood("walking");
    setBub(pos);
    walkTimer.current = setTimeout(
      () => {
        setMood("talking");
        then?.();
      },
      reducedMotion() ? 0 : WALK_MS,
    );
  }, []);

  /** Measure the target, scroll it into the free area, and work out where Bub and the panel go. */
  const layout = useCallback(
    (moveBub: boolean) => {
      if (!step) return;
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const panelH = (panelRef.current?.offsetHeight ?? 170) + 24;
      const el = step.target ? document.querySelector<HTMLElement>(step.target) : null;

      if (!el) {
        setSpot(null);
        setPanelTop(false);
        if (moveBub) walkTo({ x: vw / 2 - BUB_W / 2, y: Math.max(GAP, (vh - panelH) / 2 - BUB_H / 2) });
        return;
      }

      let r = el.getBoundingClientRect();
      // A large area (the caption list) is explained from inside it rather than perched on.
      const big = r.height > vh * 0.45;
      // Bring it into the area above the panel when the page can scroll.
      const freeBottom = vh - panelH;
      if (big) {
        // Show its top part, just under any sticky header.
        if (r.top < 0 || r.top > freeBottom / 2) {
          window.scrollBy({ top: r.top - 80, behavior: "instant" as ScrollBehavior });
          r = el.getBoundingClientRect();
        }
      } else if (r.top < BUB_H + GAP || r.bottom > freeBottom) {
        const delta = r.top - Math.max(BUB_H + GAP * 2, (freeBottom - r.height) / 2);
        window.scrollBy({ top: delta, behavior: "instant" as ScrollBehavior });
        r = el.getBoundingClientRect();
      }
      // Still under the panel (a screen that does not scroll): move the panel to the top.
      const top = !big && r.bottom > freeBottom;
      setPanelTop(top);
      setSpot(step.place === "on" ? null : { x: r.left - 6, y: r.top - 6, w: r.width + 12, h: r.height + 12 });
      if (!moveBub) return;

      let pos: { x: number; y: number };
      if (step.place === "on") {
        pos = { x: r.left, y: r.top };
      } else if (big) {
        pos = {
          x: Math.min(r.right - BUB_W - 24, vw - BUB_W - GAP),
          y: Math.max(GAP, Math.min(r.top + 32, freeBottom - BUB_H)),
        };
      } else {
        const x = r.width < BUB_W + 24 ? r.left + r.width / 2 - BUB_W / 2 : r.right - BUB_W - 14;
        // Feet on the target's top edge; below it when there is no room above.
        const above = r.top - BUB_H + 10;
        const minY = top ? panelH : GAP;
        const y = above >= minY ? above : r.bottom - 6;
        pos = {
          x: Math.min(Math.max(GAP, x), vw - BUB_W - GAP),
          y: Math.min(Math.max(minY, y), (top ? vh : vh - panelH) - BUB_H),
        };
      }
      walkTo(pos);
    },
    [step, walkTo],
  );
  // Parents may rebuild the steps on every render; only a change of step should move Bub.
  const layoutRef = useRef(layout);
  layoutRef.current = layout;

  // New step: walk there and start "typing" the words.
  useLayoutEffect(() => {
    if (!active || leaving) return;
    setShown(reducedMotion() ? Number.MAX_SAFE_INTEGER : 0);
    layoutRef.current(true);
    nextRef.current?.focus({ preventScroll: true });
  }, [active, index, leaving]);

  // Words appear one at a time, like a live caption.
  useEffect(() => {
    if (!active || leaving || !typing || mood === "walking") return;
    const id = setTimeout(() => setShown((n) => n + 1), WORD_MS);
    return () => clearTimeout(id);
  }, [active, leaving, typing, shown, mood]);

  // Keep the outline on its target while the page scrolls or resizes.
  useEffect(() => {
    if (!active || leaving) return;
    let frame = 0;
    const onChange = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => layoutRef.current(false));
    };
    window.addEventListener("resize", onChange);
    window.addEventListener("scroll", onChange, { passive: true });
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("resize", onChange);
      window.removeEventListener("scroll", onChange);
    };
  }, [active, leaving]);

  const end = useCallback(() => {
    markGuideSeen(name);
    setLeaving(true);
    setSpot(null);
    const homeEl = home ? document.querySelector(home) : null;
    const r = homeEl?.getBoundingClientRect();
    const exit = r ? { x: r.left, y: r.top } : { x: window.innerWidth + 20, y: bub.y };
    walkTo(exit, () => {
      setActive(false);
      setLeaving(false);
      setMood("idle");
      returnFocus.current?.focus?.({ preventScroll: true });
    });
  }, [name, home, bub.y, walkTo]);

  const next = () => {
    if (typing) {
      setShown(words.length); // First press finishes the sentence.
      return;
    }
    if (index < steps.length - 1) setIndex(index + 1);
    else end();
  };
  const back = () => index > 0 && setIndex(index - 1);

  useEffect(() => {
    if (!active) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") end();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [active, end]);

  useEffect(
    () => () => {
      if (walkTimer.current) clearTimeout(walkTimer.current);
    },
    [],
  );

  if (!active || !step) return null;
  const last = index === steps.length - 1;
  const motion = reducedMotion() ? "" : "transition-transform duration-[650ms] ease-[cubic-bezier(.45,.05,.3,1)]";

  return (
    <>
      {spot && (
        <div
          aria-hidden
          className="pointer-events-none fixed z-40 rounded-2xl border-2 border-accent shadow-[0_0_0_9999px_rgb(6_9_16/0.5)] transition-all duration-500"
          style={{ left: spot.x, top: spot.y, width: spot.w, height: spot.h }}
        />
      )}

      <div
        aria-hidden
        className={`pointer-events-none fixed top-0 left-0 z-50 ${motion}`}
        style={{ transform: `translate(${bub.x}px, ${bub.y}px)` }}
      >
        <Bub
          size={BUB_W}
          mood={leaving ? "walking" : mood}
          word={mood === "walking" ? null : (step.word ?? null)}
          waving={!!step.wave && mood !== "walking"}
        />
      </div>

      {!leaving && (
        <div
          ref={panelRef}
          role="dialog"
          aria-modal="false"
          aria-labelledby={titleId}
          className={`fixed inset-x-0 z-50 mx-auto w-[calc(100%-1.5rem)] max-w-xl rounded-2xl border border-border bg-surface p-5 shadow-[0_12px_40px_rgb(6_9_16/0.6)] ${
            panelTop ? "top-3" : "bottom-3"
          }`}
          style={{ marginBottom: panelTop ? undefined : "env(safe-area-inset-bottom)" }}
        >
          <h2 id={titleId} className="sr-only">
            {t("title")}
          </h2>
          {/* Screen readers get the whole sentence at once; the word-by-word reveal is visual. */}
          <p className="sr-only" aria-live="polite">
            {step.text}
          </p>
          <p aria-hidden className="min-h-[3.5rem] text-lg leading-snug">
            {words.slice(0, shown).join(" ")}
            {typing && (
              <span className="ms-1 inline-block h-[1em] w-[0.12em] animate-caret bg-accent align-[-0.12em]" />
            )}
          </p>
          <div className="mt-4 flex items-center gap-2">
            <span className="me-auto text-sm text-muted">
              {t("progress", { n: index + 1, total: steps.length })}
            </span>
            {!last && (
              <button type="button" onClick={end} className="min-h-11 rounded-xl px-3 text-muted underline underline-offset-4">
                {t("skip")}
              </button>
            )}
            {index > 0 && (
              <button type="button" onClick={back} className="min-h-11 rounded-xl border border-border px-4 font-semibold">
                {t("back")}
              </button>
            )}
            <button
              ref={nextRef}
              type="button"
              onClick={next}
              className="min-h-11 rounded-xl bg-fg px-5 font-semibold text-bg"
            >
              {last ? t("done") : t("next")}
            </button>
          </div>
        </div>
      )}
    </>
  );
}
