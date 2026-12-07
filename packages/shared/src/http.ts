import axios, { type AxiosInstance } from "axios";

/** GETs only: uploads/long POSTs keep no timeout. A hung GET (no internet behind
 * Wi-Fi) must fail so the app can switch to offline mode instead of spinning. */
export const GET_TIMEOUT_MS = 20_000;

export interface HttpClientOptions {
  baseURL: string | undefined;
  /** Read on every request, so a token change applies without recreating the client. */
  getToken: () => string | null | undefined;
  /** Any HTTP response arrived (even 4xx/5xx): the network is up. */
  onNetworkSuccess?: () => void;
  /** The request left but no response came back (not a cancel). */
  onNetworkFailure?: () => void;
}

export function createHttpClient(options: HttpClientOptions): AxiosInstance {
  const instance = axios.create({ baseURL: options.baseURL });

  instance.interceptors.request.use(
    (config) => {
      const token = options.getToken();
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

  instance.interceptors.response.use(
    (response) => {
      options.onNetworkSuccess?.();
      return response;
    },
    (error) => {
      if (error?.response) {
        options.onNetworkSuccess?.();
      } else if (!axios.isCancel(error) && error?.request) {
        options.onNetworkFailure?.();
      }
      return Promise.reject(error);
    },
  );

  return instance;
}
