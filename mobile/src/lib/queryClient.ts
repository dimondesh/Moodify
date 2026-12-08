import { onlineManager, QueryClient } from '@tanstack/react-query';

/** Same defaults as the web (frontend/src/lib/queryClient.ts). src/offline/setup.ts
 * feeds onlineManager. */
export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 5 * 60 * 1000,
      retry: (count) => onlineManager.isOnline() && count < 1,
      networkMode: 'offlineFirst',
    },
    mutations: {
      networkMode: 'offlineFirst',
    },
  },
});
