import { useEffect, useState, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { useIsFocused, useNavigation, usePathname } from 'expo-router';
import type { NativeStackNavigationProp } from 'expo-router/native-stack';
import type { ParamListBase } from 'expo-router/react-navigation';
import Animated, { useAnimatedStyle, type SharedValue } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { colors, spacing, typography } from '@/theme';
import { AccountButton } from './AccountButton';
import { WaveAnalyzer } from './player/WaveAnalyzer';
import { useReducedMotion } from '@/hooks/useReducedMotion';
import { useAudioSettingsStore } from '@/player/useAudioSettingsStore';
import { useConnectStore } from '@/player/useConnectStore';
import { usePlayerStore } from '@/player/usePlayerStore';

/** Tab screen shell: safe area, large title, content below. */
export function Screen({
  title,
  right,
  padded = true,
  overlay,
  children,
}: {
  title: string;
  /** Buttons on the title row. */
  right?: ReactNode;
  /** False for content that pads itself (edge-to-edge carousels). */
  padded?: boolean;
  /** Drawn over the title row, which fades out as progress goes to 1. */
  overlay?: { node: ReactNode; progress: SharedValue<number> };
  children?: ReactNode;
}) {
  // Plain padding, not SafeAreaView: its insets must not change while the
  // account drawer moves the screen.
  const insets = useSafeAreaInsets();
  const progress = overlay?.progress;
  const covered = useAnimatedStyle(() => ({
    opacity: progress ? Math.max(0, 1 - progress.get() * 2) : 1,
  }));
  // The body comes first and is laid out under the header by `column-reverse`:
  // the glass tab bar finds the list to minimize on only along first subviews.
  return (
    <View
      style={[
        styles.safe,
        { paddingTop: insets.top, paddingLeft: insets.left, paddingRight: insets.right },
      ]}>
      <View style={[styles.body, padded && styles.padded]}>{children}</View>
      <View style={styles.header}>
        <View style={styles.titleRow}>
          <Animated.View
            pointerEvents={overlay ? 'none' : 'auto'}
            accessibilityElementsHidden={!!overlay}
            importantForAccessibility={overlay ? 'no-hide-descendants' : 'auto'}
            style={[styles.titleContent, covered]}>
            <TitleOrWave title={title} />
            {right ? <View style={styles.right}>{right}</View> : null}
            <AccountButton />
          </Animated.View>
          {overlay?.node}
        </View>
      </View>
    </View>
  );
}

/**
 * The title, and in its place the wave (web: the wave in the top bar) while
 * music plays; pausing crossfades back to the title. The title keeps its
 * place in the layout (header height, screen readers). The three tab roots
 * stay mounted: only the focused one runs the wave, plus a screen the stack is
 * sliding in or out (a pushed page, an iOS swipe back), so it never freezes
 * in sight. When the player or a sheet opens over the screen the wave stops,
 * so it fades out (the title stays hidden) and fades back in on close; after
 * another tab it is just there.
 */
function TitleOrWave({ title }: { title: string }) {
  const hasSong = usePlayerStore((s) => !!s.currentSong);
  const isPlaying = usePlayerStore((s) => s.isPlaying);
  // Another device plays: there is no sound here to draw.
  const remote = useConnectStore((s) => s.remote);
  const enabled = useAudioSettingsStore((s) => s.waveAnalyzerEnabled);
  const focused = useIsFocused();
  const moving = useStackTransition();
  const reducedMotion = useReducedMotion();
  const mounted = hasSong && enabled;
  const showWave = mounted && isPlaying && !remote;
  // Not focused but still on screen while the stack slides it (push, swipe back).
  const active = showWave && (focused || moving);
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
 * True while the tab's stack is sliding this screen in or out: from "will
 * appear/disappear" to "did appear/disappear". A push covers the screen only
 * after its animation; an iOS swipe back shows it under the finger the whole
 * gesture before focus returns, and a cancelled swipe ends with "did
 * disappear". Outside that the screen is either focused or fully covered.
 */
function useStackTransition() {
  const navigation = useNavigation<NativeStackNavigationProp<ParamListBase>>();
  const [moving, setMoving] = useState(false);
  useEffect(() => {
    const offStart = navigation.addListener('transitionStart', () => setMoving(true));
    const offEnd = navigation.addListener('transitionEnd', () => setMoving(false));
    return () => {
      offStart();
      offEnd();
    };
  }, [navigation]);
  return moving;
}

/**
 * Top-level routes shown over the tabs (modals, sheets, the player): the tab
 * screen stays visible under or around them.
 */
const OVERLAYS = new Set([
  'player',
  'lyrics',
  'queue',
  'devices',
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
  safe: { flex: 1, flexDirection: 'column-reverse', backgroundColor: colors.background },
  header: {
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.md,
    paddingBottom: spacing.md,
  },
  titleRow: { height: ROW_HEIGHT },
  titleContent: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  // Fits the row: Android's default line is taller and gets its descenders cut.
  title: { ...typography.title, lineHeight: ROW_HEIGHT, color: colors.foreground },
  body: { flex: 1 },
  padded: { paddingHorizontal: spacing.lg },
});
