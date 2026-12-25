import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  clearAlbumRequests,
  createAlbumRequest,
  fetchAlbumRequests,
  fetchAlbumRequestsOpen,
} from "@moodify/shared/api/albumRequests";
import { queryKeys } from "@moodify/shared/queryKeys";
import { useAuthStore } from "@/stores/useAuthStore";

const POLL_MS = 5000;

export function useAlbumRequests() {
  const userId = useAuthStore((s) => s.user?.id);
  return useQuery({
    queryKey: [...queryKeys.albumRequests, userId],
    queryFn: fetchAlbumRequests,
    enabled: Boolean(userId),
    staleTime: 0,
    refetchInterval: (query) =>
      query.state.data?.some((r) => r.status === "processing")
        ? POLL_MS
        : false,
  });
}

/** True until the server says otherwise. */
export function useAlbumRequestsOpen() {
  const userId = useAuthStore((s) => s.user?.id);
  const { data } = useQuery({
    queryKey: [...queryKeys.albumRequests, "open"],
    queryFn: fetchAlbumRequestsOpen,
    enabled: Boolean(userId),
    staleTime: 0,
  });
  return data ?? true;
}

export function useCreateAlbumRequest() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: createAlbumRequest,
    // After an error too: adding may have just been turned off.
    onSettled: () =>
      queryClient.invalidateQueries({ queryKey: queryKeys.albumRequests }),
  });
}

export function useClearAlbumRequests() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: clearAlbumRequests,
    onSettled: () =>
      queryClient.invalidateQueries({ queryKey: queryKeys.albumRequests }),
  });
}
