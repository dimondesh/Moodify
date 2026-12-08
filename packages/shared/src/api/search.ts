import { http } from "./platform";
import type {
  Song,
  Album,
  Playlist,
  Artist,
  User,
  RecentSearchItem,
} from "../types";

export interface SearchResults {
  /** The single best match, present in `songs`, `albums` or `artists`. */
  top: { kind: "song" | "album" | "artist"; id: string } | null;
  songs: Song[];
  albums: Album[];
  playlists: Playlist[];
  artists: Artist[];
  users: User[];
}

export type DiscoverSearchCategory = "songs" | "albums" | "artists";

export type DiscoverTopResult =
  | ({ kind: "song" } & Song)
  | ({ kind: "album" } & Album)
  | ({ kind: "artist" } & Artist);

export type SearchPreviewResponse = {
  topResults: DiscoverTopResult[];
  counts: {
    songs: number;
    albums: number;
    artists: number;
  };
};

const CATEGORY_LIMIT = 10;

export async function fetchSearch(q: string): Promise<SearchResults> {
  const res = await http().get("/search", { params: { q } });
  return {
    top: res.data.top ?? null,
    songs: res.data.songs || [],
    albums: res.data.albums || [],
    playlists: res.data.playlists || [],
    artists: res.data.artists || [],
    users: res.data.users || [],
  };
}

export async function fetchRecentSearches(): Promise<RecentSearchItem[]> {
  const res = await http().get("/users/me/recent-searches");
  return res.data;
}

export async function addRecentSearch(
  itemId: string,
  itemType: string,
): Promise<void> {
  await http().post("/users/me/recent-searches", { itemId, itemType });
}

export async function removeRecentSearch(searchId: string): Promise<void> {
  await http().delete(`/users/me/recent-searches/${searchId}`);
}

export async function clearRecentSearches(): Promise<void> {
  await http().delete("/users/me/recent-searches/all");
}

export async function fetchDiscoverSearchPreview(
  query: string,
  limit?: number,
): Promise<SearchPreviewResponse> {
  const res = await http().get<SearchPreviewResponse>("/search", {
    params: { q: query, preview: 1, limit },
  });
  return res.data;
}

export async function fetchDiscoverSearchCategory(
  query: string,
  category: DiscoverSearchCategory,
): Promise<{ songs: Song[]; albums: Album[]; artists: Artist[] }> {
  const res = await http().get("/search", {
    params: { q: query, type: category, limit: CATEGORY_LIMIT },
  });
  return {
    songs: res.data.songs ?? [],
    albums: res.data.albums ?? [],
    artists: res.data.artists ?? [],
  };
}
