import { Fragment, useRef, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { useTranslation } from 'react-i18next';
import Animated, { FadeIn, FadeOut } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { cardColors, toggleLine, type LineRange } from '@moodify/shared/lib/shareCard';
import { IconButton } from '@/components/IconButton';
import { icons } from '@/components/Icon';
import { Backdrop } from '@/components/player/Backdrop';
import { useReducedMotion } from '@/hooks/useReducedMotion';
import { shareEntity } from '@/lib/navigation';
import { useShareLinesStore } from '@/stores/useShareLinesStore';
import { colors, radius, spacing, typography } from '@/theme';

const MOVE_MS = 240;

/** Where a line is in the list. */
interface Place {
  y: number;
  height: number;
}

/** A block behind some lines in a row; it grows and shrinks as they change. */
function Block({ places, range, color, still }: {
  places: Place[];
  range: LineRange;
  color: string;
  still: boolean;
}) {
  const top = places[range.start].y;
  const last = places[range.end];
  return (
    <Animated.View
      pointerEvents="none"
      entering={still ? undefined : FadeIn.duration(MOVE_MS)}
      exiting={still ? undefined : FadeOut.duration(MOVE_MS)}
      style={[
        styles.block,
        !still && styles.blockMoves,
        { top, height: last.y + last.height - top, backgroundColor: color },
      ]}
    />
  );
}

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
  // Another place in the lyrics: the block fades over there instead of sliding past every line.
  const [jumps, setJumps] = useState(0);
  const measured = useRef<Place[]>([]);
  const [places, setPlaces] = useState<Place[] | null>(null);
  const still = useReducedMotion();
  // The chosen lines look like the card they go to.
  const chosen = cardColors('lyrics', accent, 'accent');
  const scroll = useRef<React.ComponentRef<typeof ScrollView>>(null);
  const scrolled = useRef(false);

  const toggle = (index: number) => {
    const next = toggleLine(lines, range, index);
    setFull(!next);
    if (!next) return;
    if (next.start > range.end || next.end < range.start) setJumps(jumps + 1);
    setRange(next);
  };

  // The lines next to the chosen ones are lit while they still fit on the card.
  const fits = (index: number) =>
    index >= 0 && index < lines.length && toggleLine(lines, range, index) !== null;
  const reach: LineRange = {
    start: fits(range.start - 1) ? range.start - 1 : range.start,
    end: fits(range.end + 1) ? range.end + 1 : range.end,
  };

  const onLineLayout = (index: number, { y, height }: Place) => {
    measured.current[index] = { y, height };
    if (Object.keys(measured.current).length === lines.length) setPlaces([...measured.current]);
    if (index !== saved.start || scrolled.current) return;
    scrolled.current = true;
    scroll.current?.scrollTo({ y: Math.max(0, y - 160), animated: false });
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
        {places ? (
          <Fragment key={jumps}>
            <Block places={places} range={reach} color="rgba(255,255,255,0.1)" still={still} />
            <Block places={places} range={range} color={chosen.card} still={still} />
          </Fragment>
        ) : null}
        {lines.map((line, index) => {
          const selected = index >= range.start && index <= range.end;
          const available = !selected && index >= reach.start && index <= reach.end;
          return (
            <Pressable
              key={index}
              testID={`share-line-${index}`}
              accessibilityRole="checkbox"
              accessibilityState={{ checked: selected }}
              onLayout={(e) => onLineLayout(index, e.nativeEvent.layout)}
              onPress={() => toggle(index)}
              style={styles.line}>
              <Animated.Text
                style={[
                  styles.lineText,
                  !still && styles.lineFades,
                  { opacity: selected ? 1 : available ? 0.8 : 0.45 },
                ]}>
                {line.text}
              </Animated.Text>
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
  lines: { paddingHorizontal: spacing.lg, paddingVertical: spacing.lg },
  line: { paddingHorizontal: spacing.lg, paddingVertical: spacing.md },
  block: {
    position: 'absolute',
    left: spacing.lg,
    right: spacing.lg,
    borderRadius: radius.lg,
  },
  blockMoves: {
    transitionProperty: ['top', 'height'],
    transitionDuration: MOVE_MS,
    transitionTimingFunction: 'ease-out',
  },
  lineText: { fontSize: 22, lineHeight: 28, fontWeight: '800', color: colors.foreground },
  lineFades: { transitionProperty: 'opacity', transitionDuration: MOVE_MS },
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
