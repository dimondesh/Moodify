import { configureApi } from '@moodify/shared/api/platform';
import { createHttpClient } from '@moodify/shared/http';
import { reportNetworkFailure } from '@/offline/network';
import { offlineDataSource } from '@/offline/source';
import { useAuthStore } from '@/stores/useAuthStore';
import { API_URL } from './config';
import i18n from './i18n';

export const http = createHttpClient({
  baseURL: API_URL,
  getToken: () => useAuthStore.getState().accessToken,
  onNetworkFailure: reportNetworkFailure,
});

configureApi({
  http,
  offline: offlineDataSource,
  getCurrentUserId: () => useAuthStore.getState().user?.id,
  translate: (key) => i18n.t(key),
});
