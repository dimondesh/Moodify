import { useState } from 'react';
import { FlatList, StyleSheet, Text, View } from 'react-native';
import { router } from 'expo-router';
import { useTranslation } from 'react-i18next';
import {
  addSongToPlaylistApi,
  createPlaylistFromSong,
  removeSongFromPlaylistApi,
} from '@moodify/shared/api/playlists';
import { getPlaylistDisplayTitle } from '@moodify/shared/lib/entityDisplay';
import { queryKeys } from '@moodify/shared/queryKeys';
import type { Song } from '@moodify/shared/types';
import { useTranslate } from '@/hooks/useTranslate';
import { Button } from '@/components/Button';
import { icons, Icon } from '@/components/Icon';
import { MediaRow } from '@/components/MediaRow';
import { LoadingState } from '@/components/States';
import { useOwnedPlaylists } from '@/hooks/queries';
import { LIKED_PLAYLIST_IMAGES } from '@/lib/cdn';
import { queryClient } from '@/lib/queryClient';
import { useSongLike } from '@/player/hooks';
import { useSongSheetStore } from '@/stores/useSongSheetStore';
import { toast } from '@/stores/useToastStore';
import { colors, spacing, typography } from '@/theme';

const refreshPlaylists = (playlistId?: string) =>
  Promise.all([
    queryClient.invalidateQueries({ queryKey: queryKeys.playlists.owned }),
    queryClient.invalidateQueries({ queryKey: queryKeys.playlists.my }),
    playlistId
      ? queryClient.invalidateQueries({ queryKey: queryKeys.playlists.detail(playlistId) })
      : null,
  ]);

function Check({ checked }: { checked: boolean }) {
  return (
    <Icon
      name={checked ? icons.checkCircle : icons.circle}
      size={24}
      color={checked ? colors.primary : colors.mutedForeground}
    />
  );
}

function AddToPlaylist({ song }: { song: Song }) {
  const { t, i18n } = useTranslation();
  const translate = useTranslate();
  const owned = useOwnedPlaylists();
  const like = useSongLike(song._id);
  // Optimistic membership, over what the server list says.
  const [overrides, setOverrides] = useState<Record<string, boolean>>({});
  const [creating, setCreating] = useState(false);

  const toggle = async (playlistId: string, wasIn: boolean) => {
    setOverrides((o) => ({ ...o, [playlistId]: !wasIn }));
    try {
      if (wasIn) await removeSongFromPlaylistApi(playlistId, song._id);
      else await addSongToPlaylistApi(playlistId, song._id);
      await refreshPlaylists(playlistId);
    } catch {
      setOverrides((o) => ({ ...o, [playlistId]: wasIn }));
      toast.error(t('player.playlistUpdateError'));
    }
  };

  const createNew = async () => {
    setCreating(true);
    try {
      await createPlaylistFromSong(song._id, song.title);
      await refreshPlaylists();
      toast.show(t('mobile.playlistCreated', { title: song.title }));
      router.back();
    } catch {
      setCreating(false);
      toast.error(t('player.playlistUpdateError'));
    }
  };

  const playlists = (owned.data ?? []).filter((p) => p.type !== 'LIKED_SONGS');

  return (
    <View style={styles.screen}>
      <View style={styles.header}>
        <Text accessibilityRole="header" style={styles.title}>
          {t('player.addToPlaylist')}
        </Text>
        <Text numberOfLines={1} style={styles.subtitle}>
          {song.title}
        </Text>
        <Button
          testID="new-playlist"
          variant="secondary"
          title={t('player.newPlaylist')}
          loading={creating}
          onPress={() => void createNew()}
        />
      </View>
      <FlatList
        data={playlists}
        keyExtractor={(p) => p._id}
        contentContainerStyle={styles.list}
        ListHeaderComponent={
          <MediaRow
            testID="add-to-liked"
            title={t('sidebar.likedSongs')}
            subtitle={t('sidebar.subtitle.playlist')}
            images={LIKED_PLAYLIST_IMAGES}
            onPress={like.toggle}
            right={<Check checked={like.isLiked} />}
          />
        }
        renderItem={({ item }) => {
          const isIn = overrides[item._id] ?? item.songs.some((s) => s._id === song._id);
          return (
            <MediaRow
              title={getPlaylistDisplayTitle(item, i18n.language, translate)}
              subtitle={`${item.songs.length} ${t('sidebar.subtitle.songs')}`}
              images={item.images}
              onPress={() => void toggle(item._id, isIn)}
              right={<Check checked={isIn} />}
            />
          );
        }}
        ListFooterComponent={owned.isPending ? <LoadingState /> : undefined}
      />
    </View>
  );
}

export default function AddToPlaylistScreen() {
  const song = useSongSheetStore((s) => s.song);
  return song ? <AddToPlaylist song={song} /> : null;
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.card },
  header: { padding: spacing.lg, paddingTop: spacing.xl, gap: spacing.sm },
  title: { ...typography.heading, color: colors.foreground, textAlign: 'center' },
  subtitle: { ...typography.caption, color: colors.mutedForeground, textAlign: 'center' },
  list: { paddingHorizontal: spacing.lg, paddingBottom: spacing.xxl },
});
