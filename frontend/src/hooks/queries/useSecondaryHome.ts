import { useQuery } from "@tanstack/react-query";
import { fetchSecondaryHomeWithToast } from "@moodify/shared/api/music";
import { queryKeys } from "@moodify/shared/queryKeys";

export function useSecondaryHome() {
  return useQuery({
    queryKey: queryKeys.home.secondary,
    queryFn: fetchSecondaryHomeWithToast,
  });
}
