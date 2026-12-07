import { useQuery } from "@tanstack/react-query";
import { fetchArtists } from "@moodify/shared/api/music";
import { queryKeys } from "@moodify/shared/queryKeys";

const STALE_TIME = 24 * 60 * 60 * 1000;

export function useArtists() {
  return useQuery({
    queryKey: queryKeys.artists,
    queryFn: fetchArtists,
    staleTime: STALE_TIME,
  });
}
