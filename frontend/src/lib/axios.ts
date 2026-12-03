import axios from "axios";
import { useAuthStore } from "../stores/useAuthStore";
import { notifyNetworkFailure, notifyNetworkSuccess } from "./connectivity";

/** GETs only: uploads/long POSTs keep no timeout. A hung GET (no internet behind
 * Wi-Fi) must fail so the app can switch to offline mode instead of spinning. */
const GET_TIMEOUT_MS = 20_000;

const axiosInstance = axios.create({
  baseURL: import.meta.env.VITE_API_URL,
});

axiosInstance.interceptors.request.use(
  (config) => {
    const token = useAuthStore.getState().accessToken;
    if (token) {
      config.headers.Authorization = `Bearer ${token}`;
    }
    if ((config.method ?? "get").toLowerCase() === "get" && !config.timeout) {
      config.timeout = GET_TIMEOUT_MS;
    }
    return config;
  },
  (error) => Promise.reject(error),
);

axiosInstance.interceptors.response.use(
  (response) => {
    notifyNetworkSuccess();
    return response;
  },
  (error) => {
    if (error?.response) {
      notifyNetworkSuccess();
    } else if (!axios.isCancel(error) && error?.request) {
      notifyNetworkFailure();
    }
    return Promise.reject(error);
  },
);

export { axiosInstance };
