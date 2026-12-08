import type { PersistStorage } from 'zustand/middleware';

/**
 * zustand's persist writes on every set(), and the player sets currentTime twice
 * a second. This returns the previous snapshot while no persisted field changed,
 * and drops the write (before JSON.stringify) when the snapshot is that same one.
 * Relies on the store never mutating a field in place, and on every persisted
 * key being named like its state field.
 */
export function skipUnchangedPersist<S extends object, P extends object>(
  partialize: (state: S) => P,
  storage: PersistStorage<P>,
): { partialize: (state: S) => P; storage: PersistStorage<P> } {
  let source: S | undefined;
  let snapshot: P;
  let written: P | undefined;

  return {
    partialize: (state) => {
      const changed =
        !source ||
        Object.keys(snapshot).some(
          (key) => state[key as keyof S] !== source![key as keyof S],
        );
      if (changed) {
        source = state;
        snapshot = partialize(state);
      }
      return snapshot;
    },
    storage: {
      getItem: (name) => storage.getItem(name),
      setItem: (name, value) => {
        if (value.state === written) return;
        storage.setItem(name, value);
        written = value.state;
      },
      removeItem: (name) => {
        written = undefined;
        storage.removeItem(name);
      },
    },
  };
}
