import { useRef, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { toggleLine } from '@moodify/shared/lib/shareCard';
import { IconButton } from '@/components/IconButton';
import { icons } from '@/components/Icon';
import { Backdrop } from '@/components/player/Backdrop';
import { shareEntity } from '@/lib/navigation';
import { useShareLinesStore } from '@/stores/useShareLinesStore';
import { colors, radius, spacing, typography } from '@/theme';

/**
 * Choosing the lyric lines for the card in /share: a few in a row. Opened from
 * there, or before it with the song's id.
 */
export default function ShareLyricsScreen() {
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  const { songId } = useLocalSearchParams<{ songId?: string }>();
  const { lines, accent, range: saved } = useShareLinesStore();
  const [range, setRange] = useState(saved);
  const [full, setFull] = useState(false);
  const scroll = useRef<React.ComponentRef<typeof ScrollView>>(null);
  const scrolled = useRef(false);

  const toggle = (index: number) => {
    const next = toggleLine(lines, range, index);
    setFull(!next);
    if (next) setRange(next);
  };

  const done = () => {
    useShareLinesStore.setState({ range, picked: true });
    if (songId) shareEntity('song', songId, { replace: true, card: 'lyrics' });
    else router.back();
  };

  return (
    <View style={[styles.screen, { paddingTop: insets.top }]}>
      <Backdrop accentHex={accent} />
      <View style={styles.header}>
        <IconButton
          testID="share-lyrics-close"
          icon={icons.chevronDown}
          label={t('player.close')}
          onPress={() => router.back()}
        />
        <View style={styles.titles}>
          <Text accessibilityRole="header" style={styles.title}>
            {t('share.chooseLines')}
          </Text>
          <Text accessibilityLiveRegion="polite" style={styles.subtitle}>
            {full
              ? t('share.linesFull')
              : t('share.lines', { count: range.end - range.start + 1 })}
          </Text>
        </View>
        <View style={styles.headerSide} />
      </View>

      <ScrollView
        ref={scroll}
        showsVerticalScrollIndicator={false}
        contentContainerStyle={styles.lines}>
        {lines.map((line, index) => {
          const selected = index >= range.start && index <= range.end;
          const next = index === range.start - 1 || index === range.end + 1;
          return (
            <Pressable
              key={index}
              testID={`share-line-${index}`}
              accessibilityRole="checkbox"
              accessibilityState={{ checked: selected }}
              onLayout={(e) => {
                if (index !== saved.start || scrolled.current) return;
                scrolled.current = true;
                scroll.current?.scrollTo({
                  y: Math.max(0, e.nativeEvent.layout.y - 160),
                  animated: false,
                });
              }}
              onPress={() => toggle(index)}
              style={[styles.line, next && styles.lineNext, selected && styles.lineSelected]}>
              <Text
                style={[
                  styles.lineText,
                  !selected && !next && styles.lineFar,
                  selected && styles.lineTextSelected,
                ]}>
                {line.text}
              </Text>
            </Pressable>
          );
        })}
      </ScrollView>

      <View style={[styles.footer, { paddingBottom: insets.bottom + spacing.md }]}>
        <Pressable
          testID="share-lyrics-done"
          accessibilityRole="button"
          onPress={done}
          style={({ pressed }) => [styles.done, pressed && styles.pressed]}>
          <Text style={styles.doneText}>{t('common.continue')}</Text>
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
  },
  headerSide: { width: 44 },
  titles: { flex: 1, alignItems: 'center' },
  title: { ...typography.label, fontSize: 16, fontWeight: '700', color: colors.foreground },
  subtitle: { ...typography.caption, color: 'rgba(255,255,255,0.7)', textAlign: 'center' },
  lines: { paddingHorizontal: spacing.lg, paddingVertical: spacing.lg, gap: spacing.sm },
  line: { padding: spacing.lg, borderRadius: radius.lg },
  lineNext: { backgroundColor: 'rgba(255,255,255,0.12)' },
  lineSelected: { backgroundColor: colors.foreground },
  lineText: { fontSize: 22, lineHeight: 28, fontWeight: '800', color: colors.foreground },
  lineTextSelected: { color: '#000' },
  lineFar: { opacity: 0.6 },
  footer: { alignItems: 'center', paddingTop: spacing.md },
  done: {
    minHeight: 48,
    justifyContent: 'center',
    paddingHorizontal: spacing.xxl,
    borderRadius: radius.full,
    backgroundColor: '#fff',
  },
  doneText: { ...typography.label, fontSize: 16, color: '#000' },
  pressed: { opacity: 0.6 },
});
