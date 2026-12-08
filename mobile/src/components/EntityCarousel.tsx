import { FlatList, Pressable, StyleSheet, Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { isValidDisplayItem } from '@moodify/shared/lib/entityDisplay';
import type { DisplayItem } from '@moodify/shared/types';
import { useArtists } from '@/hooks/queries';
import { colors, spacing, typography } from '@/theme';
import { EntityCard } from './EntityCard';

const CARD = 128;

/** Titled horizontal row of mixed entities (web: HorizontalSection). */
export function EntityCarousel({
  title,
  items,
  onShowAll,
}: {
  title: string;
  items: DisplayItem[];
  onShowAll?: () => void;
}) {
  const { t } = useTranslation();
  const { data: artists = [] } = useArtists();
  const valid = items.filter(isValidDisplayItem);
  if (valid.length === 0) return null;

  return (
    <View style={styles.section}>
      <View style={styles.header}>
        <Text accessibilityRole="header" style={styles.title}>
          {title}
        </Text>
        {onShowAll ? (
          <Pressable accessibilityRole="button" hitSlop={10} onPress={onShowAll}>
            <Text style={styles.link}>{t('searchpage.showAll')}</Text>
          </Pressable>
        ) : null}
      </View>
      <FlatList
        horizontal
        data={valid}
        keyExtractor={(item) => `${item.itemType}-${item._id}`}
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.list}
        renderItem={({ item }) => <EntityCard item={item} size={CARD} artists={artists} />}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  section: { marginTop: spacing.xl },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    paddingHorizontal: spacing.lg,
    marginBottom: spacing.md,
  },
  title: { ...typography.heading, color: colors.foreground, flex: 1 },
  link: { ...typography.label, color: colors.mutedForeground },
  list: { paddingHorizontal: spacing.lg, gap: spacing.md },
});
