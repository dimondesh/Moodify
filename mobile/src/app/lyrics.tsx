import { useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { router } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { GestureDetector } from 'react-native-gesture-handler';
import Animated from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { activeLyricIndex, parseLrc } from '@moodify/shared/lib/lyrics';
import type { Song } from '@moodify/shared/types';
import { Loader } from '@/components/Loader';
import { icons } from '@/components/Icon';
import { IconButton } from '@/components/IconButton';
import { useHeldValue } from '@/hooks/useHeldValue';
import { useReducedMotion } from '@/hooks/useReducedMotion';
import { useSwipeDownToClose } from '@/hooks/useSwipeDownToClose';
import { artistNames } from '@/player/format';
import { usePlayerStore } from '@/player/usePlayerStore';
import { colors, spacing, typography } from '@/theme';

/** How long after the user's own scrolling the view starts following again. */
const FOLLOW_AGAIN_MS = 3000;

function Lines({ song }: { song: Song }) {
  const { t } = useTranslation();
  const lines = useMemo(() => parseLrc(song.lyrics ?? ''), [song.lyrics]);
  const active = usePlayerStore((s) => activeLyricIndex(lines, s.currentTime));
  const scroll = useRef<React.ComponentRef<typeof ScrollView>>(null);
  const offsets = useRef<{ y: number; height: number }[]>([]);
  const [height, setHeight] = useState(0);
  const [following, setFollowing] = useState(true);
  // Lines are measured after the first render: scroll again once they are.
  const [contentHeight, setContentHeight] = useState(0);
  const resume = useRef<ReturnType<typeof setTimeout>>(undefined);

  useEffect(() => () => clearTimeout(resume.current), []);

  const hold = () => {
    clearTimeout(resume.current);
    setFollowing(false);
  };
  const release = () => {
    clearTimeout(resume.current);
    resume.current = setTimeout(() => setFollowing(true), FOLLOW_AGAIN_MS);
  };

  // Keep the sung line in the middle.
  useEffect(() => {
    if (!following || !height) return;
    const frame = requestAnimationFrame(() => {
      const line = offsets.current[active];
      const y = line ? line.y - height / 2 + line.height / 2 : 0;
      scroll.current?.scrollTo({ y: Math.max(0, y), animated: true });
    });
    return () => cancelAnimationFrame(frame);
  }, [active, following, height, contentHeight]);

  if (lines.length === 0) {
    return (
      <View style={styles.empty}>
        <Text style={styles.emptyText}>{t('player.noLyrics')}</Text>
      </View>
    );
  }

  return (
    <ScrollView
      ref={scroll}
      testID="lyrics"
      onLayout={(e) => setHeight(e.nativeEvent.layout.height)}
      onContentSizeChange={(_, h) => setContentHeight(h)}
      onScrollBeginDrag={hold}
      onScrollEndDrag={release}
      onMomentumScrollBegin={() => clearTimeout(resume.current)}
      onMomentumScrollEnd={() => {
        // Also fires after our own scrollTo: only the user's pause needs resuming.
        if (!following) release();
      }}
      showsVerticalScrollIndicator={false}
      contentContainerStyle={[styles.lines, { paddingBottom: height / 2 }]}>
      {lines.map((line, index) => (
        <Pressable
          key={index}
          accessibilityRole="button"
          accessibilityState={{ selected: index === active }}
          onLayout={(e) => {
            offsets.current[index] = e.nativeEvent.layout;
          }}
          onPress={() => {
            clearTimeout(resume.current);
            setFollowing(true);
            usePlayerStore.getState().seekToTime(line.time);
          }}>
          <Text style={[styles.line, index === active && styles.lineActive]}>{line.text}</Text>
        </Pressable>
      ))}
    </ScrollView>
  );
}

/** Synced lyrics over the player (web: LyricsPage). */
export default function LyricsScreen() {
  const { t } = useTranslation();
  const song = usePlayerStore((s) => s.currentSong);
  const isPlaying = usePlayerStore((s) => s.isPlaying);
  // Plain padding, not SafeAreaView: its insets would shift while dragging.
  const insets = useSafeAreaInsets();
  // The header drags the screen down; the lines scroll.
  const swipe = useSwipeDownToClose();
  // While the next track's lyrics load, keep the previous ones up (no flash).
  const [shown, setShown] = useState(song);
  if (song !== shown && (!song || !shown || song.lyrics !== undefined)) setShown(song);

  const accent = useHeldValue(song?.coverAccentHex ?? undefined);
  const reducedMotion = useReducedMotion();

  useEffect(() => {
    if (!song && router.canGoBack()) router.back();
  }, [song]);
  if (!shown) return null;

  return (
    <Animated.View
      style={[styles.safe, { paddingTop: insets.top, paddingBottom: insets.bottom }, swipe.style]}>
      <Animated.View
        style={[StyleSheet.absoluteFill, !reducedMotion && styles.accent, { backgroundColor: accent || colors.card }]}
      />
      <View style={[StyleSheet.absoluteFill, styles.shade]} />
      <GestureDetector gesture={swipe.gesture}>
      <View style={styles.header}>
        <IconButton
          testID="lyrics-close"
          icon={icons.chevronDown}
          label={t('player.close')}
          onPress={() => router.back()}
        />
        <View style={styles.titles}>
          <Text numberOfLines={1} style={styles.title}>
            {shown.title}
          </Text>
          <Text numberOfLines={1} style={styles.artist}>
            {artistNames(shown)}
          </Text>
        </View>
        <IconButton
          testID="lyrics-toggle"
          icon={isPlaying ? icons.pause : icons.play}
          label={t(isPlaying ? 'mobile.pause' : 'mobile.play')}
          onPress={() => usePlayerStore.getState().togglePlay()}
        />
      </View>
      </GestureDetector>
      {shown.lyrics === undefined ? (
        <View style={styles.empty}>
          <Loader />
        </View>
      ) : (
        <Lines key={shown._id} song={shown} />
      )}
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.background },
  // The colour flows from one track's to the next, as in the player.
  accent: { transitionProperty: 'backgroundColor', transitionDuration: 600 },
  shade: { backgroundColor: 'rgba(0,0,0,0.6)' },
  header: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: spacing.md, paddingVertical: spacing.sm },
  titles: { flex: 1, alignItems: 'center' },
  title: { ...typography.label, fontSize: 16, color: colors.foreground },
  artist: { ...typography.caption, color: colors.mutedForeground },
  lines: { paddingHorizontal: spacing.xl, paddingTop: spacing.xxl },
  line: { fontSize: 28, lineHeight: 36, fontWeight: '700', color: 'rgba(255,255,255,0.3)', paddingVertical: 6 },
  lineActive: { color: colors.foreground },
  empty: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: spacing.xxl },
  emptyText: { ...typography.heading, fontSize: 24, color: colors.foreground, textAlign: 'center' },
});
