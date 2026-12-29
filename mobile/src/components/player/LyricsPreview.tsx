import { useMemo } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { router } from 'expo-router';
import Animated, { useAnimatedStyle, type SharedValue } from 'react-native-reanimated';
import { useTranslation } from 'react-i18next';
import { activeLyricIndex, parseLrc } from '@moodify/shared/lib/lyrics';
import type { Blend, BlendFrame } from '@moodify/shared/player/blend';
import { defaultLineRange } from '@moodify/shared/lib/shareCard';
import { Icon, icons } from '@/components/Icon';
import { usePlayerStore } from '@/player/usePlayerStore';
import { useShareLinesStore } from '@/stores/useShareLinesStore';
import { colors, spacing } from '@/theme';

const PREVIEW_LINES = 5;

/**
 * The card under the player controls (web: DrawerLyricsPreviewBlock). Tap opens /lyrics.
 * `held`: an AutoMix blend before its drop, still the outgoing track's lines.
 * In a quick `blend` the card's colour dissolves with the background (`frame`).
 */
export function LyricsPreview({
  held,
  blend,
  frame,
}: {
  held: Blend | null;
  blend: Blend | null;
  frame: SharedValue<BlendFrame | null>;
}) {
  const { t } = useTranslation();
  const lyrics = usePlayerStore((s) => (held?.from ?? s.currentSong)?.lyrics);
  const accent = usePlayerStore((s) => (held?.from ?? s.currentSong)?.coverAccentHex);
  const fadesFrom = blend?.quick ? blend.from : null;
  const colorStyle = useAnimatedStyle(() => ({ opacity: frame.get()?.colorOpacity ?? 0 }));
  const lines = useMemo(() => parseLrc(lyrics ?? ''), [lyrics]);
  const active = usePlayerStore((s) => activeLyricIndex(lines, held ? held.fromPosition() : s.currentTime));
  if (lines.length === 0) return null;

  const share = () => {
    const song = usePlayerStore.getState().currentSong;
    if (!song) return;
    useShareLinesStore.setState({
      lines,
      range: defaultLineRange(lines, active),
      accent,
      picked: false,
    });
    router.push({ pathname: '/share-lyrics', params: { songId: song._id } });
  };

  return (
    <View>
      <Pressable
        testID="player-lyrics"
        accessibilityRole="button"
        accessibilityLabel={t('player.lyrics')}
        onPress={() => router.push('/lyrics')}
        style={[
          styles.card,
          { backgroundColor: (fadesFrom ? fadesFrom.coverAccentHex : accent) || colors.secondary },
        ]}>
        {fadesFrom ? (
          <Animated.View
            style={[
              StyleSheet.absoluteFill,
              { backgroundColor: accent || colors.secondary },
              colorStyle,
            ]}
          />
        ) : null}
        <View style={styles.shade} />
        <View style={styles.header}>
          <Text style={styles.title}>{t('player.lyricsPreview')}</Text>
          <View style={styles.expand}>
            <Icon name={icons.expand} size={18} />
          </View>
        </View>
        {lines.slice(0, PREVIEW_LINES).map((line, index) => (
          <Text key={index} style={[styles.line, index === active && styles.active]}>
            {line.text}
          </Text>
        ))}
      </Pressable>
      {/* Beside the card, not in it: a button inside a button is hidden from screen readers. */}
      <Pressable
        testID="player-lyrics-share"
        accessibilityRole="button"
        accessibilityLabel={t('share.lyrics')}
        hitSlop={8}
        onPress={share}
        style={({ pressed }) => [styles.expand, styles.share, pressed && styles.pressed]}>
        <Icon name={icons.share} size={18} />
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  card: { borderRadius: 16, padding: spacing.lg, overflow: 'hidden' },
  shade: { ...StyleSheet.absoluteFill, backgroundColor: 'rgba(0,0,0,0.25)' },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: spacing.md,
  },
  title: { fontSize: 16, fontWeight: '700', color: colors.foreground },
  expand: { padding: 6, borderRadius: 999, backgroundColor: 'rgba(0,0,0,0.2)' },
  // Left of the expand icon.
  share: { position: 'absolute', top: spacing.lg, right: spacing.lg + 30 + spacing.md },
  pressed: { opacity: 0.6 },
  line: { fontSize: 18, fontWeight: '700', color: 'rgba(255,255,255,0.45)', paddingVertical: 4 },
  active: { color: colors.foreground },
});
