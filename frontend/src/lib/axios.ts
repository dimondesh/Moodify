import { createHttpClient } from "@moodify/shared/http";
import { useAuthStore } from "../stores/useAuthStore";
import { notifyNetworkFailure, notifyNetworkSuccess } from "./connectivity";

const axiosInstance = createHttpClient({
  baseURL: import.meta.env.VITE_API_URL,
  getToken: () => useAuthStore.getState().accessToken,
  onNetworkSuccess: notifyNetworkSuccess,
  onNetworkFailure: notifyNetworkFailure,
});

export { axiosInstance };
