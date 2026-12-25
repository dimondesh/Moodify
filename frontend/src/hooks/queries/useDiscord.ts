import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { disconnectDiscord, fetchDiscordStatus } from "@moodify/shared/api/discord";
import { queryKeys } from "@moodify/shared/queryKeys";
import { useAuthStore } from "@/stores/useAuthStore";

export function useDiscordStatus() {
  const signedIn = useAuthStore((s) => Boolean(s.user));
  return useQuery({
    queryKey: queryKeys.discord,
    queryFn: fetchDiscordStatus,
    enabled: signedIn,
  });
}

export function useDisconnectDiscord() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: disconnectDiscord,
    onSuccess: () =>
      queryClient.invalidateQueries({ queryKey: queryKeys.discord }),
  });
}
