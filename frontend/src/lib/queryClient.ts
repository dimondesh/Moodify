import { QueryClient } from "@tanstack/react-query";

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 5 * 60 * 1000,
      retry: 1,
      refetchOnWindowFocus: false,
      // Default "online" pauses queries while the browser reports offline, so
      // query functions with an IndexedDB branch (album/playlist/library)
      // never ran and offline pages spun forever. "offlineFirst" runs the
      // queryFn once and only pauses retries.
      networkMode: "offlineFirst",
    },
    mutations: {
      networkMode: "offlineFirst",
    },
  },
});
