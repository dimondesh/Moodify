// src/hooks/useLyricsAutoScroll.ts

import { useCallback, useEffect, useRef, useState } from "react";
import type { LyricLine } from "@moodify/shared/lib/lyrics";

/** How long after the last user scroll the lyrics start following again. */
const RESUME_DELAY_MS = 3000;
/** Spring stiffness (1/s): higher is snappier, 7 settles in about 0.8 s. */
const SPRING_OMEGA = 7;

function getLineCenterTop(scrollEl: HTMLElement, index: number): number {
  const lineEl = scrollEl.querySelector(`.lyric-line-${index}`);
  if (!lineEl) return scrollEl.scrollTop;
  const s = scrollEl.getBoundingClientRect();
  const l = lineEl.getBoundingClientRect();
  return scrollEl.scrollTop + (l.top - s.top) - s.height / 2 + l.height / 2;
}

/**
 * Keeps the active lyric line centered, gliding to it on every line change.
 * Only real input (wheel, touch, scrollbar) pauses it: scroll events alone do
 * not count, since the animation fires them too.
 */
export function useLyricsAutoScroll({
  getScrollEl,
  lyrics,
  activeLineIndex,
  songId,
}: {
  getScrollEl: () => HTMLElement | null;
  lyrics: LyricLine[];
  /** -1 before the first line. */
  activeLineIndex: number;
  songId: string | undefined;
}) {
  const [isUserScrolling, setIsUserScrolling] = useState(false);
  const isUserScrollingRef = useRef(false);
  const resumeTimerRef = useRef<number | undefined>(undefined);
  const frameRef = useRef(0);
  const velocityRef = useRef(0);
  const hasPositionedRef = useRef(false);

  const stopAnimation = useCallback(() => {
    cancelAnimationFrame(frameRef.current);
    velocityRef.current = 0;
  }, []);

  const glideTo = useCallback((scrollEl: HTMLElement, top: number) => {
    // Velocity survives a new target, so quick lines blend into one movement.
    cancelAnimationFrame(frameRef.current);
    const target = Math.max(
      0,
      Math.min(top, scrollEl.scrollHeight - scrollEl.clientHeight),
    );
    let position = scrollEl.scrollTop;
    let last = performance.now();

    const step = (now: number) => {
      // Critically damped spring, exact solution: stable at any frame rate.
      const dt = Math.max(0, now - last) / 1000;
      last = now;
      const offset = position - target;
      const k = velocityRef.current + SPRING_OMEGA * offset;
      const decay = Math.exp(-SPRING_OMEGA * dt);
      position = target + (offset + k * dt) * decay;
      velocityRef.current =
        (velocityRef.current - SPRING_OMEGA * k * dt) * decay;

      if (
        Math.abs(position - target) < 0.5 &&
        Math.abs(velocityRef.current) < 5
      ) {
        scrollEl.scrollTop = target;
        velocityRef.current = 0;
        return;
      }
      scrollEl.scrollTop = position;
      frameRef.current = requestAnimationFrame(step);
    };
    frameRef.current = requestAnimationFrame(step);
  }, []);

  const resume = useCallback(() => {
    window.clearTimeout(resumeTimerRef.current);
    isUserScrollingRef.current = false;
    setIsUserScrolling(false);
  }, []);

  useEffect(() => resume(), [songId, resume]);

  useEffect(() => {
    const scrollEl = getScrollEl();
    if (!scrollEl || lyrics.length === 0 || isUserScrolling) return;

    const top =
      activeLineIndex < 0 ? 0 : getLineCenterTop(scrollEl, activeLineIndex);

    if (
      !hasPositionedRef.current ||
      window.matchMedia("(prefers-reduced-motion: reduce)").matches
    ) {
      hasPositionedRef.current = true;
      stopAnimation();
      scrollEl.scrollTop = top;
      return;
    }
    glideTo(scrollEl, top);
  }, [
    activeLineIndex,
    lyrics,
    isUserScrolling,
    getScrollEl,
    glideTo,
    stopAnimation,
  ]);

  const hasLyrics = lyrics.length > 0;
  useEffect(() => {
    const scrollEl = getScrollEl();
    if (!scrollEl || !hasLyrics) return;
    // The Radix scrollbar is a sibling of its viewport.
    const root = scrollEl.parentElement;

    const pause = () => {
      stopAnimation();
      isUserScrollingRef.current = true;
      setIsUserScrolling(true);
      window.clearTimeout(resumeTimerRef.current);
    };
    const pauseThenResume = () => {
      pause();
      resumeTimerRef.current = window.setTimeout(resume, RESUME_DELAY_MS);
    };
    // Touch momentum and scrollbar drags keep the pause alive.
    const onScroll = () => {
      if (isUserScrollingRef.current) pauseThenResume();
    };
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Element;
      if (target.closest('[data-slot="scroll-area-scrollbar"]')) {
        pauseThenResume();
      }
    };

    const passive = { passive: true };
    scrollEl.addEventListener("wheel", pauseThenResume, passive);
    scrollEl.addEventListener("touchmove", pause, passive);
    scrollEl.addEventListener("touchend", onScroll, passive);
    scrollEl.addEventListener("touchcancel", onScroll, passive);
    scrollEl.addEventListener("scroll", onScroll, passive);
    root?.addEventListener("pointerdown", onPointerDown);

    return () => {
      scrollEl.removeEventListener("wheel", pauseThenResume);
      scrollEl.removeEventListener("touchmove", pause);
      scrollEl.removeEventListener("touchend", onScroll);
      scrollEl.removeEventListener("touchcancel", onScroll);
      scrollEl.removeEventListener("scroll", onScroll);
      root?.removeEventListener("pointerdown", onPointerDown);
    };
  }, [getScrollEl, hasLyrics, resume, stopAnimation]);

  useEffect(
    () => () => {
      cancelAnimationFrame(frameRef.current);
      window.clearTimeout(resumeTimerRef.current);
    },
    [],
  );

  return { resume };
}
