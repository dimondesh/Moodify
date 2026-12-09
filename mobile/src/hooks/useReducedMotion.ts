import { useReducedMotion as useSystemReducedMotion } from 'react-native-reanimated';
import { useAudioSettingsStore } from '@/player/useAudioSettingsStore';

/** Web: hooks/useReducedMotion. The in-app "Reduce motion" setting or the OS one. */
export function useReducedMotion(): boolean {
  const setting = useAudioSettingsStore((s) => s.isReduceMotionEnabled);
  const system = useSystemReducedMotion();
  return setting || system;
}
