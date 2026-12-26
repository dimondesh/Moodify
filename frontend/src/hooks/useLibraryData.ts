import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { useMyPlaylists, useArtists } from "@/hooks/queries";
import {
  buildLibraryItems,
  filterLibraryItems,
  transformDownloadedItems,
} from "@/lib/libraryItems";
import { useLibraryStore } from "@/stores/useLibraryStore";
import { useOfflineStore } from "@/stores/useOfflineStore";
import { useUIStore } from "@/stores/useUIStore";
import type { LibraryItem } from "@moodify/shared/types";
import type { EntityTypeFilter } from "@/lib/libraryItems";

/** Filter the user had before offline auto-switched to "downloaded" (survives reloads). */
const AUTO_FILTER_KEY = "moodify-library-filter-before-offline";

const readAutoSwitchedFrom = (): EntityTypeFilter | null | undefined => {
  try {
    const raw = localStorage.getItem(AUTO_FILTER_KEY);
    if (raw === null) return undefined;
    return JSON.parse(raw) as EntityTypeFilter | null;
  } catch {
    return undefined;
  }
};

const writeAutoSwitchedFrom = (filter: EntityTypeFilter | null) => {
  try {
    localStorage.setItem(AUTO_FILTER_KEY, JSON.stringify(filter));
  } catch {
    // ignore
  }
};

const clearAutoSwitchedFrom = () => {
  try {
    localStorage.removeItem(AUTO_FILTER_KEY);
  } catch {
    // ignore
  }
};

export function useLibraryData() {
  const { t, i18n } = useTranslation();
  const {
    albums,
    playlists,
    followedArtists,
    isLoading: isLoadingLibrary,
    error: libraryError,
  } = useLibraryStore();
  const {
    data: myPlaylists,
    isPending: isLoadingPlaylists,
    error: playlistsError,
  } = useMyPlaylists();
  const { data: artists = [] } = useArtists();
  const {
    entityTypeFilter,
    setEntityTypeFilter,
    librarySearchQuery,
  } = useUIStore();
  const { isDownloaded, fetchAllDownloaded } = useOfflineStore(
    (s) => s.actions,
  );
  const isOffline = useOfflineStore((s) => s.isOffline);
  const hasDownloadedItems = useOfflineStore(
    (s) => s.downloadedItemIds.size > 0,
  );

  const [downloadedItems, setDownloadedItems] = useState<
    LibraryItem[] | null
  >(null);

  // Offline forces the "downloaded" filter; coming back online restores what
  // the user had before (unless they picked another filter meanwhile).
  useEffect(() => {
    const current = useUIStore.getState().entityTypeFilter;
    if (isOffline) {
      if (current !== "downloaded") {
        writeAutoSwitchedFrom(current);
        setEntityTypeFilter("downloaded");
      }
      return;
    }
    const previous = readAutoSwitchedFrom();
    if (previous === undefined) return;
    clearAutoSwitchedFrom();
    if (current === "downloaded") {
      setEntityTypeFilter(previous);
    }
  }, [isOffline, setEntityTypeFilter]);

  useEffect(() => {
    if (entityTypeFilter === "downloaded") {
      const loadDownloaded = async () => {
        const items = await fetchAllDownloaded();
        setDownloadedItems(transformDownloadedItems(items, t, i18n.language));
      };
      void loadDownloaded();
    }
  }, [entityTypeFilter, fetchAllDownloaded, t, i18n.language]);

  const resolvedMyPlaylists = myPlaylists ?? [];

  const libraryItems = useMemo(
    () =>
      buildLibraryItems({
        albums,
        myPlaylists: resolvedMyPlaylists,
        playlists,
        followedArtists,
        t,
        lang: i18n.language,
      }),
    [albums, resolvedMyPlaylists, playlists, followedArtists, t, i18n.language],
  );

  const unknownArtistLabel = t("common.unknownArtist");

  const filteredLibraryItems = useMemo(
    () =>
      filterLibraryItems({
        libraryItems,
        downloadedItems: downloadedItems ?? [],
        entityTypeFilter,
        librarySearchQuery,
        artists,
        unknownArtistLabel,
      }),
    [
      libraryItems,
      downloadedItems,
      entityTypeFilter,
      librarySearchQuery,
      artists,
      unknownArtistLabel,
    ],
  );

  // Read from this device: how many there are is unknown until they arrive.
  const isLoadingDownloaded =
    entityTypeFilter === "downloaded" && downloadedItems === null;

  const isInitialLoad =
    (isLoadingLibrary && albums.length === 0 && playlists.length === 0) ||
    (isLoadingPlaylists && myPlaylists === undefined);
  const isLoading = isInitialLoad && !isOffline;
  const errorMessage =
    (libraryError as string | null) || (playlistsError?.message ?? null);

  return {
    libraryItems,
    filteredLibraryItems,
    isLoadingDownloaded,
    myPlaylists: resolvedMyPlaylists,
    artists,
    isDownloaded,
    isLoading,
    errorMessage,
    hasDownloadedItems,
    isOffline,
  };
}
