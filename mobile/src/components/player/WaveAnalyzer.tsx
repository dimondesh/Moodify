import { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import Animated, { useAnimatedProps, useSharedValue } from 'react-native-reanimated';
import Svg, { Path } from 'react-native-svg';
import { getAudioEngine } from '@/audio/RNAudioEngine';
import { useReducedMotion } from '@/hooks/useReducedMotion';
import { colors } from '@/theme';

const AnimatedPath = Animated.createAnimatedComponent(Path);

// Android only: iOS draws natively. Here every frame costs the JS and the UI
// thread, hence half the frames and points of a 60 fps, 1 pt line.
const FPS = 30;
/** Reduce Motion (in-app or OS): half the redraws, as the web. */
const REDUCED_MOTION_FPS = 15;
/** One point per this many pt. */
const PT_PER_POINT = 2;
/** The recent peak `fit` scales to falls by half in this many ms. */
const PEAK_HALF_LIFE_MS = 400;
/** Near silence stays near flat instead of blowing noise up. */
const MIN_PEAK = 0.08;

const flatLine = (width: number, height: number) => `M0 ${height / 2}H${width}`;

/**
 * Web: layout/WaveAnalyzer.tsx. The time-domain wave of what plays
 * (getByteTimeDomainData, one violet line).
 *
 * Cost: the loop runs only while `active` (the host passes "visible and
 * playing"); otherwise nothing ticks and the last shape stays, so the host
 * can fade it out without it snapping to a flat line first. Each frame the JS
 * thread reads the samples and builds a short path (one point per 2 pt
 * of width, x positions precomputed); it reaches the native view through a
 * shared value, without a React render.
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
  const [width, setWidth] = useState(0);
  const d = useSharedValue(flatLine(0, height));

  useEffect(() => {
    // Inactive: the last shape stays while it fades out.
    if (width <= 0 || !active) return;
    const analyser = getAudioEngine().effects.analyser;
    const data = new Uint8Array(analyser.fftSize);
    const points = Math.max(2, Math.round(width / PT_PER_POINT));
    const stride = data.length / points;
    const xs = Array.from({ length: points }, (_, i) =>
      String(Math.round(((i * width) / (points - 1)) * 10) / 10),
    );
    const mid = height / 2;
    // The stroke stays inside the box.
    const reach = mid - strokeWidth / 2;
    const interval = 1000 / (reducedMotion ? REDUCED_MOTION_FPS : FPS);
    const decay = Math.pow(0.5, interval / PEAK_HALF_LIFE_MS);
    let envelope = 0;
    let last = 0;

    let frame = requestAnimationFrame(function draw(now) {
      frame = requestAnimationFrame(draw);
      // Small tolerance: frames jitter around their period (120 Hz displays tick twice).
      if (now - last < interval - 1) return;
      last = now;
      analyser.getByteTimeDomainData(data);
      let scale = 1 / 128;
      if (fit) {
        let peak = 0;
        for (let i = 0; i < points; i++) {
          const v = Math.abs(data[(i * stride) | 0] - 128);
          if (v > peak) peak = v;
        }
        envelope = Math.max(peak / 128, envelope * decay);
        scale = 1 / (128 * Math.max(envelope, MIN_PEAK));
      }
      let path = '';
      for (let i = 0; i < points; i++) {
        let v = (data[(i * stride) | 0] - 128) * scale;
        if (v > 1) v = 1;
        else if (v < -1) v = -1;
        path += (i === 0 ? 'M' : 'L') + xs[i] + ' ' + Math.round((mid + v * reach) * 10) / 10;
      }
      d.set(path);
    });
    return () => cancelAnimationFrame(frame);
  }, [active, width, height, strokeWidth, fit, reducedMotion, d]);

  const animatedProps = useAnimatedProps(() => ({ d: d.value }));

  return (
    <View
      testID="wave-analyzer"
      style={[styles.box, { height }]}
      onLayout={(e) => setWidth(Math.floor(e.nativeEvent.layout.width))}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants">
      {width > 0 ? (
        <Svg width={width} height={height}>
          <AnimatedPath
            animatedProps={animatedProps}
            stroke={colors.primary}
            strokeWidth={strokeWidth}
            strokeLinejoin="round"
            fill="none"
          />
        </Svg>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  box: { width: '100%', overflow: 'hidden' },
});
