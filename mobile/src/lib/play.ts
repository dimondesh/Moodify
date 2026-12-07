import { fetchEntitySongsForPlay } from '@moodify/shared/api/music';
import { isGeneratedPlaylistType } from '@moodify/shared/lib/playlistKinds';
import type { Album, PlaylistKind } from '@moodify/shared/types';
import i18n from '@/lib/i18n';
import { usePlayerStore } from '@/player/usePlayerStore';
import { toast } from '@/stores/useToastStore';

export const albumPlaybackContext = (album: Album) => ({
  type: 'album' as const,
  entityId: album._id,
  entityTitle: album.title,
  supportsSmartShuffle: false,
});

/**
 * Loads and plays a playlist with the web's playback context. Until
 * PlaylistDetailsPage (phase 3b) this is what tapping a playlist does.
 */
export async function playPlaylist(id: string, title: string, kind: PlaylistKind | undefined) {
  const { currentPlaybackContext, togglePlay, playAlbum } = usePlayerStore.getState();
  if (currentPlaybackContext?.type === 'playlist' && currentPlaybackContext.entityId === id) {
    togglePlay();
    return;
  }
  try {
    const songs = await fetchEntitySongsForPlay('playlist', id);
    if (songs.length === 0) {
      toast.show(i18n.t('mobile.playlistEmpty'));
      return;
    }
    await playAlbum(songs, 0, {
      type: 'playlist',
      entityId: id,
      entityTitle: title,
      supportsSmartShuffle: !isGeneratedPlaylistType(kind),
    });
  } catch {
    toast.error(i18n.t('errors.loadingFailed'));
  }
}
