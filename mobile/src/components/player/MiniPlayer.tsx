import { memo, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { router } from 'expo-router';
import { NativeTabs } from 'expo-router/native-tabs';
import { useTranslation } from 'react-i18next';
import { selectRemoteDevice } from '@moodify/shared/player/connect';
import { Cover } from '@/components/Cover';
import { Icon, icons } from '@/components/Icon';
import { artistNames } from '@/player/format';
import { usePlayerControlsState, useShowSparkles } from '@/player/hooks';
import { useConnectStore } from '@/player/useConnectStore';
import { usePlayerStore } from '@/player/usePlayerStore';
import { colors, radius, spacing, typography } from '@/theme';
import { LikeButton } from './LikeButton';
import { TrackCarousel } from './TrackCarousel';
import { WaitingSweep } from './WaitingSweep';

export const MINI_PLAYER_HEIGHT = 56;

const Progress = memo(function Progress() {
  const pct = usePlayerStore((s) => (s.duration > 0 ? Math.min(1, s.currentTime / s.duration) : 0));
  return (
    <View style={styles.progressTrack}>
      <View style={[styles.progressFill, { width: `${pct * 100}%` }]} />
      <WaitingSweep />
    </View>
  );
});

/** Title and artist, swiped sideways to change the track. */
function Tracks() {
  const song = usePlayerStore((s) => s.currentSong);
  const showSparkles = useShowSparkles();
  const remoteName = useConnectStore((s) => selectRemoteDevice(s)?.name);
  const { isNextDisabled } = usePlayerControlsState();
  const [textWidth, setTextWidth] = useState(0);
  return (
    <View style={styles.text} onLayout={(e) => setTextWidth(e.nativeEvent.layout.width)}>
      <TrackCarousel
        testID="mini-player-track"
        step={textWidth}
        canNext={!isNextDisabled}
        style={styles.carousel}
        renderItem={(item) => (
          <View style={styles.slide}>
            <Text numberOfLines={1} style={styles.title}>
              {item.title}
            </Text>
            <View style={styles.artistRow}>
              {remoteName ? (
                <Icon name={icons.devices} color={colors.primary} size={12} />
              ) : showSparkles && item._id === song?._id ? (
                <Icon name={icons.sparkles} color={colors.primary} size={12} />
              ) : null}
              <Text
                numberOfLines={1}
                style={[styles.artist, remoteName ? styles.remote : null]}>
                {remoteName ?? artistNames(item)}
              </Text>
            </View>
          </View>
        )}
      />
    </View>
  );
}

/**
 * The mini player inside the glass tab bar's accessory (iOS 26). The system
 * draws the glass and mounts one copy above the bar and one inside its row.
 */
export function AccessoryPlayer() {
  const { t } = useTranslation();
  const inline = NativeTabs.BottomAccessory.usePlacement() === 'inline';
  const song = usePlayerStore((s) => s.currentSong);
  const isPlaying = usePlayerStore((s) => s.isPlaying);
  const togglePlay = usePlayerStore((s) => s.togglePlay);
  if (!song) return null;

  return (
    <Pressable
      testID="mini-player"
      accessibilityRole="button"
      accessibilityLabel={`${song.title}, ${artistNames(song)}`}
      onPress={() => router.push('/player')}
      style={styles.accessory}>
      <Cover images={song.images} size={inline ? 30 : 34} rounded={radius.sm} />
      <Tracks />
      {inline ? null : <LikeButton song={song} size={26} />}
      <Pressable
        testID="mini-player-toggle"
        accessibilityRole="button"
        accessibilityLabel={t(isPlaying ? 'mobile.pause' : 'mobile.play')}
        hitSlop={8}
        onPress={togglePlay}
        style={styles.accessoryToggle}>
        <Icon name={isPlaying ? icons.pause : icons.play} color={colors.foreground} size={20} />
      </Pressable>
    </Pressable>
  );
}

/** Above the tab bar while a song is loaded (web: compact footer player). Tap opens /player, swiping the title changes the track. */
export function MiniPlayer() {
  const { t } = useTranslation();
  const song = usePlayerStore((s) => s.currentSong);
  const isPlaying = usePlayerStore((s) => s.isPlaying);
  const togglePlay = usePlayerStore((s) => s.togglePlay);
  if (!song) return null;

  return (
    <View style={styles.outer}>
      <Pressable
        testID="mini-player"
        accessibilityRole="button"
        accessibilityLabel={`${song.title}, ${artistNames(song)}`}
        onPress={() => router.push('/player')}
        style={[styles.bar, { backgroundColor: song.coverAccentHex || colors.card }]}>
        <View style={styles.shade} />
        <Cover images={song.images} size={40} rounded={radius.md} />
        <Tracks />
        <LikeButton song={song} size={26} />
        <Pressable
          testID="mini-player-toggle"
          accessibilityRole="button"
          accessibilityLabel={t(isPlaying ? 'mobile.pause' : 'mobile.play')}
          hitSlop={8}
          onPress={togglePlay}
          style={styles.playButton}>
          <Icon name={isPlaying ? icons.pause : icons.play} color="#000" size={18} />
        </Pressable>
        <Progress />
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  accessory: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    paddingLeft: spacing.md,
    paddingRight: spacing.sm,
  },
  accessoryToggle: { width: 36, height: 36, alignItems: 'center', justifyContent: 'center' },
  outer: { paddingHorizontal: spacing.xs, paddingBottom: spacing.xs, backgroundColor: 'transparent' },
  bar: {
    height: MINI_PLAYER_HEIGHT,
    borderRadius: radius.md,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    paddingHorizontal: spacing.sm,
    overflow: 'hidden',
  },
  shade: { ...StyleSheet.absoluteFill, backgroundColor: 'rgba(0,0,0,0.6)' },
  text: { flex: 1, minWidth: 0, alignSelf: 'stretch', overflow: 'hidden' },
  carousel: { flex: 1 },
  slide: { flex: 1, alignSelf: 'stretch', justifyContent: 'center' },
  title: { ...typography.label, color: colors.foreground },
  artistRow: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  artist: { ...typography.caption, color: colors.mutedForeground, flexShrink: 1 },
  remote: { color: colors.primary },
  playButton: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: colors.foreground,
    alignItems: 'center',
    justifyContent: 'center',
    marginLeft: spacing.xs,
  },
  progressTrack: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    height: 2,
    overflow: 'hidden',
    backgroundColor: 'rgba(255,255,255,0.15)',
  },
  progressFill: { height: '100%', backgroundColor: colors.foreground },
});
