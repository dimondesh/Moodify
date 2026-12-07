/**
 * Synchronous key-value storage: localStorage on web, MMKV on mobile.
 * The same shape zustand's createJSONStorage accepts, so persisted stores can
 * take `() => getStorage()`.
 */
export interface KeyValueStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

/** Keeps values in memory: SSR, tests, or before configureStorage(). */
export function createMemoryStorage(): KeyValueStorage {
  const map = new Map<string, string>();
  return {
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => {
      map.set(key, value);
    },
    removeItem: (key) => {
      map.delete(key);
    },
  };
}

let storage: KeyValueStorage | null = null;

/** Call once at app start. */
export function configureStorage(next: KeyValueStorage): void {
  storage = next;
}

/** The configured storage, or null when none was configured (no persistence). */
export function getStorage(): KeyValueStorage | null {
  return storage;
}
