import { useMutation, useQuery } from '@tanstack/react-query';
import { fetchMyPlaylists, toggleSongLikeApi } from '@moodify/shared/api/playlists';
import { findLikedPlaylist, isSongInPlaylist } from '@moodify/shared/lib/likedPlaylist';
import { queryKeys } from '@moodify/shared/queryKeys';
import { tap } from '@/lib/haptics';
import i18n from '@/lib/i18n';
import { queryClient } from '@/lib/queryClient';
import { useAuthStore } from '@/stores/useAuthStore';
import { toast } from '@/stores/useToastStore';
import { usePlayerStore } from './usePlayerStore';

/** Derived control state, same rules as the web's PlaybackControls. */
export function usePlayerControlsState() {
  const isAutoplayActive = usePlayerStore((s) => s.isAutoplayActive);
  const shuffleMode = usePlayerStore((s) => s.shuffleMode);
  const repeatMode = usePlayerStore((s) => s.repeatMode);
  const hasSong = usePlayerStore((s) => Boolean(s.currentSong));
  const currentIndex = usePlayerStore((s) => s.currentIndex);
  const queueLength = usePlayerStore((s) => s.queue.length);
  return {
    isAutoplayActive,
    shuffleMode: isAutoplayActive ? ('off' as const) : shuffleMode,
    repeatMode: isAutoplayActive ? ('off' as const) : repeatMode,
    isNextDisabled: !hasSong || (isAutoplayActive && currentIndex >= queueLength - 1),
    isPrevDisabled: !hasSong || (isAutoplayActive && currentIndex <= 0),
  };
}

/** Sparkles next to the artist: the track came from autoplay or smart shuffle. */
export function useShowSparkles() {
  return usePlayerStore((s) => {
    if (s.currentSongFromUserQueue) return false;
    if (s.isAutoplayActive) return true;
    if (s.shuffleMode !== 'smart' || !s.currentSong?._id) return false;
    return s.smartShuffleTrackIds.includes(s.currentSong._id);
  });
}

export function cycleRepeatMode() {
  const { isAutoplayActive, repeatMode, setRepeatMode } = usePlayerStore.getState();
  if (isAutoplayActive) return;
  setRepeatMode(repeatMode === 'off' ? 'all' : repeatMode === 'all' ? 'one' : 'off');
}

export function useMyPlaylists() {
  const userId = useAuthStore((s) => s.user?.id);
  return useQuery({
    queryKey: queryKeys.playlists.my,
    queryFn: fetchMyPlaylists,
    enabled: Boolean(userId),
  });
}

/**
 * Liked state from "my playlists" + toggle (web: useIsSongLiked + toggleSongLike).
 * `notify`: a toast says what happened, for a sheet that closes on the tap.
 */
export function useSongLike(songId: string | undefined, { notify = false } = {}) {
  const { data: playlists = [] } = useMyPlaylists();
  const liked = findLikedPlaylist(playlists);
  const isLiked = Boolean(songId && liked && isSongInPlaylist(liked, songId));
  const mutation = useMutation({
    mutationFn: ({ id }: { id: string; next: boolean }) => toggleSongLikeApi(id),
    onSuccess: async (res, { next }) => {
      tap();
      if (notify) toast.show(i18n.t(next ? 'player.addedToLiked' : 'player.removedFromLiked'));
      await queryClient.invalidateQueries({ queryKey: queryKeys.playlists.my });
      if (res.playlistId) {
        await queryClient.invalidateQueries({ queryKey: queryKeys.playlists.detail(res.playlistId) });
      }
    },
    onError: () => toast.error(i18n.t('errors.toggleSongLikeError')),
  });
  return {
    isLiked,
    /** What the user asked for, while the request is still on its way. */
    shownLiked: mutation.isPending ? mutation.variables.next : isLiked,
    isPending: mutation.isPending,
    toggle: () => {
      if (!songId || mutation.isPending) return;
      mutation.mutate({ id: songId, next: !isLiked });
    },
  };
}
