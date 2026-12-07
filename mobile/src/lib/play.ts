import type { Album, Song } from '@moodify/shared/types';
import { usePlayerStore } from '@/player/usePlayerStore';

export const albumPlaybackContext = (album: Album) => ({
  type: 'album' as const,
  entityId: album._id,
  entityTitle: album.title,
  supportsSmartShuffle: false,
});

type PlaybackContext = NonNullable<
  Parameters<ReturnType<typeof usePlayerStore.getState>['playAlbum']>[2]
>;

/**
 * Tap on a row of a list that is its own playback context: the current song of
 * that context toggles play/pause, anything else starts the list there.
 */
export function playFromList(songs: Song[], index: number, context?: PlaybackContext) {
  const { currentSong, currentPlaybackContext, togglePlay, playAlbum } = usePlayerStore.getState();
  const sameContext = !context || currentPlaybackContext?.entityId === context.entityId;
  if (sameContext && currentSong?._id === songs[index]?._id) togglePlay();
  else void playAlbum(songs, index, context);
}
