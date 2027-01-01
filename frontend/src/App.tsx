import { Route, Routes, useLocation, useNavigate } from "react-router-dom";
import { Toaster } from "react-hot-toast";
import { onlineManager } from "@tanstack/react-query";
import { queryClient } from "./lib/queryClient";
import { useEffect, useRef, useCallback } from "react";
import { useAuthStore } from "./stores/useAuthStore";
import { useOfflineStore } from "./stores/useOfflineStore";
import { useLibraryStore } from "./stores/useLibraryStore";
import { Helmet } from "react-helmet-async";
import { useUIStore } from "./stores/useUIStore";
import { isIosDevice } from "./lib/platform";
import ErrorBoundary from "./components/ErrorBoundary";
import { SITE_NAME, SITE_SLOGAN, SITE_URL } from "./lib/site-meta";
import { prefetchHomeData } from "./lib/prefetchHome";
import { isHomeFeedGenerating } from "./lib/homeFeedGeneration";
import { isDesktopLibraryContext } from "./lib/libraryPlatform";

import HomePage from "./pages/HomePage/HomePage";
import MainLayout from "./layout/MainLayout";
import AuthPage from "./pages/AuthPage/AuthPage";
import TrackRedirect from "./pages/TrackRedirect/TrackRedirect";
import RadioPage from "./pages/RadioPage/RadioPage";
import JamPage from "./pages/JamPage/JamPage";
import JoinPlaylistPage from "./pages/JoinPlaylistPage/JoinPlaylistPage";
import AlbumPage from "./pages/AlbumPage/AlbumPage";
import NotFoundPage from "./pages/NotFoundPage/NotFoundPage";
import AllSongsPage from "./pages/AllSongs/AllSongsPage";
import PlaylistDetailsPage from "./pages/PlaylistDetailsPage/PlaylistDetailsPage";
import ArtistPage from "./pages/ArtistPage/ArtistPage";
import ProfilePage from "./pages/ProfilePage/ProfilePage";
import DisplayListPage from "./pages/DisplayListPage/DisplayListPage";
import PlaylistBrowsePage from "./pages/PlaylistBrowsePage/PlaylistBrowsePage";
import TopTracksPage from "./pages/TopTracksPage/TopTracksPage";
import OfflinePage from "./pages/OfflinePage/OfflinePage";
import LibraryRoute from "./pages/LibraryPage/LibraryRoute";
import SettingsPage from "./pages/SettingsPage/SettingsPage";
import ChangePasswordPage from "./pages/ChangePasswordPage/ChangePasswordPage";
import AlbumRequestsPage from "./pages/AlbumRequestsPage/AlbumRequestsPage";
import SearchPage from "./pages/SearchPage/SearchPage";
import HubDetailsPage from "./pages/HubDetailsPage/HubDetailsPage";
import ChatPage from "./pages/ChatPage/ChatPage";
import DiscordCallbackPage from "./pages/DiscordCallbackPage/DiscordCallbackPage";
import OnboardingPage from "./pages/OnboardingPage/OnboardingPage";
import OnboardingRedirect from "./components/OnboardingRedirect";

function App() {
  const user = useAuthStore((state) => state.user);
  const userId = user?.id;
  const requiresOnboarding = user?.requiresOnboarding ?? false;
  const isOffline = useOfflineStore((state) => state.isOffline);
  const location = useLocation();
  const navigate = useNavigate();
  const reconnectTimeoutRef = useRef<NodeJS.Timeout | null>(null);
  /** When the app last went offline (scopes refetch on reconnect). */
  const offlineSinceRef = useRef<number>(
    useOfflineStore.getState().isOffline ? Date.now() : 0,
  );
  /** Bootstrap/home data is auth-specific; refetch when guest ↔ logged-in (or user id) changes. */
  const lastBootstrapAuthKeyRef = useRef<string | null>(null);

  const { setIsIosDevice } = useUIStore();
  const canonicalUrl =
    location.pathname === "/"
      ? SITE_URL
      : `${SITE_URL.replace(/\/$/, "")}${location.pathname}`;

  useEffect(() => {
    setIsIosDevice(isIosDevice());
  }, [setIsIosDevice]);

  useEffect(() => {
    if (isOffline) return;
    if (requiresOnboarding) return;
    if (isHomeFeedGenerating()) return;

    const authKey = userId ?? "__guest__";
    if (lastBootstrapAuthKeyRef.current === authKey) return;

    lastBootstrapAuthKeyRef.current = authKey;
    console.log("App.tsx: Fetching initial data for session", authKey);

    const timeoutId = setTimeout(() => {
      void prefetchHomeData(authKey);
    }, 100);

    return () => clearTimeout(timeoutId);
  }, [userId, requiresOnboarding, isOffline]);

  const fetchDataForUser = useCallback(() => {
    if (useOfflineStore.getState().isOffline) return;
    if (useAuthStore.getState().user?.requiresOnboarding) return;
    if (isHomeFeedGenerating()) return;

    console.log("fetchDataForUser: Fetching initial data");
    const authKey = useAuthStore.getState().user?.id ?? "__guest__";
    void prefetchHomeData(authKey);

    const { syncLibrary } = useOfflineStore.getState().actions;
    console.log("User is online, syncing library.");
    syncLibrary();
  }, []);

  // Инициализация offline store. Онлайн/офлайн решает стор (navigator.onLine +
  // probe), здесь только реагируем на переход offline → online.
  useEffect(() => {
    void useOfflineStore.getState().actions.init();
    onlineManager.setOnline(!useOfflineStore.getState().isOffline);

    const unsubscribe = useOfflineStore.subscribe((state, prev) => {
      if (state.isOffline === prev.isOffline) return;
      // Keep React Query's notion of "online" in sync with our probe-based one.
      onlineManager.setOnline(!state.isOffline);

      if (state.isOffline) {
        offlineSinceRef.current = Date.now();
        // Only queries that failed or were mid-flight against the server:
        // re-run them now so they take their IndexedDB branch. Everything
        // else keeps its data (no request storm on a flaky network).
        void queryClient.invalidateQueries({
          predicate: (q) =>
            q.state.status === "error" || q.state.fetchStatus === "fetching",
        });
        void useLibraryStore.getState().fetchLibrary({ silent: true });
      }

      if (reconnectTimeoutRef.current) {
        clearTimeout(reconnectTimeoutRef.current);
        reconnectTimeoutRef.current = null;
      }

      if (!state.isOffline && useAuthStore.getState().user) {
        console.log("App is back online. Scheduling data sync in 3 seconds...");
        const offlineSince = offlineSinceRef.current;
        reconnectTimeoutRef.current = setTimeout(() => {
          // Refetch only what was answered from IndexedDB (or failed) while
          // offline; data fetched from the server before stays as is.
          void queryClient.invalidateQueries({
            predicate: (q) =>
              q.state.status === "error" ||
              (offlineSince > 0 && q.state.dataUpdatedAt >= offlineSince),
          });
          fetchDataForUser();
        }, 3000);
      }
    });

    return () => {
      unsubscribe();
      if (reconnectTimeoutRef.current) {
        clearTimeout(reconnectTimeoutRef.current);
      }
    };
  }, [fetchDataForUser]);

  // Редирект на offline страницу
  useEffect(() => {
    const exactSafePaths = ["/library", "/settings", "/settings/change-password", "/offline"];
    const prefixSafePaths = ["/albums/", "/playlists/"];

    const isExactSafe =
      exactSafePaths.includes(location.pathname) &&
      !(isDesktopLibraryContext() && location.pathname === "/library");
    const isPrefixSafe = prefixSafePaths.some((path) =>
      location.pathname.startsWith(path),
    );
    const isSafe = isExactSafe || isPrefixSafe;

    if (isOffline && !isSafe) {
      navigate("/offline", { replace: true });
    }
  }, [isOffline, location.pathname, navigate]);

  return (
    <>
      <Helmet defaultTitle="Moodify Music" titleTemplate="%s · Moodify Music">
        <meta name="description" content={SITE_SLOGAN} />
        <meta property="og:site_name" content={SITE_NAME} />
        <link rel="canonical" href={canonicalUrl} />
      </Helmet>
      <ErrorBoundary>
        <OnboardingRedirect />
        <Routes>
          <Route path="sitemap.xml" element={"sitemap.xml"} />
          <Route path="/login" element={<AuthPage mode="login" />} />
          <Route path="/register" element={<AuthPage mode="register" />} />{" "}
          <Route
            path="/settings/change-password"
            element={<ChangePasswordPage />}
          />
          <Route path="/discord/callback" element={<DiscordCallbackPage />} />
          <Route path="/onboarding" element={<OnboardingPage />} />
          <Route element={<MainLayout />}>
            <Route path="/" element={<HomePage />} />
            <Route path="/all-songs/:category?" element={<AllSongsPage />} />
            <Route path="/chat" element={<ChatPage />} />
            <Route path="/albums/:albumId" element={<AlbumPage />} />
            <Route path="*" element={<NotFoundPage />} />
            <Route path="/search" element={<SearchPage />} />
            <Route path="/hubs/:hubId" element={<HubDetailsPage />} />
            <Route path="/library" element={<LibraryRoute />} />
            <Route
              path="/playlists/browse/:category"
              element={<PlaylistBrowsePage />}
            />
            <Route
              path="/playlists/:playlistId"
              element={<PlaylistDetailsPage />}
            />
            <Route path="/settings" element={<SettingsPage />} />
            <Route path="/requests" element={<AlbumRequestsPage />} />
            <Route path="/artists/:id" element={<ArtistPage />} />
            <Route path="/users/:userId" element={<ProfilePage />} />
            <Route path="/list" element={<DisplayListPage />} />
            <Route path="/offline" element={<OfflinePage />} />
            <Route path="/track/:id" element={<TrackRedirect />} />
            <Route path="/radio/:kind/:id" element={<RadioPage />} />
            <Route path="/jam/:code" element={<JamPage />} />
            <Route
              path="/playlists/join/:code"
              element={<JoinPlaylistPage />}
            />
            <Route
              path="/users/:userId/top-tracks"
              element={<TopTracksPage />}
            />
          </Route>
        </Routes>
      </ErrorBoundary>
      <Toaster
        toastOptions={{
          iconTheme: {
            primary: "#8b5cf6",
            secondary: "black",
          },
          blank: {
            style: {
              background: "#27272a",
              borderRadius: "20px",
              color: "#BAC4C8",
            },
          },
          success: {
            style: {
              background: "#27272a",
              borderRadius: "20px",
              color: "#BAC4C8",
            },
          },
          error: {
            style: {
              background: "#27272a",
              borderRadius: "20px",
              color: "#BAC4C8",
            },
          },
          loading: {
            style: {
              background: "#27272a",
              borderRadius: "20px",
              color: "#BAC4C8",
            },
          },
        }}
      />
    </>
  );
}

export default App;
