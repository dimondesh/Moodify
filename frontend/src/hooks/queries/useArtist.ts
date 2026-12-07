import { useQuery } from "@tanstack/react-query";
import { fetchArtistById } from "@moodify/shared/api/music";
import { queryKeys } from "@moodify/shared/queryKeys";

const STALE_TIME = 24 * 60 * 60 * 1000;

export function useArtist(artistId: string | undefined) {
  return useQuery({
    queryKey: queryKeys.artist(artistId ?? ""),
    queryFn: () => fetchArtistById(artistId!),
    enabled: Boolean(artistId),
    staleTime: STALE_TIME,
  });
}
