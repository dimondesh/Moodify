/**
 * React Query hooks over @moodify/shared/api, with the web's query keys and
 * stale times (frontend/src/hooks/queries).
 */
import { useCallback } from 'react';
import { AppState } from 'react-native';
import { keepPreviousData, useMutation, useQuery } from '@tanstack/react-query';
import {
  clearAlbumRequests,
  createAlbumRequest,
  fetchAlbumRequests,
  fetchAlbumRequestsOpen,
} from '@moodify/shared/api/albumRequests';
import { fetchApiEndpoint, fetchHomeBootstrap } from '@moodify/shared/api/home';
import { fetchHubById, fetchHubsForUser, fetchHubTree } from '@moodify/shared/api/hubs';
import {
  fetchLibrarySummary,
  toggleAlbumInLibrary,
  toggleArtistFollow,
  togglePlaylistInLibrary,
} from '@moodify/shared/api/library';
import { fetchAlbumById, fetchArtistById, fetchArtists } from '@moodify/shared/api/music';
import {
  fetchOwnedPlaylists,
  fetchPlaylistById,
  fetchPlaylistRecommendations,
} from '@moodify/shared/api/playlists';
import {
  fetchAllTopTracksThisMonth,
  fetchProfilePageData,
  toggleFollow,
  type ProfileListItem,
} from '@moodify/shared/api/profile';
import {
  addRecentSearch,
  clearRecentSearches,
  fetchDiscoverSearchPreview,
  fetchRecentSearches,
  fetchSearch,
  removeRecentSearch,
} from '@moodify/shared/api/search';
import { queryKeys } from '@moodify/shared/queryKeys';
import type { HubFilters } from '@moodify/shared/types';
import { tap } from '@/lib/haptics';
import i18n from '@/lib/i18n';
import { queryClient } from '@/lib/queryClient';
import { useAuthStore } from '@/stores/useAuthStore';
import { useChatStore } from '@/stores/useChatStore';
import { toast } from '@/stores/useToastStore';

const HOUR = 60 * 60 * 1000;
const REQUESTS_POLL_MS = 5000;

export function useHomeBootstrap() {
  const userId = useAuthStore((s) => s.user?.id);
  return useQuery({
    queryKey: queryKeys.home.bootstrap(userId ?? '__guest__'),
    queryFn: fetchHomeBootstrap,
  });
}

/** For useFocusEffect on the home screen: the tab stays mounted for days, so
 * check a stale feed when it is shown again or the app comes back. */
export function useRefreshHomeOnReturn() {
  const userId = useAuthStore((s) => s.user?.id);
  return useCallback(() => {
    const refresh = () =>
      void queryClient.refetchQueries(
        { queryKey: queryKeys.home.bootstrap(userId ?? '__guest__'), type: 'active', stale: true },
        { cancelRefetch: false },
      );
    refresh();
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') refresh();
    });
    return () => subscription.remove();
  }, [userId]);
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

export function useHubTree() {
  return useQuery({ queryKey: queryKeys.hubs.tree, queryFn: fetchHubTree, staleTime: 6 * HOUR });
}

/** Ids of genre hubs by the user's taste; keyed by user so accounts don't share them. */
export function useHubsForUser() {
  const userId = useAuthStore((s) => s.user?.id);
  return useQuery({
    queryKey: [...queryKeys.hubs.forYou, userId],
    queryFn: fetchHubsForUser,
    enabled: Boolean(userId),
    staleTime: 6 * HOUR,
  });
}

export function useHub(id: string | undefined, filters: HubFilters = {}) {
  return useQuery({
    queryKey: queryKeys.hubs.detail(id ?? '', filters),
    queryFn: () => fetchHubById(id!, filters),
    enabled: Boolean(id),
    staleTime: 6 * HOUR,
    // Keep the page while a chip loads, but never show another hub's content.
    placeholderData: (previous) => (previous?.hub._id === id ? previous : undefined),
  });
}

export function usePlaylist(id: string | undefined) {
  return useQuery({
    queryKey: queryKeys.playlists.detail(id ?? ''),
    queryFn: () => fetchPlaylistById(id!),
    enabled: Boolean(id),
    staleTime: HOUR,
  });
}

export function usePlaylistRecommendations(id: string | undefined) {
  return useQuery({
    queryKey: queryKeys.playlists.recommendations(id ?? ''),
    queryFn: () => fetchPlaylistRecommendations(id!),
    enabled: Boolean(id),
  });
}

export function useTopTracks(userId: string | undefined) {
  return useQuery({
    queryKey: [...queryKeys.profile.data(userId ?? ''), 'top-tracks'],
    queryFn: () => fetchAllTopTracksThisMonth(userId!),
    enabled: Boolean(userId),
  });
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
    onSuccess: () => {
      tap();
      return refreshLibrary();
    },
    onError: () => toast.error(i18n.t('errors.toggleAlbumError')),
  });
  return {
    inLibrary: Boolean(data?.albums.some((a) => a._id === albumId)),
    isPending: mutation.isPending,
    toggle: () => {
      if (mutation.isPending) return;
      mutation.mutate();
    },
  };
}

export function usePlaylistInLibrary(playlistId: string) {
  const { data } = useLibrarySummary();
  const mutation = useMutation({
    mutationFn: () => togglePlaylistInLibrary(playlistId),
    onSuccess: () => {
      tap();
      return Promise.all([
        refreshLibrary(),
        queryClient.invalidateQueries({ queryKey: queryKeys.playlists.my }),
      ]);
    },
    onError: () => toast.error(i18n.t('common.failedToUpdateLibrary')),
  });
  return {
    inLibrary: Boolean(data?.playlists.some((p) => p._id === playlistId)),
    isPending: mutation.isPending,
    toggle: () => {
      if (mutation.isPending) return;
      mutation.mutate();
    },
  };
}

export function useArtistFollow(artistId: string) {
  const { data } = useLibrarySummary();
  const mutation = useMutation({
    mutationFn: () => toggleArtistFollow(artistId),
    onSuccess: () => {
      tap();
      return refreshLibrary();
    },
    onError: () => toast.error(i18n.t('common.failedToChangeFollowStatus')),
  });
  return {
    isFollowed: Boolean(data?.followedArtists.some((a) => a._id === artistId)),
    isPending: mutation.isPending,
    toggle: () => {
      if (mutation.isPending) return;
      mutation.mutate();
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

export function useSearchSuggestions(query: string) {
  return useQuery({
    queryKey: queryKeys.search.suggest(query),
    queryFn: () => fetchDiscoverSearchPreview(query, 6),
    enabled: query.length > 0,
    placeholderData: keepPreviousData,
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

export function useProfile(userId: string) {
  return useQuery({
    queryKey: queryKeys.profile.data(userId),
    queryFn: () => fetchProfilePageData(userId),
    enabled: Boolean(userId),
  });
}

export function useUserList(userId: string, kind: 'followers' | 'following' | 'playlists') {
  return useQuery({
    queryKey: [...queryKeys.profile.data(userId), kind],
    queryFn: async () =>
      (await fetchApiEndpoint<{ items?: ProfileListItem[] }>(`/users/${userId}/${kind}`)).items ??
      [],
    enabled: Boolean(userId),
  });
}

export function useUserFollow(userId: string) {
  const myId = useAuthStore((s) => s.user?.id);
  const mutation = useMutation({
    mutationFn: () => toggleFollow(userId),
    onSuccess: () => {
      // Mutual follows are who can be messaged.
      void useChatStore.getState().fetchUsers();
      return Promise.all(
        [userId, myId].map((id) =>
          queryClient.invalidateQueries({ queryKey: queryKeys.profile.data(id ?? '') }),
        ),
      );
    },
    onError: () => toast.error(i18n.t('common.failedToChangeFollowStatus')),
  });
  return {
    isPending: mutation.isPending,
    toggle: () => {
      if (mutation.isPending) return;
      tap();
      mutation.mutate();
    },
  };
}

/** Polled while an album is being added; `active` is false when another screen covers the list. */
export function useAlbumRequests(active: boolean) {
  const userId = useAuthStore((s) => s.user?.id);
  return useQuery({
    queryKey: [...queryKeys.albumRequests, userId],
    queryFn: fetchAlbumRequests,
    enabled: Boolean(userId),
    staleTime: 0,
    refetchInterval: (query) =>
      active && query.state.data?.some((r) => r.status === 'processing')
        ? REQUESTS_POLL_MS
        : false,
  });
}

/** True until the server says otherwise. */
export function useAlbumRequestsOpen() {
  const userId = useAuthStore((s) => s.user?.id);
  const { data } = useQuery({
    queryKey: [...queryKeys.albumRequests, 'open'],
    queryFn: fetchAlbumRequestsOpen,
    enabled: Boolean(userId),
    staleTime: 0,
  });
  return data ?? true;
}

export function useClearAlbumRequests() {
  return useMutation({
    mutationFn: clearAlbumRequests,
    onSettled: () => queryClient.invalidateQueries({ queryKey: queryKeys.albumRequests }),
  });
}

export function useCreateAlbumRequest() {
  return useMutation({
    mutationFn: createAlbumRequest,
    // After an error too: adding may have just been turned off.
    onSettled: () => queryClient.invalidateQueries({ queryKey: queryKeys.albumRequests }),
  });
}
