/**
 * React Query hooks over @moodify/shared/api, with the web's query keys and
 * stale times (frontend/src/hooks/queries).
 */
import { useMutation, useQuery } from '@tanstack/react-query';
import { fetchHomeBootstrap } from '@moodify/shared/api/home';
import { fetchHubs } from '@moodify/shared/api/hubs';
import {
  fetchLibrarySummary,
  toggleAlbumInLibrary,
  toggleArtistFollow,
} from '@moodify/shared/api/library';
import { fetchAlbumById, fetchArtistById, fetchArtists } from '@moodify/shared/api/music';
import { fetchOwnedPlaylists } from '@moodify/shared/api/playlists';
import {
  addRecentSearch,
  clearRecentSearches,
  fetchRecentSearches,
  fetchSearch,
  removeRecentSearch,
} from '@moodify/shared/api/search';
import { queryKeys } from '@moodify/shared/queryKeys';
import i18n from '@/lib/i18n';
import { queryClient } from '@/lib/queryClient';
import { useAuthStore } from '@/stores/useAuthStore';
import { toast } from '@/stores/useToastStore';

const HOUR = 60 * 60 * 1000;

export function useHomeBootstrap() {
  const userId = useAuthStore((s) => s.user?.id);
  return useQuery({
    queryKey: queryKeys.home.bootstrap(userId ?? '__guest__'),
    queryFn: fetchHomeBootstrap,
  });
}

/** All artists: resolves the bare artist ids some feed items carry. */
export function useArtists() {
  return useQuery({ queryKey: queryKeys.artists, queryFn: fetchArtists, staleTime: 24 * HOUR });
}

export function useAlbum(id: string | undefined) {
  return useQuery({
    queryKey: queryKeys.album(id ?? ''),
    queryFn: () => fetchAlbumById(id!),
    enabled: Boolean(id),
    staleTime: 24 * HOUR,
  });
}

export function useArtist(id: string | undefined) {
  return useQuery({
    queryKey: queryKeys.artist(id ?? ''),
    queryFn: () => fetchArtistById(id!),
    enabled: Boolean(id),
    staleTime: 24 * HOUR,
  });
}

export function useHubs() {
  return useQuery({ queryKey: queryKeys.hubs.list, queryFn: fetchHubs, staleTime: 6 * HOUR });
}

export function useLibrarySummary() {
  const userId = useAuthStore((s) => s.user?.id);
  return useQuery({
    queryKey: queryKeys.library.summary,
    queryFn: fetchLibrarySummary,
    enabled: Boolean(userId),
  });
}

export function useOwnedPlaylists() {
  const userId = useAuthStore((s) => s.user?.id);
  return useQuery({
    queryKey: queryKeys.playlists.owned,
    queryFn: fetchOwnedPlaylists,
    enabled: Boolean(userId),
  });
}

const refreshLibrary = () => queryClient.invalidateQueries({ queryKey: queryKeys.library.summary });

export function useAlbumInLibrary(albumId: string) {
  const { data } = useLibrarySummary();
  const mutation = useMutation({
    mutationFn: () => toggleAlbumInLibrary(albumId),
    onSuccess: refreshLibrary,
    onError: () => toast.error(i18n.t('errors.toggleAlbumError')),
  });
  return {
    inLibrary: Boolean(data?.albums.some((a) => a._id === albumId)),
    isPending: mutation.isPending,
    toggle: () => {
      if (!mutation.isPending) mutation.mutate();
    },
  };
}

export function useArtistFollow(artistId: string) {
  const { data } = useLibrarySummary();
  const mutation = useMutation({
    mutationFn: () => toggleArtistFollow(artistId),
    onSuccess: refreshLibrary,
    onError: () => toast.error(i18n.t('common.failedToChangeFollowStatus')),
  });
  return {
    isFollowed: Boolean(data?.followedArtists.some((a) => a._id === artistId)),
    isPending: mutation.isPending,
    toggle: () => {
      if (!mutation.isPending) mutation.mutate();
    },
  };
}

export function useSearchQuery(query: string) {
  const trimmed = query.trim();
  return useQuery({
    queryKey: queryKeys.search.results(trimmed),
    queryFn: () => fetchSearch(trimmed),
    enabled: trimmed.length > 0,
  });
}

export function useRecentSearches() {
  const userId = useAuthStore((s) => s.user?.id);
  return useQuery({
    queryKey: queryKeys.search.recent,
    queryFn: fetchRecentSearches,
    enabled: Boolean(userId),
  });
}

const refreshRecent = () => queryClient.invalidateQueries({ queryKey: queryKeys.search.recent });

export function useRecentSearchActions() {
  const add = useMutation({
    mutationFn: ({ id, type }: { id: string; type: string }) => addRecentSearch(id, type),
    onSuccess: refreshRecent,
  });
  const remove = useMutation({ mutationFn: removeRecentSearch, onSuccess: refreshRecent });
  const clear = useMutation({ mutationFn: clearRecentSearches, onSuccess: refreshRecent });
  return {
    add: (id: string, type: string) => add.mutate({ id, type }),
    remove: (searchId: string) => remove.mutate(searchId),
    clear: () => clear.mutate(),
  };
}
