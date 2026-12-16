import type { AnalyserNode } from 'react-native-audio-api';
import { requireNativeView } from 'expo';
import { TurboModuleRegistry, type TurboModule, type ViewProps } from 'react-native';

/** iOS only: the wave drawn natively from the analyser, no JS per frame. */
export const WaveView = requireNativeView<
  ViewProps & {
    active: boolean;
    fit: boolean;
    reducedMotion: boolean;
    color: string;
    strokeWidth: number;
  }
>('WaveView');

/**
 * Hands the analyser to the native views. From then on they are its only
 * reader: its buffer takes one, so JS must not read it as well.
 */
export function attachWaveSource(analyser: AnalyserNode) {
  const host = globalThis as { __moodifyAttachWave?: (node: unknown) => void };
  if (!host.__moodifyAttachWave) {
    TurboModuleRegistry.get<TurboModule & { install(): boolean }>('MoodifyWaveBridge')?.install();
  }
  if (!host.__moodifyAttachWave) {
    console.warn('[wave] native bridge is missing: rebuild the app');
    return;
  }
  // `node` is the JSI object behind the wrapper (protected in the typings).
  host.__moodifyAttachWave((analyser as unknown as { node: unknown }).node);
}
