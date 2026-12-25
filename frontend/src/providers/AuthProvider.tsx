import React, { useEffect, useState, useRef } from "react";
import type { ReactNode } from "react";
import { useAuthStore } from "../stores/useAuthStore";
import { useChatStore } from "../stores/useChatStore";
import { useOfflineStore } from "../stores/useOfflineStore";
import { useTranslation } from "react-i18next";
import MoodifyLoader from "../components/ui/MoodifyLoader";

interface AuthProviderProps {
  children: ReactNode;
}

const AuthProvider: React.FC<AuthProviderProps> = ({ children }) => {
  const [authReady, setAuthReady] = useState(false);
  const { i18n, t } = useTranslation();

  const user = useAuthStore((state) => state.user);
  const isLoading = useAuthStore((state) => state.isLoading);
  const accessToken = useAuthStore((state) => state.accessToken);
  const bootstrapAuth = useAuthStore((state) => state.bootstrapAuth);

  const initSocket = useChatStore((state) => state.initSocket);
  const disconnectSocket = useChatStore((state) => state.disconnectSocket);
  const isConnected = useChatStore((state) => state.isConnected);
  const isOffline = useOfflineStore((state) => state.isOffline);
  const chatError = useChatStore((state) => state.error);

  const socketInitializedRef = useRef(false);

  useEffect(() => {
    if (user?.language && user.language !== i18n.language) {
      i18n.changeLanguage(user.language);
    }
  }, [user?.language, i18n]);

  useEffect(() => {
    const finish = () => setAuthReady(true);
    let fallbackTimer: ReturnType<typeof setTimeout> | null = null;
    const run = () => {
      // With a persisted user, don't block the UI on /auth/me: offline (or
      // Wi-Fi without internet) the request fails or hangs and the downloaded
      // library would never render. Refresh happens in the background.
      const hasPersistedUser = Boolean(useAuthStore.getState().user);
      if (hasPersistedUser) {
        fallbackTimer = setTimeout(finish, navigator.onLine ? 4000 : 0);
      }
      void useAuthStore
        .getState()
        .bootstrapAuth()
        .finally(() => {
          if (fallbackTimer) clearTimeout(fallbackTimer);
          finish();
        });
    };
    const unsub = useAuthStore.persist.onFinishHydration(run);
    if (useAuthStore.persist.hasHydrated()) {
      run();
    }
    return () => {
      unsub();
      if (fallbackTimer) clearTimeout(fallbackTimer);
    };
  }, [bootstrapAuth]);

  useEffect(() => {
    if (!authReady) return;

    if (user && user.id && !socketInitializedRef.current && !isConnected) {
      // Started offline: runs again once the connection is back.
      if (isOffline) return;
      // At once: until then this device doesn't know that another one plays.
      socketInitializedRef.current = true;
      void initSocket(user.id);
    } else if (user === null && socketInitializedRef.current) {
      disconnectSocket();
      socketInitializedRef.current = false;
    }
  }, [user, initSocket, disconnectSocket, isConnected, isOffline, authReady]);

  useEffect(() => {
    if (chatError) {
      if (
        chatError.includes("io client disconnect") ||
        chatError.includes("transport close")
      ) {
        console.info(
          "AuthProvider: Socket intentionally disconnected or closed",
        );
      } else {
        console.error("AuthProvider Chat Socket Error:", chatError);
      }
    }
  }, [chatError]);

  if (!authReady || (isLoading && accessToken && !user)) {
    return <MoodifyLoader fullScreen text={t("auth.loggingIn")} size="lg" />;
  }

  return <>{children}</>;
};

export default AuthProvider;
