import { ActivityIndicator, FlatList, Pressable, StyleSheet, Text, View } from 'react-native';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Link } from 'expo-router';
import { fetchEntitySongsForPlay } from '@moodify/shared/api/music';
import { fetchMyPlaylists } from '@moodify/shared/api/playlists';
import { isGeneratedPlaylistType } from '@moodify/shared/lib/playlistKinds';
import type { Playlist } from '@moodify/shared/types';
import { queryKeys } from '@moodify/shared/queryKeys';
import { Button } from '@/components/Button';
import { Screen } from '@/components/Screen';
import { usePlayerStore } from '@/player/usePlayerStore';
import { useAuthStore } from '@/stores/useAuthStore';
import { toast } from '@/stores/useToastStore';
import { colors, radius, spacing, typography } from '@/theme';

/**
 * Placeholder until phase 3a (LibraryPage). Lists "my playlists"; a tap plays
 * the playlist with the web's playback context (shuffle prefs, smart shuffle).
 */
export default function LibraryScreen() {
  const { t } = useTranslation();
  const playPlaylist = async (playlist: Playlist, title: string) => {
    try {
      const songs = await fetchEntitySongsForPlay('playlist', playlist._id);
      if (songs.length === 0) {
        toast.show(t('mobile.playlistEmpty'));
        return;
      }
      await usePlayerStore.getState().playAlbum(songs, 0, {
        type: 'playlist',
        entityId: playlist._id,
        entityTitle: title,
        supportsSmartShuffle: !isGeneratedPlaylistType(playlist.type),
      });
    } catch {
      toast.error(t('errors.loadingFailed'));
    }
  };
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
        renderItem={({ item }) => {
          const title = item.type === 'LIKED_SONGS' ? t('sidebar.likedSongs') : item.title;
          return (
            <Pressable
              testID={`playlist-${item._id}`}
              accessibilityRole="button"
              onPress={() => void playPlaylist(item, title)}
              style={({ pressed }) => [styles.row, pressed && styles.pressed]}>
              <Text style={styles.rowTitle} numberOfLines={1}>
                {title}
              </Text>
              <Text style={styles.rowMeta}>{item.songs?.length ?? 0}</Text>
            </Pressable>
          );
        }}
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
  pressed: { opacity: 0.6 },
  rowTitle: { ...typography.body, color: colors.foreground, flex: 1 },
  rowMeta: { ...typography.caption, color: colors.mutedForeground },
  muted: { ...typography.body, color: colors.mutedForeground },
  footer: { gap: spacing.lg, marginTop: spacing.xl },
  devLink: { paddingVertical: spacing.sm },
});
