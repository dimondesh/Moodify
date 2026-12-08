/** Ties downloads to the account, the network and React Query (web: App.tsx). */
import { onlineManager } from '@tanstack/react-query';
import { queryClient } from '@/lib/queryClient';
import { useAuthStore } from '@/stores/useAuthStore';
import { useNetworkStore } from './network';
import {
  onConditionsChanged,
  setOfflineUser,
  syncDownloadedPlaylists,
} from './useOfflineStore';

const SYNC_DELAY_MS = 3000;

export function startOffline(): () => void {
  let offlineSince = 0;
  let syncTimer: ReturnType<typeof setTimeout> | null = null;
  const scheduleSync = (before?: () => void) => {
    if (syncTimer) clearTimeout(syncTimer);
    syncTimer = setTimeout(() => {
      before?.();
      void syncDownloadedPlaylists();
    }, SYNC_DELAY_MS);
  };

  setOfflineUser(useAuthStore.getState().user?.id ?? null);
  scheduleSync();
  const unsubAuth = useAuthStore.subscribe((s, prev) => {
    if (s.user?.id === prev.user?.id) return;
    setOfflineUser(s.user?.id ?? null);
    scheduleSync();
  });

  const unsubNetwork = useNetworkStore.subscribe((s, prev) => {
    if (s.isOffline === prev.isOffline) {
      if (s.isExpensive !== prev.isExpensive) onConditionsChanged();
      return;
    }
    onlineManager.setOnline(!s.isOffline);
    onConditionsChanged();
    if (s.isOffline) {
      offlineSince = Date.now();
      if (syncTimer) clearTimeout(syncTimer);
      // Re-run what failed or hangs, so it takes the downloaded branch.
      void queryClient.invalidateQueries({
        predicate: (q) => q.state.status === 'error' || q.state.fetchStatus === 'fetching',
      });
      return;
    }
    const since = offlineSince;
    scheduleSync(() => {
      // Only what was answered from the downloads, or failed.
      void queryClient.invalidateQueries({
        predicate: (q) => q.state.status === 'error' || (since > 0 && q.state.dataUpdatedAt >= since),
      });
    });
  });

  return () => {
    if (syncTimer) clearTimeout(syncTimer);
    unsubAuth();
    unsubNetwork();
  };
}
