import { useEffect } from 'react';
import { StyleSheet } from 'react-native';
import { attachWaveSource, WaveView } from '../../../modules/wave-view';
import { getAudioEngine } from '@/audio/RNAudioEngine';
import { useReducedMotion } from '@/hooks/useReducedMotion';
import { colors } from '@/theme';

/**
 * Web: layout/WaveAnalyzer.tsx. Drawn natively (modules/wave-view): the frames
 * cost no JS. Other platforms: WaveAnalyzer.tsx.
 */
export function WaveAnalyzer({
  active,
  height = 24,
  strokeWidth = 1.5,
  fit = false,
}: {
  active: boolean;
  height?: number;
  strokeWidth?: number;
  /**
   * Scale to the recent peak, so the loudest swings touch the top and bottom
   * edges whatever the track's level (web: raw samples, full scale = height).
   */
  fit?: boolean;
}) {
  const reducedMotion = useReducedMotion();

  useEffect(() => {
    attachWaveSource(getAudioEngine().effects.analyser);
  }, []);

  return (
    <WaveView
      testID="wave-analyzer"
      style={[styles.box, { height }]}
      active={active}
      fit={fit}
      reducedMotion={reducedMotion}
      color={colors.primary}
      strokeWidth={strokeWidth}
      accessibilityElementsHidden
    />
  );
}

const styles = StyleSheet.create({
  box: { width: '100%' },
});
