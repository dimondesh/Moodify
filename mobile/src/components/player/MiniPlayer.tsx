import { memo } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { router } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { Cover } from '@/components/Cover';
import { Icon, icons } from '@/components/Icon';
import { artistNames } from '@/player/format';
import { useShowSparkles } from '@/player/hooks';
import { usePlayerStore } from '@/player/usePlayerStore';
import { colors, radius, spacing, typography } from '@/theme';
import { LikeButton } from './LikeButton';

export const MINI_PLAYER_HEIGHT = 56;

const Progress = memo(function Progress() {
  const pct = usePlayerStore((s) => (s.duration > 0 ? Math.min(1, s.currentTime / s.duration) : 0));
  return (
    <View style={styles.progressTrack}>
      <View style={[styles.progressFill, { width: `${pct * 100}%` }]} />
    </View>
  );
});

/** Above the tab bar while a song is loaded (web: compact footer player). Tap opens /player. */
export function MiniPlayer() {
  const { t } = useTranslation();
  const song = usePlayerStore((s) => s.currentSong);
  const isPlaying = usePlayerStore((s) => s.isPlaying);
  const togglePlay = usePlayerStore((s) => s.togglePlay);
  const showSparkles = useShowSparkles();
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
        <View style={styles.text}>
          <Text numberOfLines={1} style={styles.title}>
            {song.title}
          </Text>
          <View style={styles.artistRow}>
            {showSparkles ? <Icon name={icons.sparkles} color={colors.primary} size={12} /> : null}
            <Text numberOfLines={1} style={styles.artist}>
              {artistNames(song)}
            </Text>
          </View>
        </View>
        <LikeButton songId={song._id} size={22} />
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
  text: { flex: 1, minWidth: 0 },
  title: { ...typography.label, color: colors.foreground },
  artistRow: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  artist: { ...typography.caption, color: colors.mutedForeground, flexShrink: 1 },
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
    backgroundColor: 'rgba(255,255,255,0.15)',
  },
  progressFill: { height: '100%', backgroundColor: colors.foreground },
});
