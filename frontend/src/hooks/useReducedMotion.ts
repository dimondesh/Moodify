import { useMediaQuery } from "@/hooks/useMediaQuery";
import { useAudioSettingsStore } from "@/lib/webAudio";

/** In-app "Reduce motion" setting or the OS `prefers-reduced-motion`. */
export function useReducedMotion(): boolean {
  const setting = useAudioSettingsStore((s) => s.isReduceMotionEnabled);
  const system = useMediaQuery("(prefers-reduced-motion: reduce)");
  return setting || system;
}
