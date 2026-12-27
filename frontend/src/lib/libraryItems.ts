import type { TFunction } from "i18next";
import { CDN_LIKED_PLAYLIST_IMAGES } from "@/lib/cdn";
import * as shared from "@moodify/shared/lib/libraryItems";
import type { Album, LibraryItem, Playlist } from "@moodify/shared/types";

export {
  filterLibraryItems,
  type EntityTypeFilter,
  type FilterLibraryItemsInput,
} from "@moodify/shared/lib/libraryItems";

export type BuildLibraryItemsInput = Omit<
  shared.BuildLibraryItemsInput,
  "t" | "likedImages"
> & { t: TFunction };

export function buildLibraryItems({
  t,
  ...input
}: BuildLibraryItemsInput): LibraryItem[] {
  return shared.buildLibraryItems({
    ...input,
    t: (key, options) => String(t(key, { ...options })),
    likedImages: CDN_LIKED_PLAYLIST_IMAGES,
  });
}

export function transformDownloadedItems(
  items: (Album | Playlist)[],
  t: TFunction,
  lang: string,
): LibraryItem[] {
  return shared.transformDownloadedItems(
    items,
    (key, options) => String(t(key, { ...options })),
    lang,
  );
}

export type LibraryViewMode = "compact" | "list" | "gridCompact" | "grid";
export type LibrarySort = "recent" | "alphabetical" | "creator";

export const isGridView = (mode: LibraryViewMode) =>
  mode === "grid" || mode === "gridCompact";

/** The items arrive newest first, so "recent" keeps their order. */
export function sortLibraryItems(
  items: LibraryItem[],
  sort: LibrarySort,
  getCreator: (item: LibraryItem) => string,
): LibraryItem[] {
  if (sort === "recent") return items;
  const byTitle = (a: LibraryItem, b: LibraryItem) =>
    a.title.localeCompare(b.title);
  if (sort === "alphabetical") return [...items].sort(byTitle);
  return items
    .map((item) => ({ item, creator: getCreator(item) }))
    .sort(
      (a, b) =>
        a.creator.localeCompare(b.creator) || byTitle(a.item, b.item),
    )
    .map(({ item }) => item);
}
