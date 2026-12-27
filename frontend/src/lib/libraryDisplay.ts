import type { TFunction } from "i18next";
import { countKey } from "@moodify/shared/lib/listens";
import {
  CDN_DEFAULT_ALBUM_COVER,
  CDN_DEFAULT_ARTIST_IMAGE,
  CDN_LIKED_PLAYLIST_COVER,
} from "@/lib/cdn";
import { getArtistNames, normalizeAlbumKind } from "@/lib/utils";
import { playlistOwnerLabel } from "@/lib/site-meta";
import type {
  AlbumItem,
  Artist,
  FollowedArtistItem,
  LibraryItem,
  Playlist,
  PlaylistItem,
} from "@moodify/shared/types";

export interface LibraryItemDisplay {
  linkPath: string;
  subtitle: string;
  coverDefault: string;
  imageClass: string;
}

export interface LibraryItemDisplayContext {
  t: TFunction;
  language: string;
  artists: Artist[];
  myPlaylists: Playlist[];
}

export function getLibraryItemDisplay(
  item: LibraryItem,
  { t, language, artists, myPlaylists }: LibraryItemDisplayContext,
): LibraryItemDisplay {
  const unknownArtist = t("common.unknownArtist");
  let linkPath = "#";
  let subtitle = "";
  let coverDefault = CDN_DEFAULT_ALBUM_COVER;
  let imageClass = "rounded-md";

  switch (item.type) {
    case "album": {
      const albumItem = item as AlbumItem;
      linkPath = `/albums/${albumItem._id}`;
      const artistNames = resolveArtistNames(albumItem.artist, artists, unknownArtist);
      subtitle = `${t(`sidebar.subtitle.${normalizeAlbumKind(albumItem.albumType)}`)} • ${artistNames}`;
      break;
    }
    case "playlist": {
      const playlistItem = item as PlaylistItem;
      linkPath = `/playlists/${playlistItem._id}`;
      if (playlistItem.playlistKind === "LIKED_SONGS") {
        const likedPl = myPlaylists.find((p) => p._id === playlistItem._id);
        const count = likedPl?.songs?.length ?? 0;
        subtitle = `${t("sidebar.subtitle.playlist")} • ${count} ${t(
          countKey("tracks", count, language),
        )}`;
        coverDefault = CDN_LIKED_PLAYLIST_COVER;
      } else {
        subtitle = `${t("sidebar.subtitle.playlist")} • ${playlistOwnerLabel(
          playlistItem.owner,
          unknownArtist,
        )}`;
      }
      break;
    }
    case "artist": {
      const artistItem = item as FollowedArtistItem;
      linkPath = `/artists/${artistItem._id}`;
      subtitle = t("sidebar.subtitle.artist");
      coverDefault = CDN_DEFAULT_ARTIST_IMAGE;
      imageClass = "rounded-full";
      break;
    }
  }

  return { linkPath, subtitle, coverDefault, imageClass };
}

/** Who made it: the artists of an album, the owner of a playlist, the artist. */
export function getLibraryItemCreator(
  item: LibraryItem,
  artists: Artist[],
  unknownArtist: string,
): string {
  switch (item.type) {
    case "album":
      return resolveArtistNames(item.artist, artists, unknownArtist);
    case "playlist":
      return playlistOwnerLabel(item.owner, unknownArtist);
    case "artist":
      return item.title;
  }
}

function resolveArtistNames(
  artistsInput: (string | Artist)[] | undefined,
  artists: Artist[],
  unknownArtistLabel: string,
): string {
  if (!artistsInput || artistsInput.length === 0) {
    return unknownArtistLabel;
  }

  const names = getArtistNames(artistsInput, artists);
  return names === "Unknown artist" ? unknownArtistLabel : names;
}
