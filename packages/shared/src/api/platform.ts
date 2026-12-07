import type { AxiosInstance } from "axios";
import type { Album, Playlist, Song } from "../types";

/**
 * Downloaded content, as the web keeps it in IndexedDB (useOfflineStore +
 * offline-db). Items come back only when they belong to `userId`.
 */
export interface OfflineDataSource {
  isOffline(): boolean;
  isDownloaded(id: string): boolean;
  getAlbum(id: string, userId: string): Promise<Album | undefined>;
  getPlaylist(id: string, userId: string): Promise<Playlist | undefined>;
  getAllAlbums(userId: string): Promise<Album[]>;
  getAllPlaylists(userId: string): Promise<Playlist[]>;
  getAllSongs(userId: string): Promise<Song[]>;
}

/** Everything the API modules need from the app they run in. */
export interface ApiPlatform {
  http: AxiosInstance;
  getCurrentUserId(): string | null | undefined;
  /** Omitted: the app has no downloads and is treated as always online. */
  offline?: OfflineDataSource;
  /** User-visible error (toast on web). */
  showError?(message: string): void;
  translate(key: string): string;
}

let platform: ApiPlatform | null = null;

/** Call once at app start, before the first request. */
export function configureApi(next: ApiPlatform): void {
  platform = next;
}

export function getApiPlatform(): ApiPlatform {
  if (!platform) {
    throw new Error("@moodify/shared: configureApi() was not called");
  }
  return platform;
}

/** The configured axios instance. */
export function http(): AxiosInstance {
  return getApiPlatform().http;
}

export function isOffline(): boolean {
  return getApiPlatform().offline?.isOffline() ?? false;
}
