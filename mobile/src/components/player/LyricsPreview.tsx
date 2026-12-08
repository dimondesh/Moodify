import { useMemo } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { router } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { activeLyricIndex, parseLrc } from '@moodify/shared/lib/lyrics';
import { Icon, icons } from '@/components/Icon';
import { usePlayerStore } from '@/player/usePlayerStore';
import { colors, spacing } from '@/theme';

const PREVIEW_LINES = 5;

/** The card under the player controls (web: DrawerLyricsPreviewBlock). Tap opens /lyrics. */
export function LyricsPreview() {
  const { t } = useTranslation();
  const lyrics = usePlayerStore((s) => s.currentSong?.lyrics);
  const accent = usePlayerStore((s) => s.currentSong?.coverAccentHex);
  const lines = useMemo(() => parseLrc(lyrics ?? ''), [lyrics]);
  const active = usePlayerStore((s) => activeLyricIndex(lines, s.currentTime));
  if (lines.length === 0) return null;

  return (
    <Pressable
      testID="player-lyrics"
      accessibilityRole="button"
      accessibilityLabel={t('player.lyrics')}
      onPress={() => router.push('/lyrics')}
      style={[styles.card, { backgroundColor: accent || colors.secondary }]}>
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
  line: { fontSize: 18, fontWeight: '700', color: 'rgba(255,255,255,0.45)', paddingVertical: 4 },
  active: { color: colors.foreground },
});
