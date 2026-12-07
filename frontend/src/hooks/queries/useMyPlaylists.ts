import { useQuery } from "@tanstack/react-query";
import { fetchMyPlaylists } from "@moodify/shared/api/playlists";
import { queryKeys } from "@moodify/shared/queryKeys";
import { useAuthStore } from "@/stores/useAuthStore";

export function useMyPlaylists() {
  const userId = useAuthStore((s) => s.user?.id);

  return useQuery({
    queryKey: queryKeys.playlists.my,
    queryFn: fetchMyPlaylists,
    enabled: Boolean(userId),
  });
}
