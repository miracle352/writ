// Scroll-driven motion for the site, with no animation library: one
// requestAnimationFrame-throttled listener per element, CSS variables for the
// cheap parts, and React state only when something discrete changes.
// Everything turns itself off under prefers-reduced-motion.

import { type RefObject, useEffect, useState } from "react";

export function useReducedMotion(): boolean {
  const query = "(prefers-reduced-motion: reduce)";
  const [reduce, setReduce] = useState(() => typeof window !== "undefined" && window.matchMedia(query).matches);
  useEffect(() => {
    const m = window.matchMedia(query);
    const on = () => setReduce(m.matches);
    m.addEventListener("change", on);
    return () => m.removeEventListener("change", on);
  }, []);
  return reduce;
}

const clamp01 = (x: number) => (x < 0 ? 0 : x > 1 ? 1 : x);

/**
 * Calls `onProgress` with 0..1 as the element scrolls.
 * - "pin": 0 when its top reaches the viewport top, 1 when its bottom reaches
 *   the viewport bottom (for a tall section with a sticky child).
 * - "through": 0 when its top enters at the bottom, 1 when its middle reaches
 *   the viewport's upper third.
 * - "exit": 0 while its top is at the viewport top, 1 once it has scrolled
 *   its own height out.
 */
export function useScrollProgress(
  ref: RefObject<HTMLElement>,
  mode: "pin" | "through" | "exit",
  onProgress: (p: number) => void,
  enabled = true,
) {
  useEffect(() => {
    const el = ref.current;
    if (!el || !enabled) return;
    let frame = 0;
    const measure = () => {
      frame = 0;
      const r = el.getBoundingClientRect();
      const vh = window.innerHeight;
      let p: number;
      if (mode === "pin") p = -r.top / Math.max(1, r.height - vh);
      else if (mode === "exit") p = -r.top / Math.max(1, r.height);
      else p = (vh - r.top) / Math.max(1, vh - vh / 3 + r.height / 2);
      onProgress(clamp01(p));
    };
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(measure);
    };
    measure();
    window.addEventListener("scroll", schedule, { passive: true });
    window.addEventListener("resize", schedule);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("scroll", schedule);
      window.removeEventListener("resize", schedule);
    };
    // onProgress is expected to be stable (a ref setter or a state setter).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ref, mode, enabled]);
}

/** True once the element has come into view (stays true). */
export function useSeen(ref: RefObject<HTMLElement>, threshold = 0.25): boolean {
  const [seen, setSeen] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el || seen) return;
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setSeen(true);
          io.disconnect();
        }
      },
      { threshold },
    );
    io.observe(el);
    return () => io.disconnect();
  }, [ref, seen, threshold]);
  return seen;
}

const easeOut = (t: number) => 1 - Math.pow(1 - t, 3);

/**
 * Counts every number in `text` up from zero once `run` is true, keeping the
 * words around them ("183.5 ADA and 290 tUSD"). Returns the text to show.
 */
export function useCountUp(text: string, run: boolean, ms = 1100): string {
  const [out, setOut] = useState(text);
  useEffect(() => {
    if (!run) {
      setOut(text);
      return;
    }
    const parts = text.split(/(\d[\d,]*(?:\.\d+)?)/);
    const nums = parts.map((p, i) => (i % 2 === 1 ? Number(p.replace(/,/g, "")) : null));
    if (!nums.some((n) => n !== null && n > 0)) {
      setOut(text);
      return;
    }
    const decimals = parts.map((p, i) => (i % 2 === 1 ? (p.split(".")[1] ?? "").length : 0));
    const grouped = parts.map((p) => p.includes(","));
    let frame = 0;
    const t0 = performance.now();
    const tick = (now: number) => {
      const k = easeOut(Math.min(1, (now - t0) / ms));
      setOut(
        parts
          .map((p, i) => {
            const n = nums[i];
            if (n === null || n === undefined) return p;
            const v = n * k;
            return v.toLocaleString("en-US", {
              minimumFractionDigits: decimals[i],
              maximumFractionDigits: decimals[i],
              useGrouping: grouped[i] || n >= 1000,
            });
          })
          .join(""),
      );
      if (k < 1) frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [text, run, ms]);
  return out;
}
