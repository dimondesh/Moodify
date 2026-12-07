import { createMMKV } from 'react-native-mmkv';
import { configureStorage, type KeyValueStorage } from '@moodify/shared/storage';

/** Non-secret app state (persisted stores, prefs). Tokens go to SecureStore. */
export const mmkv = createMMKV({ id: 'moodify' });

export const kvStorage: KeyValueStorage = {
  getItem: (key) => mmkv.getString(key) ?? null,
  setItem: (key, value) => mmkv.set(key, value),
  removeItem: (key) => {
    mmkv.remove(key);
  },
};

configureStorage(kvStorage);
