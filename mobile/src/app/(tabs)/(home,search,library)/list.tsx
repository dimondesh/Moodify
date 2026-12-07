import { StyleSheet, View } from 'react-native';
import { useLocalSearchParams } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { EntityGrid } from '@/components/EntityGrid';
import { StackHeader } from '@/components/StackHeader';
import { usePageDataStore } from '@/stores/usePageDataStore';
import { colors } from '@/theme';

/** "Show all" grid (web: DisplayListPage). */
export default function ListScreen() {
  const { t } = useTranslation();
  const { key } = useLocalSearchParams<{ key?: string }>();
  const page = usePageDataStore((s) => s.pages[key ?? '']);
  return (
    <View style={styles.screen}>
      <StackHeader title={page?.title ?? t('pages.displayList.title')} />
      <EntityGrid items={page?.items ?? []} emptyMessage={t('common.noData')} />
    </View>
  );
}

const styles = StyleSheet.create({ screen: { flex: 1, backgroundColor: colors.background } });
