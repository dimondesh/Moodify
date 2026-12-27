//frontend/src/layout/LeftSidebar.tsx

/* eslint-disable @typescript-eslint/no-explicit-any */
import {
  Library,
  Plus,
  LibraryIcon,
  Maximize2,
  Minimize2,
  PanelLeftClose,
  PanelLeftOpen,
  type LucideIcon,
} from "lucide-react";
import { cn } from "../lib/utils";
import { Button } from "../components/ui/button";
import MoodifyLoader from "../components/ui/MoodifyLoader";
import PlaylistSkeleton from "../components/ui/skeletons/PlaylistSkeleton";
import { useMemo } from "react";
import { useAuthStore } from "../stores/useAuthStore";
import { useUIStore } from "../stores/useUIStore";
import { useTranslation } from "react-i18next";
import { useQuickCreatePlaylist } from "@/hooks/useQuickCreatePlaylist";
import { useLibraryData } from "@/hooks/useLibraryData";
import {
  getLibraryItemCreator,
  getLibraryItemDisplay,
} from "@/lib/libraryDisplay";
import { isGridView, sortLibraryItems } from "@/lib/libraryItems";
import EntityTypeFilter from "@/layout/EntityTypeFilter";
import { LibrarySearchBar } from "@/components/library/LibrarySearchBar";
import { LibraryItemRow } from "@/components/library/LibraryItemRow";
import { LibraryItemCard } from "@/components/library/LibraryItemCard";
import { LibraryItemCover } from "@/components/library/LibraryItemCover";
import { LibraryItemLine } from "@/components/library/LibraryItemLine";
import { LibraryViewMenu } from "@/components/library/LibraryViewMenu";

const ICON_BUTTON =
  "hover:bg-transparent! text-zinc-300 hover:text-white! size-6 shrink-0";

interface LeftSidebarProps {
  /** A column of covers, the column on the left, or instead of the page. */
  variant: "collapsed" | "sidebar" | "maximized";
  onToggleCollapsed?: () => void;
  onToggleMaximized: () => void;
}

const LeftSidebar = ({
  variant,
  onToggleCollapsed,
  onToggleMaximized,
}: LeftSidebarProps) => {
  const { t, i18n } = useTranslation();
  const user = useAuthStore((s) => s.user);
  const authLoading = useAuthStore((s) => s.isLoading);
  const quickCreatePlaylist = useQuickCreatePlaylist();
  const {
    entityTypeFilter,
    setEntityTypeFilter,
    librarySearchQuery,
    setLibrarySearchQuery,
    libraryViewMode,
    setLibraryViewMode,
    librarySort,
    setLibrarySort,
    isLibrarySearchOpen,
    setIsLibrarySearchOpen,
  } = useUIStore();

  const {
    filteredLibraryItems,
    myPlaylists,
    artists,
    isDownloaded,
    isLoading,
    errorMessage,
    hasDownloadedItems,
    isOffline,
    isLoadingDownloaded,
  } = useLibraryData();

  const isMaximized = variant === "maximized";
  const displayContext = { t, language: i18n.language, artists, myPlaylists };
  const showLoading = !user
    ? authLoading && !isOffline
    : isLoading;

  const unknownArtist = t("common.unknownArtist");
  const items = useMemo(
    () =>
      sortLibraryItems(filteredLibraryItems, librarySort, (item) =>
        getLibraryItemCreator(item, artists, unknownArtist),
      ),
    [filteredLibraryItems, librarySort, artists, unknownArtist],
  );

  const createButton = user && !isOffline && (
    <Button
      variant="ghost"
      size="icon"
      className={ICON_BUTTON}
      onClick={() => void quickCreatePlaylist()}
      title={t("sidebar.createPlaylist")}
      aria-label={t("sidebar.createPlaylist")}
    >
      <Plus className="size-4" />
    </Button>
  );

  if (variant === "collapsed") {
    return (
      <div className="flex h-full min-h-0 flex-col bg-[#0f0f0f]">
        <div className="flex shrink-0 flex-col items-center gap-3 border-b border-[#2a2a2a] py-4">
          <Button
            variant="ghost"
            size="icon"
            className={cn(ICON_BUTTON, "group/library")}
            onClick={onToggleCollapsed}
            title={t("sidebar.openLibrary")}
            aria-label={t("sidebar.openLibrary")}
          >
            <ToggleIcon Icon={PanelLeftOpen} />
          </Button>
          {createButton}
        </div>
        {user && (
          <div className="hide-scrollbar flex min-h-0 flex-1 flex-col items-center overflow-y-auto py-2">
            {showLoading || isLoadingDownloaded
              ? Array.from({ length: 12 }).map((_, index) => (
                  <div key={index} className="shrink-0 p-1">
                    <div className="size-12 animate-pulse rounded-md bg-zinc-800" />
                  </div>
                ))
              : items.map((item) => (
                  <LibraryItemCover
                    key={`${item.type}-${item._id}`}
                    item={item}
                    display={getLibraryItemDisplay(item, displayContext)}
                    className="w-14 shrink-0"
                    tooltipSide="right"
                  />
                ))}
          </div>
        )}
      </div>
    );
  }

  const filter = (
    <EntityTypeFilter
      currentFilter={entityTypeFilter}
      onFilterChange={(filter) => setEntityTypeFilter(filter as any)}
      hasDownloaded={hasDownloadedItems}
      className={isMaximized ? "min-w-0 flex-1" : "w-full"}
    />
  );
  const toolbar = (
    <div
      className={cn(
        "flex items-center gap-2",
        isMaximized && "-mt-1 w-96 shrink-0",
      )}
    >
      <LibrarySearchBar
        variant="sidebar"
        isOpen={isLibrarySearchOpen}
        onOpenChange={setIsLibrarySearchOpen}
        query={librarySearchQuery}
        onQueryChange={setLibrarySearchQuery}
        alwaysOpen={isMaximized}
      />
      <LibraryViewMenu
        sort={librarySort}
        onSortChange={setLibrarySort}
        view={libraryViewMode}
        onViewChange={setLibraryViewMode}
      />
    </div>
  );

  const renderItems = () => {
    switch (libraryViewMode) {
      case "compact":
      case "list": {
        const Item =
          libraryViewMode === "compact" ? LibraryItemLine : LibraryItemRow;
        return (
          <div
            className={cn(
              isMaximized &&
                "grid grid-cols-[repeat(auto-fill,minmax(280px,1fr))] gap-x-2",
            )}
          >
            {items.map((item) => (
              <Item
                key={`${item.type}-${item._id}`}
                item={item}
                display={getLibraryItemDisplay(item, displayContext)}
                isDownloaded={isDownloaded(item._id)}
                variant="sidebar"
                showPlayButton
              />
            ))}
          </div>
        );
      }
      case "gridCompact":
        return (
          <div
            className={cn(
              "grid",
              isMaximized
                ? "grid-cols-[repeat(auto-fill,minmax(96px,1fr))]"
                : "grid-cols-[repeat(auto-fill,minmax(68px,1fr))]",
            )}
          >
            {items.map((item) => (
              <LibraryItemCover
                key={`${item.type}-${item._id}`}
                item={item}
                display={getLibraryItemDisplay(item, displayContext)}
                className="w-full"
              />
            ))}
          </div>
        );
      case "grid":
        return (
          <div className={gridClass}>
            {items.map((item) => (
              <LibraryItemCard
                key={`${item.type}-${item._id}`}
                item={item}
                display={getLibraryItemDisplay(item, displayContext)}
                isDownloaded={isDownloaded(item._id)}
                variant="sidebar"
                showPlayButton
                largePlayButton={isMaximized}
              />
            ))}
          </div>
        );
    }
  };
  const gridClass = cn(
    "grid",
    isMaximized
      ? "grid-cols-[repeat(auto-fill,minmax(160px,1fr))]"
      : "grid-cols-[repeat(auto-fill,minmax(min(124px,50%),1fr))]",
  );

  return (
    <div className="h-full min-h-0 flex flex-col bg-[#0f0f0f]">
      {user && (
        <div className="group/library flex h-[57px] shrink-0 items-center gap-2 border-b border-[#2a2a2a] px-4">
          {isMaximized ? (
            <Library className="mr-1 size-4 shrink-0 text-zinc-300" />
          ) : (
            <Button
              variant="ghost"
              size="icon"
              className={cn(ICON_BUTTON, "-ml-1")}
              onClick={onToggleCollapsed}
              title={t("sidebar.collapseLibrary")}
              aria-label={t("sidebar.collapseLibrary")}
            >
              <ToggleIcon Icon={PanelLeftClose} />
            </Button>
          )}
          <span className="min-w-0 flex-1 truncate text-sm font-semibold text-zinc-300">
            {t("sidebar.library")}
          </span>
          {createButton}
          <Button
            variant="ghost"
            size="icon"
            className={ICON_BUTTON}
            onClick={onToggleMaximized}
            title={t(
              isMaximized ? "sidebar.restoreLibrary" : "sidebar.maximizeLibrary",
            )}
            aria-label={t(
              isMaximized ? "sidebar.restoreLibrary" : "sidebar.maximizeLibrary",
            )}
          >
            {isMaximized ? (
              <Minimize2 className="size-4" />
            ) : (
              <Maximize2 className="size-4" />
            )}
          </Button>
        </div>
      )}
      <div
        className={cn(
          "flex-1 min-h-0 flex flex-col",
          isMaximized ? "px-4" : "px-1",
          user && "mt-4",
        )}
      >
        {user &&
          (isMaximized ? (
            <div className="mb-3 flex shrink-0 items-start gap-4">
              {filter}
              {toolbar}
            </div>
          ) : (
            <>
              <div className="mb-3 shrink-0">{filter}</div>
              <div className="mb-3 shrink-0">{toolbar}</div>
            </>
          ))}

        {isLoadingDownloaded || (showLoading && entityTypeFilter === "downloaded") ? (
          <MoodifyLoader className="py-16" />
        ) : showLoading ? (
          isGridView(libraryViewMode) ? (
            <GridSkeleton className={gridClass} />
          ) : (
            <PlaylistSkeleton />
          )
        ) : !user ? (
          <LoginPrompt />
        ) : errorMessage && !isOffline ? (
          <p className="text-red-500 px-2 text-sm text-center">{t("errors.somethingWentWrong")}</p>
        ) : items.length === 0 ? (
          <p className="text-zinc-400 px-2">
            {librarySearchQuery.trim()
              ? t("sidebar.noSearchResults")
              : t("sidebar.emptyLibrary")}
          </p>
        ) : (
          <div className="flex-1 min-h-0 overflow-y-auto hide-scrollbar pb-7">
            {renderItems()}
          </div>
        )}
      </div>
    </div>
  );
};

export default LeftSidebar;

const LoginPrompt = () => {
  const { t } = useTranslation();
  return (
    <div className="h-full flex flex-col items-center justify-center p-4 text-center space-y-4">
      <div className="relative">
        <div className="relative bg-zinc-900 rounded-full p-4">
          <LibraryIcon className="size-8 text-primary" />
        </div>
      </div>

      <div className="space-y-2 max-w-[250px]">
        <h3 className="text-lg font-semibold text-white">
          {t("sidebar.loginPromptTitle")}
        </h3>
        <p className="text-sm text-zinc-400">
          {t("sidebar.loginPromptDescription")}
        </p>
      </div>
    </div>
  );
};

const GridSkeleton = ({ className }: { className: string }) => (
  <div className={cn(className, "overflow-hidden")}>
    {Array.from({ length: 18 }).map((_, index) => (
      <div key={index} className="flex flex-col gap-2 p-2">
        <div className="aspect-square w-full bg-zinc-800 rounded-md animate-pulse" />
        <div className="w-full flex flex-col space-y-1.5">
          <div className="h-3 w-3/4 bg-zinc-800 rounded-full animate-pulse" />
          <div className="h-2 w-1/2 bg-zinc-800/80 rounded-full animate-pulse" />
        </div>
      </div>
    ))}
  </div>
);

/** The library's icon; on hover the action slides in from the left over it. */
const ToggleIcon = ({ Icon }: { Icon: LucideIcon }) => (
  <span className="relative size-4 *:absolute *:inset-0 *:size-4 *:transition-[opacity,translate] *:duration-200 *:ease-out motion-reduce:*:transition-none">
    <Library className="group-hover/library:opacity-0 group-has-focus-visible/library:opacity-0" />
    <Icon className="-translate-x-2 opacity-0 group-hover/library:translate-x-0 group-hover/library:opacity-100 group-has-focus-visible/library:translate-x-0 group-has-focus-visible/library:opacity-100" />
  </span>
);
