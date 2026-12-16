import { useQuery } from "@tanstack/react-query";
import {
  fetchHubTree,
  fetchHubsForUser,
  fetchHubById,
} from "@moodify/shared/api/hubs";
import { queryKeys } from "@moodify/shared/queryKeys";
import type { HubFilters } from "@moodify/shared/types";

const STALE_TIME = 6 * 60 * 60 * 1000;

export function useHubTree() {
  return useQuery({
    queryKey: queryKeys.hubs.tree,
    queryFn: fetchHubTree,
    staleTime: STALE_TIME,
  });
}

/** Ids of genre hubs by the user's taste; keyed by user so accounts don't share them. */
export function useHubsForUser(userId: string | undefined) {
  return useQuery({
    queryKey: [...queryKeys.hubs.forYou, userId],
    queryFn: fetchHubsForUser,
    enabled: Boolean(userId),
    staleTime: STALE_TIME,
  });
}

export function useHub(hubId: string | undefined, filters: HubFilters = {}) {
  return useQuery({
    queryKey: queryKeys.hubs.detail(hubId ?? "", filters),
    queryFn: () => fetchHubById(hubId!, filters),
    enabled: Boolean(hubId),
    staleTime: STALE_TIME,
    // Keep the page while a chip loads, but never show another hub's content.
    placeholderData: (previous) =>
      previous?.hub._id === hubId ? previous : undefined,
  });
}
