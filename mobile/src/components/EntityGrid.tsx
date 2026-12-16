import { FlatList, StyleSheet, useWindowDimensions } from 'react-native';
import { isValidDisplayItem } from '@moodify/shared/lib/entityDisplay';
import type { DisplayItem } from '@moodify/shared/types';
import { useArtists } from '@/hooks/queries';
import { spacing } from '@/theme';
import { EntityCard } from './EntityCard';
import { MessageState } from './States';
import { useTabBarInset } from '@/components/Glass';

const COLUMNS = 2;

export function useGridCardSize() {
  const { width } = useWindowDimensions();
  return Math.floor((width - spacing.lg * 2 - spacing.md * (COLUMNS - 1)) / COLUMNS);
}

/** Two-column grid of mixed entities. */
export function EntityGrid({ items, emptyMessage }: { items: DisplayItem[]; emptyMessage: string }) {
  const tabBar = useTabBarInset();
  const { data: artists = [] } = useArtists();
  const size = useGridCardSize();
  return (
    <FlatList
      testID="entity-grid"
      data={items.filter(isValidDisplayItem)}
      numColumns={COLUMNS}
      keyExtractor={(item) => `${item.itemType}-${item._id}`}
      columnWrapperStyle={styles.columns}
      contentContainerStyle={[styles.list, { paddingBottom: spacing.xxl + tabBar }]}
      renderItem={({ item }) => <EntityCard item={item} size={size} artists={artists} />}
      ListEmptyComponent={<MessageState message={emptyMessage} />}
    />
  );
}

const styles = StyleSheet.create({
  list: { flexGrow: 1, padding: spacing.lg, paddingBottom: spacing.xxl },
  columns: { gap: spacing.md, marginBottom: spacing.lg },
});
