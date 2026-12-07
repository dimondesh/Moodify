import { QueryClient } from '@tanstack/react-query';

/** Same defaults as the web (frontend/src/lib/queryClient.ts). Network status
 * (NetInfo → onlineManager) comes with offline mode in phase 5. */
export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 5 * 60 * 1000,
      retry: 1,
      networkMode: 'offlineFirst',
    },
    mutations: {
      networkMode: 'offlineFirst',
    },
  },
});
