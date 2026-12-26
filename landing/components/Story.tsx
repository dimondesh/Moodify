"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { Scene } from "@/components/Scene";
import { restingProgress, STEPS, type SceneState } from "@/lib/story";

const VOICE_STEP = 1;

interface Props {
  bar: ReactNode;
  steps: ReactNode[];
  voiceLabel: string;
  /** Names of the button that stops the movement. */
  motion: { pause: string; play: string };
}

/** The first screen stays in place while the page scrolls under it, and the scroll plays the scene. */
export function Story({ bar, steps, voiceLabel, motion }: Props) {
  const trackRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const state = useRef<SceneState>({ progress: 0, raw: 0, voice: true, paused: false });
  const [voice, setVoice] = useState(true);
  const [paused, setPaused] = useState(false);

  const switchVoice = (on: boolean) => {
    state.current.voice = on;
    setVoice(on);
  };

  const pause = () => {
    state.current.paused = !paused;
    setPaused(!paused);
  };

  useEffect(() => {
    const track = trackRef.current;
    const stage = stageRef.current;
    if (!track || !stage) return;
    const texts = [...stage.querySelectorAll<HTMLElement>(".step")];
    const reduced = matchMedia("(prefers-reduced-motion: reduce)");
    let past = false;

    const update = () => {
      const room = track.offsetHeight - stage.offsetHeight;
      const raw = Math.min(Math.max(-track.getBoundingClientRect().top / room, 0), 1) * STEPS;
      const now = reduced.matches ? Math.round(restingProgress(raw)) : restingProgress(raw);
      state.current.progress = now;
      state.current.raw = reduced.matches ? Math.min(now + 1, STEPS) : raw;
      // The scroll turns the voice off once; after that it is the switch's.
      const reached = raw > VOICE_STEP - 0.05;
      if (reached !== past) {
        past = reached;
        state.current.voice = !reached;
        setVoice(!reached);
      }
      texts.forEach((text, i) => {
        // One text is gone before the next one comes.
        const shown = Math.max(1 - Math.abs(now - i) * 2.4, 0);
        text.style.opacity = String(shown);
        text.style.setProperty("--away", String(now - i));
        // Not `visibility`: screen readers read every step, wherever the page is scrolled.
        text.style.pointerEvents = shown > 0.5 ? "" : "none";
      });
    };

    // The keyboard may reach a button of a step that is not on the screen: go there.
    const onFocus = (event: FocusEvent) => {
      const i = texts.findIndex((text) => text.contains(event.target as Node));
      if (i < 0 || Number(texts[i].style.opacity) > 0.5) return;
      const top = track.getBoundingClientRect().top + scrollY;
      scrollTo({ top: top + ((track.offsetHeight - stage.offsetHeight) * i) / STEPS, behavior: "instant" });
    };

    update();
    stage.addEventListener("focusin", onFocus);
    addEventListener("scroll", update, { passive: true });
    addEventListener("resize", update);
    return () => {
      stage.removeEventListener("focusin", onFocus);
      removeEventListener("scroll", update);
      removeEventListener("resize", update);
    };
  }, []);

  return (
    <div className="story" ref={trackRef}>
      <div className="stage" ref={stageRef}>
        <Scene state={state} />
        {bar}
        {steps.map((step, i) => (
          <section className={`step step-${i}`} key={i} style={i ? { opacity: 0, pointerEvents: "none" } : undefined}>
            {step}
            {i === VOICE_STEP ? (
              <button
                className="voice"
                type="button"
                role="switch"
                aria-checked={voice}
                onClick={() => switchVoice(!voice)}
              >
                {voiceLabel}
                <i aria-hidden />
              </button>
            ) : null}
          </section>
        ))}
        <button className="motion" type="button" aria-label={paused ? motion.play : motion.pause} onClick={pause}>
          <svg viewBox="0 0 20 20" aria-hidden>
            <path d={paused ? "M6 3.5v13l11-6.5z" : "M5 3.5h3.6v13H5zM11.4 3.5H15v13h-3.6z"} />
          </svg>
        </button>
      </div>
    </div>
  );
}
