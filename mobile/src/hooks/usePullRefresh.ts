import { useState } from 'react';

/**
 * RefreshControl props that spin only for the user's own pull. Tied to
 * `isRefetching`, iOS leaves the spinner of a background refetch over the list.
 */
export function usePullRefresh(refetch: () => unknown) {
  const [refreshing, setRefreshing] = useState(false);
  const onRefresh = () => {
    setRefreshing(true);
    void Promise.resolve(refetch()).finally(() => setRefreshing(false));
  };
  return { refreshing, onRefresh };
}
