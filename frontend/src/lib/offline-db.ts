// frontend/src/lib/offline-db.ts

import { openDB, deleteDB, DBSchema, IDBPDatabase, StoreNames } from "idb";
import type { Song, Album, Playlist } from "@moodify/shared/types";

const DB_NAME = "MoodifyStudioOfflineDB";
const DB_VERSION = 5;

type StoredSong = Song & { userId: string };
type StoredAlbum = Album & { songsData: Song[]; userId: string };
type StoredPlaylist = Playlist & {
  songsData: Song[];
  userId: string;
  isGenerated?: boolean;
  nameKey?: string;
  descriptionKey?: string;
};
/** Legacy object store name `mixes` — same shape as playlist downloads. */
type StoredLegacyPlaylistBucket = Playlist & {
  songsData: Song[];
  userId: string;
};

interface MoodifyDB extends DBSchema {
  songs: { key: string; value: StoredSong; indexes: { "by-user": string } };
  albums: { key: string; value: StoredAlbum; indexes: { "by-user": string } };
  playlists: {
    key: string;
    value: StoredPlaylist;
    indexes: { "by-user": string };
  };
  mixes: {
    key: string;
    value: StoredLegacyPlaylistBucket;
    indexes: { "by-user": string };
  };
}

let dbPromise: Promise<IDBPDatabase<MoodifyDB>>;

const initDB = () => {
  if (!dbPromise) {
    dbPromise = openDB<MoodifyDB>(DB_NAME, DB_VERSION, {
      upgrade(db, oldVersion, _newVersion, tx) {
        if (oldVersion < 2) {
          const stores: StoreNames<MoodifyDB>[] = [
            "songs",
            "albums",
            "playlists",
            "mixes",
          ];
          for (const storeName of stores) {
            if (db.objectStoreNames.contains(storeName)) {
              const store = tx.objectStore(storeName);
              if (!store.indexNames.contains("by-user")) {
                store.createIndex("by-user", "userId");
              }
            } else {
              const store = db.createObjectStore(storeName, { keyPath: "_id" });
              store.createIndex("by-user", "userId");
            }
          }
        }
      },
    });
  }
  return dbPromise;
};

export const getDb = initDB;

export const deleteOfflineDb = async (): Promise<void> => {
  // close any open connection by dropping reference
  // (idb will reopen on next getDb call)
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  (dbPromise as any) = undefined;
  await deleteDB(DB_NAME);
};

export const saveUserItem = async <T extends StoreNames<MoodifyDB>>(
  storeName: T,
  item: MoodifyDB[T]["value"]
): Promise<void> => {
  const db = await getDb();
  await db.put(storeName, item);
};

export const deleteUserItem = async <T extends StoreNames<MoodifyDB>>(
  storeName: T,
  key: string
): Promise<void> => {
  const db = await getDb();
  await db.delete(storeName, key);
};

export const getAllUserAlbums = async (
  userId: string
): Promise<StoredAlbum[]> => {
  if (!userId) return [];
  const db = await getDb();
  return db.getAllFromIndex("albums", "by-user", userId);
};

export const getAllUserPlaylists = async (
  userId: string
): Promise<StoredPlaylist[]> => {
  if (!userId) return [];
  const db = await getDb();
  return db.getAllFromIndex("playlists", "by-user", userId);
};

export const getAllUserLegacyPlaylistBucket = async (
  userId: string,
): Promise<StoredLegacyPlaylistBucket[]> => {
  if (!userId) return [];
  const db = await getDb();
  return db.getAllFromIndex("mixes", "by-user", userId);
};

export const getAllUserSongs = async (
  userId: string
): Promise<StoredSong[]> => {
  if (!userId) return [];
  const db = await getDb();
  return db.getAllFromIndex("songs", "by-user", userId);
};

export const getUserItem = async <T extends StoreNames<MoodifyDB>>(
  storeName: T,
  key: string,
  userId: string
): Promise<MoodifyDB[T]["value"] | undefined> => {
  const db = await getDb();
  const item = await db.get(storeName, key);
  if (item && item.userId === userId) {
    return item;
  }
  return undefined;
};
