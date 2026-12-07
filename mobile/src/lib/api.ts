import { configureApi } from '@moodify/shared/api/platform';
import { createHttpClient } from '@moodify/shared/http';
import { useAuthStore } from '@/stores/useAuthStore';
import { API_URL } from './config';
import i18n from './i18n';

export const http = createHttpClient({
  baseURL: API_URL,
  getToken: () => useAuthStore.getState().accessToken,
});

// No downloads yet (phase 5): the app is treated as always online.
configureApi({
  http,
  getCurrentUserId: () => useAuthStore.getState().user?.id,
  translate: (key) => i18n.t(key),
});
