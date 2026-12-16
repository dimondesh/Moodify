import type { TFunction } from "i18next";
import type {
  Artist,
  DisplayItem,
  Hub,
  Playlist,
} from "@moodify/shared/types";
import * as shared from "@moodify/shared/lib/entityDisplay";
import i18n from "@/lib/i18n";

export {
  pickPlaylistLocalizedTitle,
  isPlaylistCoverOverlayItem,
  isValidDisplayItem,
} from "@moodify/shared/lib/entityDisplay";

const translator =
  (t: TFunction | undefined): shared.Translate =>
  (key, options) =>
    String(t ? t(key, { ...options }) : i18n.t(key, { ...options }));

/** Without `t` the liked-songs playlist keeps its stored title. */
export function getPlaylistDisplayTitle(
  playlist: Pick<Playlist, "title" | "type" | "localizedNames" | "sourceName">,
  lang: string,
  t?: TFunction,
): string {
  if (!t && playlist.type === "LIKED_SONGS") return playlist.title;
  return shared.getPlaylistDisplayTitle(playlist, lang, translator(t));
}

export function getHubDisplayName(
  hub: Pick<Hub, "name" | "localizedNames">,
  lang: string,
  t?: TFunction,
): string {
  return shared.getHubDisplayName(hub, lang, translator(t));
}

export function getPlaylistDisplayDescription(
  playlist: Pick<Playlist, "type" | "description">,
  t: TFunction,
): string {
  return shared.getPlaylistDisplayDescription(playlist, translator(t));
}

export function getDisplayTitle(
  item: DisplayItem,
  lang?: string,
  t?: TFunction,
): string {
  if (!t && item.itemType === "playlist" && item.type === "LIKED_SONGS") {
    return item.title || "Unknown Title";
  }
  return shared.getDisplayTitle(item, lang, translator(t));
}

export function getSubtitle(
  item: DisplayItem,
  t: TFunction,
  allArtists: Artist[],
): string {
  return shared.getSubtitle(item, translator(t), allArtists);
}
