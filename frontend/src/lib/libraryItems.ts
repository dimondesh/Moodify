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
