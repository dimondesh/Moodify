import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import {
  blendEnd,
  blendFrame,
  getBlend,
  holdsUntilDrop,
  subscribeBlend,
  type Blend,
  type BlendFrame,
} from "@moodify/shared/player/blend";
import { useReducedMotion } from "./useReducedMotion";

/** The AutoMix blend and the side of its drop we are on: all texts change on the drop (in a quick one, with the song). */
export function useHeldBlend() {
  const running = useSyncExternalStore(subscribeBlend, getBlend);
  const reducedMotion = useReducedMotion();
  const blend = reducedMotion ? null : running;
  const [dropped, setDropped] = useState<{ blend: Blend | null; count: number }>(
    { blend: null, count: 0 },
  );

  useEffect(() => {
    if (!blend || !holdsUntilDrop(blend)) return;
    let frame = 0;
    const step = () => {
      if (blend.elapsed() < blend.drop) {
        frame = requestAnimationFrame(step);
        return;
      }
      setDropped((prev) => ({ blend, count: prev.count + 1 }));
    };
    step();
    return () => cancelAnimationFrame(frame);
  }, [blend]);

  return {
    blend,
    /** The blend before its drop: what is shown is still its outgoing song. */
    held:
      blend && holdsUntilDrop(blend) && dropped.blend !== blend ? blend : null,
    /** Goes up on every drop. */
    drops: dropped.count,
  };
}

/**
 * The AutoMix blend on the screen. `draw` gets every frame of it, and null when
 * it is over: put the styles back.
 */
export function useBlend(draw: (frame: BlendFrame | null) => void) {
  const state = useHeldBlend();
  const { blend } = state;
  const drawRef = useRef(draw);
  useEffect(() => {
    drawRef.current = draw;
  });

  useLayoutEffect(() => {
    if (!blend) return;
    const { quick, drop, sameCover } = blend;
    const end = blendEnd(quick, drop);
    let frame = 0;
    const step = () => {
      const t = blend.elapsed();
      drawRef.current(blendFrame(quick, drop, t, sameCover));
      if (t < end) frame = requestAnimationFrame(step);
    };
    step();
    return () => {
      cancelAnimationFrame(frame);
      drawRef.current(null);
    };
  }, [blend]);

  return state;
}
