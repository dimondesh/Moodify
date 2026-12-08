/**
 * Index of the downloads (SQLite) and the files themselves (documents folder).
 *
 *   items       downloaded albums / playlists, per user, with their songs
 *   item_files  which URLs each item holds on to (claimed before downloading,
 *               so a paused download keeps its files)
 *   files       URL → file on disk; deleted when no item claims it
 *   queue       downloads not finished yet (survives a restart)
 *
 * Only file names are stored: the app container's path changes on update.
 */
import { Directory, File, Paths } from 'expo-file-system';
import { openDatabaseSync } from 'expo-sqlite';
import type { Song } from '@moodify/shared/types';
import { fileNameFor } from './rules';

export type ItemType = 'albums' | 'playlists';

export interface StoredItem {
  _id: string;
  title?: string;
  updatedAt?: string;
  songs: Song[];
  /** Every URL this download consists of. */
  assets: string[];
  [key: string]: unknown;
}

export interface QueueRow {
  id: string;
  type: ItemType;
  title: string;
}

const db = openDatabaseSync('moodify-offline.db');
db.execSync(`
  PRAGMA journal_mode = WAL;
  CREATE TABLE IF NOT EXISTS items (
    userId TEXT NOT NULL, id TEXT NOT NULL, type TEXT NOT NULL, data TEXT NOT NULL,
    PRIMARY KEY (userId, id));
  CREATE TABLE IF NOT EXISTS item_files (
    userId TEXT NOT NULL, itemId TEXT NOT NULL, url TEXT NOT NULL,
    PRIMARY KEY (userId, itemId, url));
  CREATE TABLE IF NOT EXISTS files (url TEXT PRIMARY KEY, name TEXT NOT NULL, size INTEGER NOT NULL);
  CREATE TABLE IF NOT EXISTS queue (
    userId TEXT NOT NULL, id TEXT NOT NULL, type TEXT NOT NULL, title TEXT NOT NULL,
    PRIMARY KEY (userId, id));
`);

const folder = new Directory(Paths.document, 'downloads');
if (!folder.exists) folder.create({ intermediates: true, idempotent: true });

/** URL → file name, in memory: covers and sources are resolved while rendering. */
const known = new Map<string, string>(
  db.getAllSync<{ url: string; name: string }>('SELECT url, name FROM files').map((r) => [r.url, r.name]),
);

/** file:// URI of a downloaded URL, or null. */
export function localUri(url: string): string | null {
  const name = known.get(url);
  return name ? new File(folder, name).uri : null;
}

/** Plain filesystem path (what the audio decoder takes), or null. */
export function localPath(url: string): string | null {
  const uri = localUri(url);
  return uri ? decodeURIComponent(uri.replace(/^file:\/\//, '')) : null;
}

export function hasFile(url: string): boolean {
  const name = known.get(url);
  return Boolean(name) && new File(folder, name!).exists;
}

/** Download `url` unless it is already here. A partial file is never indexed. */
export async function downloadFile(url: string, signal: AbortSignal, onProgress?: (f: number) => void) {
  if (hasFile(url)) return;
  const name = fileNameFor(url);
  const part = new File(folder, `${name}.part`);
  const target = new File(folder, name);
  try {
    await File.downloadFileAsync(url, part, {
      idempotent: true,
      signal,
      onProgress: ({ bytesWritten, totalBytes }) => {
        if (totalBytes > 0) onProgress?.(bytesWritten / totalBytes);
      },
    });
    if (target.exists) target.delete();
    part.moveSync(target);
  } catch (error) {
    const leftover = new File(folder, `${name}.part`);
    if (leftover.exists) leftover.delete();
    throw error;
  }
  const size = new File(folder, name).size ?? 0;
  db.runSync('INSERT OR REPLACE INTO files (url, name, size) VALUES (?, ?, ?)', url, name, size);
  known.set(url, name);
}

/** A file that turned out to be broken: stream the URL again. */
export function forgetFile(url: string) {
  const name = known.get(url);
  if (!name) return;
  known.delete(url);
  db.runSync('DELETE FROM files WHERE url = ?', url);
  const file = new File(folder, name);
  if (file.exists) file.delete();
}

/** Delete files no item claims. */
function collectGarbage() {
  const orphans = db.getAllSync<{ url: string }>(
    'SELECT url FROM files WHERE url NOT IN (SELECT url FROM item_files)',
  );
  orphans.forEach((o) => forgetFile(o.url));
}

function claim(userId: string, itemId: string, urls: string[]) {
  for (const url of urls) {
    db.runSync('INSERT OR IGNORE INTO item_files (userId, itemId, url) VALUES (?, ?, ?)', userId, itemId, url);
  }
}

/** Before downloading: these files must not be collected while the item is queued. */
export function claimFiles(userId: string, itemId: string, urls: string[]) {
  db.withTransactionSync(() => claim(userId, itemId, urls));
}

/** Drop claims beyond what the stored copy (if any) holds, then collect. */
export function releaseClaims(userId: string, itemId: string) {
  const stored = getItem(userId, itemId);
  db.withTransactionSync(() => {
    db.runSync('DELETE FROM item_files WHERE userId = ? AND itemId = ?', userId, itemId);
    if (stored) claim(userId, itemId, stored.assets);
  });
  collectGarbage();
}

export function saveItem(userId: string, type: ItemType, item: StoredItem) {
  db.runSync(
    'INSERT OR REPLACE INTO items (userId, id, type, data) VALUES (?, ?, ?, ?)',
    userId, item._id, type, JSON.stringify(item),
  );
  releaseClaims(userId, item._id);
}

export function deleteItem(userId: string, itemId: string) {
  db.runSync('DELETE FROM items WHERE userId = ? AND id = ?', userId, itemId);
  removeFromQueue(userId, itemId);
  releaseClaims(userId, itemId);
}

export function deleteAllItems(userId: string) {
  db.withTransactionSync(() => {
    db.runSync('DELETE FROM items WHERE userId = ?', userId);
    db.runSync('DELETE FROM item_files WHERE userId = ?', userId);
    db.runSync('DELETE FROM queue WHERE userId = ?', userId);
  });
  collectGarbage();
}

export function getItem(userId: string, id: string): StoredItem | undefined {
  const row = db.getFirstSync<{ data: string }>(
    'SELECT data FROM items WHERE userId = ? AND id = ?', userId, id,
  );
  return row ? (JSON.parse(row.data) as StoredItem) : undefined;
}

export function getItems(userId: string, type?: ItemType): { type: ItemType; item: StoredItem }[] {
  return db
    .getAllSync<{ type: ItemType; data: string }>(
      'SELECT type, data FROM items WHERE userId = ? AND (? IS NULL OR type = ?)',
      userId, type ?? null, type ?? null,
    )
    .map((row) => ({ type: row.type, item: JSON.parse(row.data) as StoredItem }));
}

/** Bytes of this user's downloads (a file shared by two items counts once). */
export function usedBytes(userId: string): number {
  return (
    db.getFirstSync<{ bytes: number | null }>(
      'SELECT SUM(size) AS bytes FROM files WHERE url IN (SELECT url FROM item_files WHERE userId = ?)',
      userId,
    )?.bytes ?? 0
  );
}

export const freeBytes = () => Paths.availableDiskSpace;

export function getQueue(userId: string): QueueRow[] {
  return db.getAllSync<QueueRow>('SELECT id, type, title FROM queue WHERE userId = ? ORDER BY rowid', userId);
}

export function addToQueue(userId: string, row: QueueRow) {
  db.runSync(
    'INSERT OR IGNORE INTO queue (userId, id, type, title) VALUES (?, ?, ?, ?)',
    userId, row.id, row.type, row.title,
  );
}

export function removeFromQueue(userId: string, id: string) {
  db.runSync('DELETE FROM queue WHERE userId = ? AND id = ?', userId, id);
}
