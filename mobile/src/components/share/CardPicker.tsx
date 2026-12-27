import { useRef, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import {
  CARD_BACKGROUNDS,
  cardColors,
  type CardBackground,
  type CardKind,
} from '@moodify/shared/lib/shareCard';
import { Icon, icons } from '@/components/Icon';
import { colors, radius, spacing, typography } from '@/theme';
import { CARD_RATIO, CARD_WIDTH, ShareCard, type ShareCardProps } from './ShareCard';

const GAP = spacing.lg;

/** The cards of a song side by side, the background, and the way to the lyric lines. */
export function CardPicker({
  card,
  backgrounds,
  onKind,
  onBackground,
  onChooseLines,
}: {
  /** `lines` is missing when the song has no lyrics: there is only its own card then. */
  card: ShareCardProps;
  /** Each card has its own. */
  backgrounds: Record<CardKind, CardBackground>;
  onKind: (kind: CardKind) => void;
  onBackground: (background: CardBackground) => void;
  onChooseLines: () => void;
}) {
  const { t } = useTranslation();
  const window = useWindowDimensions();
  // The sheet is narrower than the window on big screens.
  const [sheetWidth, setSheetWidth] = useState(window.width);
  const scroll = useRef<React.ComponentRef<typeof ScrollView>>(null);
  const width = Math.round(Math.min(260, (window.height * 0.36) / CARD_RATIO));
  const kinds: CardKind[] = card.lines ? ['song', 'lyrics'] : ['song'];

  // Mounted again after the keyboard: still at the chosen card.
  const [startOffset] = useState(() => ({ x: kinds.indexOf(card.kind) * (width + GAP), y: 0 }));

  const pick = (kind: CardKind) => {
    onKind(kind);
    scroll.current?.scrollTo({ x: kinds.indexOf(kind) * (width + GAP), animated: true });
  };

  return (
    <View
      collapsable={false}
      style={styles.picker}
      onLayout={(e) => setSheetWidth(e.nativeEvent.layout.width)}>
      <View collapsable={false}>
        <ScrollView
          ref={scroll}
          horizontal
          contentOffset={startOffset}
          scrollEnabled={kinds.length > 1}
          showsHorizontalScrollIndicator={false}
          decelerationRate="fast"
          snapToInterval={width + GAP}
          onMomentumScrollEnd={(e) =>
            onKind(kinds[Math.round(e.nativeEvent.contentOffset.x / (width + GAP))] ?? 'song')
          }
          contentContainerStyle={{
            gap: GAP,
            paddingHorizontal: Math.max(0, (sheetWidth - width) / 2),
          }}>
          {kinds.map((kind) => (
            <Pressable
              key={kind}
              testID={`share-card-${kind}`}
              accessibilityRole="image"
              accessibilityLabel={
                kind === 'song' ? `${card.title}, ${card.artist}` : card.lines?.join(' ')
              }
              onPress={() => (kind === card.kind ? undefined : pick(kind))}>
              {/* The full-size card made smaller: in a smaller font the words would wrap
                  differently than in the picture. */}
              <View style={[styles.preview, { width, height: width * CARD_RATIO }]}>
                <View style={[styles.scaled, { transform: [{ scale: width / CARD_WIDTH }] }]}>
                  <ShareCard {...card} kind={kind} background={backgrounds[kind]} />
                </View>
              </View>
            </Pressable>
          ))}
        </ScrollView>
      </View>

      {kinds.length > 1 ? (
        <View style={styles.bar}>
          <View style={styles.tabs}>
            {kinds.map((kind) => {
              const selected = kind === card.kind;
              return (
                <Pressable
                  key={kind}
                  testID={`share-tab-${kind}`}
                  accessibilityRole="tab"
                  accessibilityState={{ selected }}
                  onPress={() => pick(kind)}
                  style={[styles.tab, selected && styles.tabSelected]}>
                  <Text style={[styles.tabText, selected && styles.tabTextSelected]}>
                    {t(kind === 'song' ? 'share.song' : 'player.lyrics')}
                  </Text>
                </Pressable>
              );
            })}
          </View>
          {/* Always here, so that the tabs don't move from one card to the other. */}
          <Pressable
            testID="share-choose-lines"
            accessibilityRole="button"
            onPress={() => {
              pick('lyrics');
              onChooseLines();
            }}
            style={({ pressed }) => [styles.choose, pressed && styles.pressed]}>
            <Icon name={icons.edit} size={16} />
            <Text style={styles.tabText}>{t('share.chooseLines')}</Text>
          </Pressable>
        </View>
      ) : null}

      <View style={styles.options}>
        {CARD_BACKGROUNDS[card.kind].map((background) => {
          const look = cardColors(card.kind, card.accent, background);
          // The lyrics card is told apart by its own colour, the song's by what is around it.
          const [top, bottom] =
            card.kind === 'song' ? [look.top, look.bottom] : [look.card, look.card];
          const selected = background === card.background;
          return (
            <Pressable
              key={background}
              testID={`share-background-${background}`}
              accessibilityRole="radio"
              accessibilityState={{ checked: selected }}
              accessibilityLabel={t(`share.background.${background}`)}
              hitSlop={4}
              onPress={() => onBackground(background)}
              style={[styles.swatch, selected && styles.swatchSelected]}>
              {/* Not on the bordered view: the gradient would repeat under its border. */}
              <View
                style={[
                  styles.swatchFill,
                  { experimental_backgroundImage: `linear-gradient(to bottom, ${top}, ${bottom})` },
                ]}
              />
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  picker: { gap: spacing.md, paddingBottom: spacing.md },
  preview: { borderRadius: radius.xl, overflow: 'hidden' },
  scaled: { width: CARD_WIDTH, transformOrigin: 'top left' },
  bar: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'center',
    gap: spacing.md,
  },
  tabs: {
    flexDirection: 'row',
    borderRadius: radius.full,
    backgroundColor: 'rgba(255,255,255,0.12)',
  },
  tab: {
    minHeight: 36,
    justifyContent: 'center',
    paddingHorizontal: spacing.lg,
    borderRadius: radius.full,
  },
  tabSelected: { backgroundColor: colors.foreground },
  tabText: { ...typography.label, color: colors.foreground },
  tabTextSelected: { color: '#000' },
  options: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.md,
    minHeight: 36,
  },
  swatch: {
    width: 36,
    height: 36,
    borderRadius: 18,
    borderWidth: 2,
    borderColor: 'rgba(255,255,255,0.25)',
    overflow: 'hidden',
  },
  swatchFill: { flex: 1, borderRadius: 16 },
  swatchSelected: { borderColor: colors.foreground },
  choose: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    minHeight: 36,
    paddingHorizontal: spacing.lg,
    borderRadius: radius.full,
    backgroundColor: 'rgba(255,255,255,0.12)',
  },
  pressed: { opacity: 0.6 },
});
