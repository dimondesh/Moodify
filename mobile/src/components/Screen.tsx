import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { useIsFocused, usePathname } from 'expo-router';
import Animated from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { colors, spacing, typography } from '@/theme';
import { AccountButton } from './AccountButton';
import { WaveAnalyzer } from './player/WaveAnalyzer';
import { useReducedMotion } from '@/hooks/useReducedMotion';
import { useAudioSettingsStore } from '@/player/useAudioSettingsStore';
import { usePlayerStore } from '@/player/usePlayerStore';

/** Tab screen shell: safe area, large title, content below. */
export function Screen({
  title,
  right,
  padded = true,
  children,
}: {
  title: string;
  /** Buttons on the title row. */
  right?: ReactNode;
  /** False for content that pads itself (edge-to-edge carousels). */
  padded?: boolean;
  children?: ReactNode;
}) {
  // Plain padding, not SafeAreaView: its insets must not change while the
  // account drawer moves the screen.
  const insets = useSafeAreaInsets();
  return (
    <View
      style={[
        styles.safe,
        { paddingTop: insets.top, paddingLeft: insets.left, paddingRight: insets.right },
      ]}>
      <View style={styles.header}>
        <TitleOrWave title={title} />
        {right ? <View style={styles.right}>{right}</View> : null}
        <AccountButton />
      </View>
      <View style={[styles.body, padded && styles.padded]}>{children}</View>
    </View>
  );
}

/**
 * The title, and in its place the wave (web: the wave in the top bar) while
 * music plays; pausing crossfades back to the title. The title keeps its
 * place in the layout (header height, screen readers). The three tab roots
 * stay mounted: only the focused one runs the wave. When the player or a
 * sheet opens over the screen the wave stops, so it fades out (the title stays
 * hidden) and fades back in on close; after another tab it is just there.
 */
function TitleOrWave({ title }: { title: string }) {
  const hasSong = usePlayerStore((s) => !!s.currentSong);
  const isPlaying = usePlayerStore((s) => s.isPlaying);
  const enabled = useAudioSettingsStore((s) => s.waveAnalyzerEnabled);
  const focused = useIsFocused();
  const reducedMotion = useReducedMotion();
  const mounted = hasSong && enabled;
  const showWave = mounted && isPlaying;
  const active = showWave && focused;
  const overlay = OVERLAYS.has(usePathname().split('/')[1] ?? '');
  const waveVisible = showWave && (focused || !overlay);
  const fade = reducedMotion ? null : styles.fade;
  return (
    <View style={styles.titleSlot}>
      <Animated.Text
        accessibilityRole="header"
        numberOfLines={1}
        style={[styles.title, fade, { opacity: showWave ? 0 : 1 }]}>
        {title}
      </Animated.Text>
      {mounted ? (
        <Animated.View
          testID="header-wave"
          pointerEvents="none"
          style={[styles.wave, fade, { opacity: waveVisible ? 1 : 0 }]}>
          {/* Peaks reach the edges of the 24 pt icon boxes on the right. */}
          <WaveAnalyzer active={active} height={24} fit />
        </Animated.View>
      ) : null}
    </View>
  );
}

/**
 * Top-level routes shown over the tabs (modals, sheets, the player): the tab
 * screen stays visible under or around them.
 */
const OVERLAYS = new Set([
  'player',
  'lyrics',
  'queue',
  'song-options',
  'menu',
  'add-to-playlist',
  'playlist-form',
  'playlist-add-songs',
  'edit-profile',
  'share',
]);

/** Row height = the avatar (34 pt); 44 pt buttons overhang it instead of growing the row. */
const ROW_HEIGHT = 34;
const BUTTON = 44;

const styles = StyleSheet.create({
  right: { marginVertical: -(BUTTON - ROW_HEIGHT) / 2 },
  titleSlot: { flex: 1, justifyContent: 'center' },
  wave: { position: 'absolute', left: 0, width: 110 },
  fade: { transitionProperty: 'opacity', transitionDuration: 500, transitionTimingFunction: 'ease-in-out' },
  safe: { flex: 1, backgroundColor: colors.background },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.md,
    paddingBottom: spacing.md,
  },
  title: { ...typography.title, color: colors.foreground },
  body: { flex: 1 },
  padded: { paddingHorizontal: spacing.lg },
});
