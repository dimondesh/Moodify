import { ActivityIndicator, FlatList, Pressable, StyleSheet, Text, View } from 'react-native';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Link } from 'expo-router';
import { fetchMyPlaylists } from '@moodify/shared/api/playlists';
import { queryKeys } from '@moodify/shared/queryKeys';
import { Button } from '@/components/Button';
import { Screen } from '@/components/Screen';
import { useAuthStore } from '@/stores/useAuthStore';
import { colors, radius, spacing, typography } from '@/theme';

/**
 * Placeholder until phase 3a (LibraryPage). Lists "my playlists" through the
 * shared API + React Query to prove the token and API wiring end to end.
 */
export default function LibraryScreen() {
  const { t } = useTranslation();
  const logout = useAuthStore((s) => s.logout);
  const userId = useAuthStore((s) => s.user?.id);
  const playlists = useQuery({
    queryKey: queryKeys.playlists.my,
    queryFn: fetchMyPlaylists,
    enabled: Boolean(userId),
  });

  return (
    <Screen title={t('bottomNav.library')}>
      <FlatList
        testID="library-list"
        data={playlists.data ?? []}
        keyExtractor={(p) => p._id}
        contentContainerStyle={styles.list}
        renderItem={({ item }) => (
          <View style={styles.row}>
            <Text style={styles.rowTitle} numberOfLines={1}>
              {item.type === 'LIKED_SONGS' ? t('sidebar.likedSongs') : item.title}
            </Text>
            <Text style={styles.rowMeta}>{item.songs?.length ?? 0}</Text>
          </View>
        )}
        ListEmptyComponent={
          playlists.isPending ? (
            <ActivityIndicator color={colors.mutedForeground} />
          ) : playlists.isError ? (
            <Text style={styles.muted}>{t('errors.loadingFailed')}</Text>
          ) : (
            <Text style={styles.muted}>{t('mobile.emptyPlaylists')}</Text>
          )
        }
        ListFooterComponent={
          <View style={styles.footer}>
            {__DEV__ ? (
              <Link href="/dev/spike" asChild>
                <Pressable testID="open-spike" style={styles.devLink}>
                  <Text style={styles.muted}>Audio spike (dev)</Text>
                </Pressable>
              </Link>
            ) : null}
            <Button
              testID="logout"
              variant="secondary"
              title={t('topbar.logout')}
              onPress={() => void logout()}
            />
          </View>
        }
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  list: { gap: spacing.sm, paddingBottom: spacing.xxl },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    padding: spacing.md,
    borderRadius: radius.lg,
    backgroundColor: colors.card,
  },
  rowTitle: { ...typography.body, color: colors.foreground, flex: 1 },
  rowMeta: { ...typography.caption, color: colors.mutedForeground },
  muted: { ...typography.body, color: colors.mutedForeground },
  footer: { gap: spacing.lg, marginTop: spacing.xl },
  devLink: { paddingVertical: spacing.sm },
});
