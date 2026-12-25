import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  createAlbumRequest,
  fetchAlbumRequests,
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

export function useCreateAlbumRequest() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: createAlbumRequest,
    onSuccess: () =>
      queryClient.invalidateQueries({ queryKey: queryKeys.albumRequests }),
  });
}
