import { http } from "./platform";
import type { Album, Artist, LibraryPlaylist } from "../types";

export interface LibrarySummary {
  albums: Album[];
  playlists: LibraryPlaylist[];
  followedArtists: Artist[];
}

export async function fetchLibrarySummary(): Promise<LibrarySummary> {
  const response = await http().get("/library/summary");
  const data = response.data;
  return {
    albums: data.albums || [],
    playlists: data.playlists || [],
    followedArtists: data.followedArtists || [],
  };
}

export async function fetchFollowedArtists(): Promise<Artist[]> {
  const res = await http().get("/library/artists");
  return res.data.artists;
}

export async function toggleAlbumInLibrary(albumId: string): Promise<void> {
  await http().post("/library/albums/toggle", { albumId });
}

export async function togglePlaylistInLibrary(
  playlistId: string,
): Promise<void> {
  await http().post("/library/playlists/toggle", { playlistId });
}

export async function toggleArtistFollow(artistId: string): Promise<void> {
  await http().post("/library/artists/toggle", { artistId });
}
