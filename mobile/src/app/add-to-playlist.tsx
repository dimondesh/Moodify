import { useState } from 'react';
import { FlatList, Pressable, StyleSheet, View } from 'react-native';
import { router } from 'expo-router';
import { useTranslation } from 'react-i18next';
import {
  addSongToPlaylistApi,
  createPlaylistFromSong,
  removeSongFromPlaylistApi,
} from '@moodify/shared/api/playlists';
import { getPlaylistDisplayTitle } from '@moodify/shared/lib/entityDisplay';
import { countKey } from '@moodify/shared/lib/listens';
import { queryKeys } from '@moodify/shared/queryKeys';
import type { Song } from '@moodify/shared/types';
import { useTranslate } from '@/hooks/useTranslate';
import { icons, Icon } from '@/components/Icon';
import { MediaRow } from '@/components/MediaRow';
import { SheetGrabber, SheetHeader, SheetItem, useSheetBottomInset } from '@/components/Sheet';
import { LoadingState } from '@/components/States';
import { useOwnedPlaylists } from '@/hooks/queries';
import { LIKED_PLAYLIST_IMAGES } from '@/lib/cdn';
import { queryClient } from '@/lib/queryClient';
import { tap } from '@/lib/haptics';
import { artistNames } from '@/player/format';
import { useSongLike } from '@/player/hooks';
import { useSongSheetStore } from '@/stores/useSongSheetStore';
import { toast } from '@/stores/useToastStore';
import { colors, spacing } from '@/theme';

const refreshPlaylists = (playlistId?: string) =>
  Promise.all([
    queryClient.invalidateQueries({ queryKey: queryKeys.playlists.owned }),
    queryClient.invalidateQueries({ queryKey: queryKeys.playlists.my }),
    playlistId
      ? queryClient.invalidateQueries({ queryKey: queryKeys.playlists.detail(playlistId) })
      : null,
  ]);

function Check({ checked, onPress }: { checked: boolean; onPress: () => void }) {
  return (
    // The row's own press stops short of `right`; screen readers use the row.
    <Pressable accessible={false} hitSlop={10} onPress={onPress}>
      <Icon
        name={checked ? icons.checkCircle : icons.circle}
        size={24}
        color={checked ? colors.primary : colors.mutedForeground}
      />
    </Pressable>
  );
}

function AddToPlaylist({ song }: { song: Song }) {
  const { t, i18n } = useTranslation();
  const bottom = useSheetBottomInset();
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
      tap();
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
      tap();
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
    <>
      <View collapsable={false} style={styles.top}>
        <SheetGrabber />
        <SheetHeader images={song.images} title={song.title} subtitle={artistNames(song)} />
      </View>
      <FlatList
        data={playlists}
        keyExtractor={(p) => p._id}
        contentContainerStyle={[styles.list, { paddingBottom: spacing.xxl + bottom }]}
        ListHeaderComponent={
          <>
            <SheetItem
              testID="new-playlist"
              icon={icons.add}
              label={t('player.newPlaylist')}
              disabled={creating}
              onPress={() => void createNew()}
            />
            <MediaRow
              testID="add-to-liked"
              title={t('sidebar.likedSongs')}
              subtitle={t('sidebar.subtitle.playlist')}
              images={LIKED_PLAYLIST_IMAGES}
              onPress={like.toggle}
              right={<Check checked={like.shownLiked} onPress={like.toggle} />}
            />
          </>
        }
        renderItem={({ item }) => {
          const isIn = overrides[item._id] ?? item.songs.some((s) => s._id === song._id);
          return (
            <MediaRow
              title={getPlaylistDisplayTitle(item, i18n.language, translate)}
              subtitle={`${item.songs.length} ${t(countKey('tracks', item.songs.length, i18n.language))}`}
              images={item.images}
              onPress={() => void toggle(item._id, isIn)}
              right={<Check checked={isIn} onPress={() => void toggle(item._id, isIn)} />}
            />
          );
        }}
        ListFooterComponent={owned.isPending ? <LoadingState /> : undefined}
      />
    </>
  );
}

export default function AddToPlaylistScreen() {
  const song = useSongSheetStore((s) => s.song);
  return song ? <AddToPlaylist song={song} /> : null;
}

const styles = StyleSheet.create({
  top: { paddingTop: spacing.xl },
  list: { paddingHorizontal: spacing.lg, paddingBottom: spacing.xxl },
});
