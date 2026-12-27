import { useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { router } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { GestureDetector } from 'react-native-gesture-handler';
import Animated from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { activeLyricIndex, parseLrc } from '@moodify/shared/lib/lyrics';
import type { Song } from '@moodify/shared/types';
import { Cover } from '@/components/Cover';
import { Icon, icons, type IconName } from '@/components/Icon';
import { Backdrop } from '@/components/player/Backdrop';
import { Glass, glassStyles, LIQUID_GLASS } from '@/components/Glass';
import { InstrumentalChip } from '@/components/player/InstrumentalChip';
import { SeekBar } from '@/components/player/SeekBar';
import { Loader } from '@/components/Loader';
import { IconButton } from '@/components/IconButton';
import { useReducedMotion } from '@/hooks/useReducedMotion';
import { useSwipeDownToClose } from '@/hooks/useSwipeDownToClose';
import { artistNames } from '@/player/format';
import { cycleRepeatMode, usePlayerControlsState } from '@/player/hooks';
import { usePlayerStore } from '@/player/usePlayerStore';
import { colors, radius, spacing, typography } from '@/theme';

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
  const reducedMotion = useReducedMotion();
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

  // Keep the sung line in the upper third.
  useEffect(() => {
    if (!following || !height) return;
    const frame = requestAnimationFrame(() => {
      const line = offsets.current[active];
      const y = line ? line.y - height / 3 + line.height / 2 : 0;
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
          {/* The sung line stands out; the others dim with the distance from it,
              and stay readable while the user scrolls. */}
          <Animated.Text
            style={[
              styles.line,
              !reducedMotion && styles.lineMotion,
              {
                opacity:
                  index === active
                    ? 1
                    : !following
                      ? 0.6
                      : Math.max(0.18, 0.48 - Math.abs(index - active) * 0.07),
                transform: [{ scale: index === active ? 1 : 0.92 }],
              },
            ]}>
            {line.text || '• • •'}
          </Animated.Text>
        </Pressable>
      ))}
    </ScrollView>
  );
}

function TransportButton({
  icon,
  label,
  size,
  disabled,
  onPress,
  testID,
}: {
  icon: IconName;
  label: string;
  size: number;
  disabled?: boolean;
  onPress: () => void;
  testID: string;
}) {
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [styles.control, (pressed || disabled) && styles.dimmed]}>
      <Icon name={icon} size={size} color={colors.foreground} />
    </Pressable>
  );
}

/** Seek and transport, so the track is controlled without leaving the lyrics. */
function Transport() {
  const { t } = useTranslation();
  const isPlaying = usePlayerStore((s) => s.isPlaying);
  const controls = usePlayerControlsState();
  const repeating = controls.repeatMode !== 'off';
  const { togglePlay, playNext, playPrevious } = usePlayerStore.getState();
  return (
    <View style={styles.transport}>
      <SeekBar />
      {/* Laid out as the player's row, so the buttons don't move between the two;
          instrumental takes shuffle's place, repeat keeps its own. */}
      <View style={styles.controls}>
        <InstrumentalChip large />
        <TransportButton
          testID="lyrics-previous"
          icon={icons.previous}
          size={28}
          label={t('mobile.previous')}
          disabled={controls.isPrevDisabled}
          onPress={() => void playPrevious()}
        />
        {/* The same circle as the player's play button. */}
        <Glass
          interactive
          tint="rgba(255,255,255,0.18)"
          style={glassStyles.capsule}
          flat={styles.playFlat}>
          <Pressable
            testID="lyrics-toggle"
            accessibilityRole="button"
            accessibilityLabel={t(isPlaying ? 'mobile.pause' : 'mobile.play')}
            onPress={togglePlay}
            style={({ pressed }) => [styles.play, pressed && !LIQUID_GLASS && styles.dimmed]}>
            <Icon
              name={isPlaying ? icons.pause : icons.play}
              size={30}
              color={LIQUID_GLASS ? colors.foreground : '#000'}
            />
          </Pressable>
        </Glass>
        <TransportButton
          testID="lyrics-next"
          icon={icons.next}
          size={28}
          label={t('mobile.next')}
          disabled={controls.isNextDisabled}
          onPress={() => void playNext()}
        />
        <Glass
          interactive
          tint={repeating ? colors.primary : undefined}
          style={glassStyles.capsule}
          flat={repeating ? styles.roundActive : styles.roundFlat}>
          <Pressable
            testID="lyrics-repeat"
            accessibilityRole="button"
            accessibilityLabel={t('player.toggleRepeat')}
            accessibilityState={{ selected: repeating, disabled: controls.isAutoplayActive }}
            disabled={controls.isAutoplayActive}
            onPress={cycleRepeatMode}
            style={({ pressed }) => [
              styles.control,
              (pressed || controls.isAutoplayActive) && styles.dimmed,
            ]}>
            <Icon
              name={controls.repeatMode === 'one' ? icons.repeatOne : icons.repeat}
              size={20}
              color={colors.foreground}
            />
          </Pressable>
        </Glass>
      </View>
    </View>
  );
}

/** Synced lyrics over the player (web: LyricsPage). */
export default function LyricsScreen() {
  const { t } = useTranslation();
  const song = usePlayerStore((s) => s.currentSong);
  // Plain padding, not SafeAreaView: its insets would shift while dragging.
  const insets = useSafeAreaInsets();
  // The header drags the screen down; the lines scroll.
  const swipe = useSwipeDownToClose();
  // While the next track's lyrics load, keep the previous ones up (no flash).
  const [shown, setShown] = useState(song);
  if (song !== shown && (!song || !shown || song.lyrics !== undefined)) setShown(song);


  useEffect(() => {
    if (!song && router.canGoBack()) router.back();
  }, [song]);
  if (!shown) return null;

  return (
    <Animated.View
      style={[styles.safe, { paddingTop: insets.top, paddingBottom: insets.bottom }, swipe.style]}>
      <Backdrop accentHex={shown.coverAccentHex} />
      <GestureDetector gesture={swipe.gesture}>
      <View style={styles.header}>
        <Cover images={shown.images} size={52} rounded={radius.sm} />
        <View style={styles.titles}>
          <Text numberOfLines={1} style={styles.title}>
            {shown.title}
          </Text>
          <Text numberOfLines={1} style={styles.artist}>
            {artistNames(shown)}
          </Text>
        </View>
        <IconButton
          glass
          testID="lyrics-close"
          icon={icons.chevronDown}
          label={t('player.close')}
          onPress={() => router.back()}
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
      <Transport />
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.background },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    paddingHorizontal: spacing.xl,
    paddingVertical: spacing.sm,
  },
  titles: { flex: 1, minWidth: 0 },
  title: { ...typography.label, fontSize: 17, color: colors.foreground },
  artist: { ...typography.body, fontSize: 15, color: 'rgba(255,255,255,0.6)' },
  lines: { paddingHorizontal: spacing.xl, paddingTop: spacing.xxl },
  line: {
    fontSize: 32,
    lineHeight: 39,
    fontWeight: '800',
    color: colors.foreground,
    paddingVertical: 10,
    transformOrigin: 'left center',
  },
  lineMotion: {
    transitionProperty: ['opacity', 'transform'],
    transitionDuration: 350,
    transitionTimingFunction: 'ease-out',
  },
  transport: { paddingHorizontal: spacing.xl, paddingTop: spacing.md, gap: spacing.xl },
  controls: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  control: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  dimmed: { opacity: 0.5 },
  roundFlat: { backgroundColor: 'rgba(255,255,255,0.1)', borderRadius: 22 },
  roundActive: { backgroundColor: colors.primary, borderRadius: 22 },
  play: { width: 68, height: 68, alignItems: 'center', justifyContent: 'center' },
  playFlat: { backgroundColor: colors.foreground, borderRadius: 34 },
  empty: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: spacing.xxl },
  emptyText: { ...typography.heading, fontSize: 24, color: colors.foreground, textAlign: 'center' },
});
