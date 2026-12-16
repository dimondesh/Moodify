import { getApiPlatform, http, isOffline } from "./platform";
import type { Song, Album, Artist } from "../types";
import type { SmartShuffleRepeatMode } from "../lib/smartShuffleContext";
import type { PlayEvent } from "../lib/listenTracker";

export async function fetchArtists(): Promise<Artist[]> {
  const { offline, getCurrentUserId } = getApiPlatform();
  const userId = getCurrentUserId();

  if (offline?.isOffline()) {
    console.log("[Offline] Constructing artists list from downloaded content.");
    if (!userId) return [];
    const [albums, songs] = await Promise.all([
      offline.getAllAlbums(userId),
      offline.getAllSongs(userId),
    ]);
    const artistMap = new Map<string, Artist>();
    const processArtist = (artist: Artist) => {
      if (artist && artist._id && !artistMap.has(artist._id)) {
        artistMap.set(artist._id, artist);
      }
    };
    albums.forEach((album: Album) =>
      (album.artist as Artist[]).forEach(processArtist),
    );
    songs.forEach((song: Song) =>
      (song.artist as Artist[]).forEach(processArtist),
    );
    return Array.from(artistMap.values());
  }

  const response = await http().get("/artists");
  return response.data;
}

export async function fetchAlbumById(id: string): Promise<Album> {
  const { offline, getCurrentUserId, showError } = getApiPlatform();
  const userId = getCurrentUserId();

  if (offline?.isOffline()) {
    if (offline.isDownloaded(id) && userId) {
      console.log(`[Offline] Album from IndexedDB: ${id}`);
      const localAlbum = await offline.getAlbum(id, userId);
      if (!localAlbum) {
        throw new Error("Album not found in offline storage for this user.");
      }
      const offlineAlbum = {
        ...localAlbum,
        songs: (localAlbum as Album & { songsData?: Song[] }).songs?.length
          ? (localAlbum as Album).songs
          : (localAlbum as Album & { songsData?: Song[] }).songsData || [],
      } as Album;
      if (offlineAlbum.songs && offlineAlbum.title) {
        offlineAlbum.songs = offlineAlbum.songs.map((song: Song) => ({
          ...song,
          albumTitle: song.albumTitle || offlineAlbum.title,
        }));
      }
      return offlineAlbum;
    }
    const errorMsg = "This album is not downloaded and unavailable offline.";
    showError?.(errorMsg);
    throw new Error(errorMsg);
  }

  const response = await http().get(`/albums/${id}`);
  const albumData = response.data.album as Album;
  if (albumData?.songs) {
    albumData.songs = albumData.songs.map((song: Song) => ({
      ...song,
      albumTitle: albumData.title,
    }));
  }
  return albumData;
}

export interface ArtistWithAppearsOn {
  artist: Artist;
  appearsOn: Album[];
}

export async function fetchArtistById(id: string): Promise<ArtistWithAppearsOn> {
  const [artistRes, appearsOnRes] = await Promise.all([
    http().get(`/artists/${id}`),
    http().get(`/artists/${id}/appears-on`),
  ]);
  return {
    artist: artistRes.data,
    appearsOn: appearsOnRes.data,
  };
}

export interface ListenHistoryResult {
  songs: Song[];
  entities: unknown[];
}

export async function fetchListenHistory(): Promise<ListenHistoryResult> {
  if (isOffline()) {
    return { songs: [], entities: [] };
  }
  const response = await http().get("/songs/history");
  return {
    songs: response.data.songs || [],
    entities: response.data.entities || [],
  };
}

export interface SecondaryHomeResult {
  genreMixes: import("../types").Playlist[];
  moodMixes: import("../types").Playlist[];
  browseRandomAlbums: Album[];
}

export async function fetchSecondaryHome(): Promise<SecondaryHomeResult> {
  const response = await http().get("/home/secondary");
  return {
    genreMixes: response.data.genreMixes || [],
    moodMixes: response.data.moodMixes || [],
    browseRandomAlbums: response.data.randomAlbums || [],
  };
}

export async function fetchSecondaryHomeWithToast(): Promise<SecondaryHomeResult> {
  try {
    return await fetchSecondaryHome();
  } catch (err: unknown) {
    console.error("Failed to fetch secondary home playlists:", err);
    const { showError, translate } = getApiPlatform();
    showError?.(
      (err as { response?: { data?: { message?: string } } })?.response?.data
        ?.message || translate("errors.fetchMixesError"),
    );
    throw err;
  }
}

export interface FetchSongRadioOptions {
  excludeIds?: string[];
  repeatMode?: SmartShuffleRepeatMode;
}

export async function fetchSongById(songId: string): Promise<Song> {
  const response = await http().get(`/songs/${songId}`);
  return response.data;
}

/**
 * AutoMix analysis of a song (analyzer/mix.py, GET /songs/:id/mix). Times are
 * seconds on the song's .m4a timeline; `energy` and `bass` are per bar
 * (aligned with `downbeats`), 0..1 within the track.
 */
export interface SongMixAnalysis {
  songId: string;
  version: number;
  duration: number;
  /** Median over the track; may be half or double of `audioFeatures.bpm`. */
  bpm: number;
  beatsPerBar: number;
  tempoStable: boolean;
  barRegularity: number;
  /** Tempo of the first / last 16 bars: what a transition meets. */
  startBpm: number;
  startStable: boolean;
  endBpm: number;
  endStable: boolean;
  beats: number[];
  downbeats: number[];
  phraseBars: number;
  /** Phrase starts (every `phraseBars` bars, aligned to changes in the music). */
  phrases: number[];
  sections: { start: number; end: number; energy: number }[];
  /** Where the body starts (a phrase start; the first one when there's no intro). */
  introEnd: number;
  /** Where the final low-energy part starts (the last phrase when there's none). */
  outroStart: number;
  contentStart: number;
  contentEnd: number;
  energy: number[];
  bass: number[];
  camelot: string | null;
}

/** null while the song has no analysis yet (404). */
export async function fetchSongMix(songId: string): Promise<SongMixAnalysis | null> {
  try {
    const response = await http().get(`/songs/${songId}/mix`);
    return response.data;
  } catch (error) {
    if ((error as { response?: { status?: number } }).response?.status === 404) return null;
    throw error;
  }
}

/** Several songs' AutoMix analyses in one request (at most 20); songs with none are left out. */
export async function fetchSongMixes(songIds: string[]): Promise<SongMixAnalysis[]> {
  const response = await http().get(`/songs/mix`, { params: { ids: songIds.join(",") } });
  return response.data?.mixes ?? [];
}

export type InstrumentalStatus = "none" | "pending" | "ready" | "failed";

export interface InstrumentalResponse {
  status: InstrumentalStatus;
  instrumentalAudioUrl: string | null;
  error?: string | null;
}

export async function requestSongInstrumental(
  songId: string,
): Promise<InstrumentalResponse> {
  const response = await http().post(`/songs/${songId}/instrumental`);
  return response.data;
}

export async function fetchSongInstrumental(
  songId: string,
): Promise<InstrumentalResponse> {
  const response = await http().get(`/songs/${songId}/instrumental`);
  return response.data;
}

export interface FetchAutoplayTracksOptions extends FetchSongRadioOptions {
  limit?: number;
  /** AutoMix on: the song these play after; the server orders them for good transitions. */
  mixAfterId?: string;
}

export async function fetchSongRadio(
  songId: string,
  options?: FetchSongRadioOptions,
): Promise<Song[]> {
  const params = new URLSearchParams();
  if (options?.excludeIds?.length) {
    params.set("exclude", options.excludeIds.slice(0, 150).join(","));
  }
  if (options?.repeatMode && options.repeatMode !== "default") {
    params.set("repeatMode", options.repeatMode);
  }
  const query = params.toString();
  const url = query
    ? `/songs/${songId}/radio?${query}`
    : `/songs/${songId}/radio`;
  const response = await http().get(url);
  return response.data;
}

export async function fetchAutoplayTracks(
  songId: string,
  options?: FetchAutoplayTracksOptions,
): Promise<Song[]> {
  const params = new URLSearchParams();
  params.set("limit", String(options?.limit ?? 10));
  if (options?.mixAfterId) params.set("mixAfter", options.mixAfterId);
  if (options?.excludeIds?.length) {
    params.set("exclude", options.excludeIds.slice(0, 150).join(","));
  }
  if (options?.repeatMode && options.repeatMode !== "default") {
    params.set("repeatMode", options.repeatMode);
  }
  const query = params.toString();
  const url = `/songs/${songId}/radio?${query}`;
  try {
    const response = await http().get(url);
    return response.data;
  } catch (err: unknown) {
    const status = (err as { response?: { status?: number } })?.response
      ?.status;
    if (status === 404) return [];
    throw err;
  }
}

export async function fetchAlbumTitle(albumId: string): Promise<string | null> {
  const response = await http().get(`/albums/${albumId}`);
  return response.data.album?.title ?? null;
}

export async function fetchCategorySongs(
  endpoint: string,
): Promise<Song[]> {
  const response = await http().get(endpoint);
  const fetchedData = response.data.songs || response.data.albums;
  return Array.isArray(fetchedData) ? fetchedData : [];
}

export async function fetchEntitySongsForPlay(
  entityType: "artist" | "album" | "playlist",
  entityId: string,
): Promise<Song[]> {
  // Offline: play buttons (sidebar/library) must read downloads from
  // IndexedDB; the API is unreachable and the SW doesn't cache it.
  const { offline, getCurrentUserId } = getApiPlatform();
  if (offline?.isOffline()) {
    const userId = getCurrentUserId();
    if (entityType === "artist" || !userId || !offline.isDownloaded(entityId)) {
      return [];
    }
    const local = (
      entityType === "album"
        ? await offline.getAlbum(entityId, userId)
        : await offline.getPlaylist(entityId, userId)
    ) as (Album & { songsData?: Song[] }) | undefined;
    if (!local) return [];
    const songs = local.songs?.length ? local.songs : local.songsData || [];
    return entityType === "album"
      ? songs.map((song) => ({
          ...song,
          albumTitle: song.albumTitle || local.title,
        }))
      : songs;
  }

  const apiEndpoint =
    entityType === "artist"
      ? `/artists/${entityId}`
      : entityType === "album"
        ? `/albums/${entityId}`
        : `/playlists/${entityId}`;
  const response = await http().get(apiEndpoint);
  if (entityType === "album") {
    return response.data.album?.songs || [];
  }
  return response.data.songs || [];
}

/** A finished playthrough, for recommendations. Best effort: no retry. */
export function sendPlayEvent({ songId, ...body }: PlayEvent): void {
  http()
    .post(`/songs/${songId}/play-event`, body)
    .catch((e) => console.warn("Failed to record play event", e));
}

export type TrackFeedback =
  | { kind: "dislike" }
  | { kind: "hide"; playlistId: string };

/** "Not interested" (all system playlists) or "hide from this mix". */
export async function sendTrackFeedback(songId: string, feedback: TrackFeedback): Promise<void> {
  await http().post(`/songs/${songId}/feedback`, feedback);
}

export async function removeTrackFeedback(songId: string, feedback: TrackFeedback): Promise<void> {
  await http().delete(`/songs/${songId}/feedback`, { params: feedback });
}
