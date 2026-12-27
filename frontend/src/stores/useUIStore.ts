// src/stores/useUIStore.ts

import { create } from "zustand";
import { persist } from "zustand/middleware";
import type { ShareType } from "@moodify/shared/lib/share";
import type { ImageVariant, Playlist } from "@moodify/shared/types";

/** What is shared; the rest is for the header of the dialog. */
export interface ShareEntity {
  type: ShareType;
  id: string;
  title: string;
  subtitle: string;
  images?: ImageVariant[];
}

interface SongRemovalInfo {
  songId: string;
  playlistId: string;
}

type LibraryFilter = "all" | "downloaded";
import type { EntityTypeFilter } from "@/lib/libraryItems";
import type { LibrarySort, LibraryViewMode } from "@/lib/libraryItems";
type AlbumRequestsViewMode = "list" | "grid";
export type RightPanelView = "friends" | "queue" | "devices" | "albums";

interface UIStore {
  editingPlaylist: Playlist | null;
  /** Optional callback after playlist edit save (e.g. refresh details page). */
  playlistFormOnSuccess: (() => void) | null;
  shareEntity: ShareEntity | null;
  isEditProfileDialogOpen: boolean;
  playlistToDelete: Playlist | null;
  songToRemoveFromPlaylist: SongRemovalInfo | null;
  isUserSheetOpen: boolean;
  libraryFilter: LibraryFilter;
  entityTypeFilter: EntityTypeFilter | null;
  isIosDevice: boolean;
  /** What the column on the right shows, null when it is closed. */
  rightPanel: RightPanelView | null;
  /** The Jam's members and settings above the queue. */
  isJamExpanded: boolean;
  isFullScreenLyricsHidden: boolean;
  isChatConversationOpen: boolean;
  librarySearchQuery: string;
  libraryViewMode: LibraryViewMode;
  librarySort: LibrarySort;
  /** The library on the left is a narrow column of covers. */
  isLibraryCollapsed: boolean;
  /** The library covers the main content (desktop only). */
  isLibraryMaximized: boolean;
  /** Widths of the side columns in px, null until the user drags them. */
  leftSidebarWidth: number | null;
  rightPanelWidth: number | null;
  albumRequestsViewMode: AlbumRequestsViewMode;
  isLibrarySearchOpen: boolean;

  setIsIosDevice: (isIos: boolean) => void;
  setLibraryFilter: (filter: LibraryFilter) => void;
  setEntityTypeFilter: (filter: EntityTypeFilter | null) => void;
  setRightPanel: (view: RightPanelView | null) => void;
  setIsJamExpanded: (isExpanded: boolean) => void;
  toggleFullScreenLyrics: () => void;
  setChatConversationOpen: (isOpen: boolean) => void;
  setLibrarySearchQuery: (query: string) => void;
  setLibraryViewMode: (mode: LibraryViewMode) => void;
  setLibrarySort: (sort: LibrarySort) => void;
  setIsLibraryCollapsed: (isCollapsed: boolean) => void;
  setIsLibraryMaximized: (isMaximized: boolean) => void;
  setLeftSidebarWidth: (width: number) => void;
  setRightPanelWidth: (width: number) => void;
  setAlbumRequestsViewMode: (mode: AlbumRequestsViewMode) => void;
  setIsLibrarySearchOpen: (isOpen: boolean) => void;

  openEditPlaylistDialog: (playlist: Playlist, onSuccess?: () => void) => void;
  openShareDialog: (entity: ShareEntity) => void;
  openEditProfileDialog: () => void;
  openDeletePlaylistDialog: (playlist: Playlist) => void;
  openRemoveSongFromPlaylistDialog: (info: SongRemovalInfo) => void;
  setUserSheetOpen: (isOpen: boolean) => void;

  closeAllDialogs: () => void;
}

export const useUIStore = create<UIStore>()(
  persist(
    (set) => ({
      editingPlaylist: null,
      playlistFormOnSuccess: null,
      shareEntity: null,
      isEditProfileDialogOpen: false,
      playlistToDelete: null,
      songToRemoveFromPlaylist: null,
      isUserSheetOpen: false,
      libraryFilter: "all",
      entityTypeFilter: null,
      isIosDevice: false,
      rightPanel: "friends",
      isJamExpanded: false,
      isFullScreenLyricsHidden: false,
      isChatConversationOpen: false,
      librarySearchQuery: "",
      libraryViewMode: "grid",
      librarySort: "recent",
      isLibraryCollapsed: false,
      isLibraryMaximized: false,
      leftSidebarWidth: null,
      rightPanelWidth: null,
      albumRequestsViewMode: "grid",
      isLibrarySearchOpen: false,

      setIsIosDevice: (isIos: boolean) => set({ isIosDevice: isIos }),
      setLibraryFilter: (filter) => set({ libraryFilter: filter }),
      setEntityTypeFilter: (filter) => set({ entityTypeFilter: filter }),
      setRightPanel: (view) => set({ rightPanel: view }),
      setIsJamExpanded: (isExpanded) => set({ isJamExpanded: isExpanded }),
      toggleFullScreenLyrics: () =>
        set((s) => ({ isFullScreenLyricsHidden: !s.isFullScreenLyricsHidden })),
      setChatConversationOpen: (isOpen) =>
        set({ isChatConversationOpen: isOpen }),
      setLibrarySearchQuery: (query) => set({ librarySearchQuery: query }),
      setLibraryViewMode: (mode) => set({ libraryViewMode: mode }),
      setLibrarySort: (sort) => set({ librarySort: sort }),
      setIsLibraryCollapsed: (isCollapsed) =>
        set({ isLibraryCollapsed: isCollapsed }),
      setIsLibraryMaximized: (isMaximized) =>
        set({ isLibraryMaximized: isMaximized }),
      setLeftSidebarWidth: (width) => set({ leftSidebarWidth: width }),
      setRightPanelWidth: (width) => set({ rightPanelWidth: width }),
      setAlbumRequestsViewMode: (mode) => set({ albumRequestsViewMode: mode }),
      setIsLibrarySearchOpen: (isOpen) => set({ isLibrarySearchOpen: isOpen }),

      openEditPlaylistDialog: (playlist, onSuccess) =>
        set({
          editingPlaylist: playlist,
          playlistFormOnSuccess: onSuccess ?? null,
        }),
      openShareDialog: (entity) => set({ shareEntity: entity }),
      openEditProfileDialog: () => set({ isEditProfileDialogOpen: true }),
      openDeletePlaylistDialog: (playlist) =>
        set({ playlistToDelete: playlist }),
      openRemoveSongFromPlaylistDialog: (info) =>
        set({ songToRemoveFromPlaylist: info }),
      setUserSheetOpen: (isOpen) => set({ isUserSheetOpen: isOpen }),

      closeAllDialogs: () =>
        set({
          editingPlaylist: null,
          playlistFormOnSuccess: null,
          shareEntity: null,
          isEditProfileDialogOpen: false,
          playlistToDelete: null,
          songToRemoveFromPlaylist: null,
        }),
    }),
    {
      name: "ui-store",
      version: 1,
      // Version 0 only knew whether the friends were shown.
      migrate: (persisted, version) => {
        const { isFriendsActivityOpen, ...state } = persisted as Partial<UIStore> & {
          isFriendsActivityOpen?: boolean;
        };
        if (version === 0 && isFriendsActivityOpen === false) {
          state.rightPanel = null;
        }
        return state as UIStore;
      },
      partialize: (state) => ({
        rightPanel: state.rightPanel,
        libraryFilter: state.libraryFilter,
        entityTypeFilter: state.entityTypeFilter,
        isIosDevice: state.isIosDevice,
        isFullScreenLyricsHidden: state.isFullScreenLyricsHidden,
        libraryViewMode: state.libraryViewMode,
        librarySort: state.librarySort,
        isLibraryCollapsed: state.isLibraryCollapsed,
        leftSidebarWidth: state.leftSidebarWidth,
        rightPanelWidth: state.rightPanelWidth,
        albumRequestsViewMode: state.albumRequestsViewMode,
      }),
    },
  ),
);
