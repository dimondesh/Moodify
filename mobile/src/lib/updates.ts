import { AppState, Platform } from 'react-native';
import Constants from 'expo-constants';
import { Directory, File, Paths } from 'expo-file-system';
import { getContentUriAsync } from 'expo-file-system/legacy';
import { startActivityAsync } from 'expo-intent-launcher';
import { create } from 'zustand';
import { RELEASES_URL } from '@/lib/config';
import i18n from '@/lib/i18n';
import { toast } from '@/stores/useToastStore';

/**
 * Updates of the Android app, which comes from the site and not from a store.
 * The site says which version is out (landing/public/releases.json); the app
 * downloads the APK and hands it to the system's installer, which only takes
 * one signed with the same key. iOS updates come through AltStore
 * (landing/public/altstore.json): nothing here.
 */
const CHECK_EVERY_MS = 4 * 60 * 60_000;
const FLAG_GRANT_READ_URI_PERMISSION = 1;

interface AndroidRelease {
  version: string;
  url: string;
}

interface UpdateStore {
  release: AndroidRelease | null;
  /** Of the download, 0 to 1; null while there is none. */
  progress: number | null;
}

export const useUpdateStore = create<UpdateStore>()(() => ({ release: null, progress: null }));

function isNewer(a: string, b: string) {
  const [left, right] = [a, b].map((v) => v.split('.').map(Number));
  const at = left.findIndex((part, i) => part !== right[i]);
  return at !== -1 && left[at] > right[at];
}

let checkedAt = 0;

/** Puts the version that is out now into the store, if it is after this one. */
async function refresh() {
  const response = await fetch(RELEASES_URL, { cache: 'no-store' });
  const { android } = (await response.json()) as { android: AndroidRelease | null };
  const current = Constants.expoConfig?.version;
  if (android && current && isNewer(android.version, current)) {
    useUpdateStore.setState({ release: android });
  }
}

async function check() {
  if (Date.now() - checkedAt < CHECK_EVERY_MS) return;
  checkedAt = Date.now();
  try {
    await refresh();
  } catch {
    // Offline: try again the next time the app comes to the front.
    checkedAt = 0;
  }
}

export async function installUpdate() {
  const { release: known, progress } = useUpdateStore.getState();
  if (!known || progress !== null) return;
  useUpdateStore.setState({ progress: 0 });
  try {
    // The banner may be hours old: a later version could be out by now, and
    // installing the known one would only lead to the next update.
    await refresh().catch(() => {});
    const release = useUpdateStore.getState().release ?? known;
    const directory = new Directory(Paths.cache, 'updates');
    const file = new File(directory, `Moodify-${release.version}.apk`);
    const partial = new File(directory, 'partial.apk');
    // Still there when the installer was closed the first time.
    if (!file.exists) {
      if (directory.exists) directory.delete();
      directory.create({ intermediates: true });
      await File.downloadFileAsync(release.url, partial, {
        onProgress: ({ bytesWritten, totalBytes }) => {
          if (totalBytes > 0) useUpdateStore.setState({ progress: bytesWritten / totalBytes });
        },
      });
      partial.move(file);
    }
    await startActivityAsync('android.intent.action.VIEW', {
      data: await getContentUriAsync(file.uri),
      type: 'application/vnd.android.package-archive',
      flags: FLAG_GRANT_READ_URI_PERMISSION,
    });
  } catch (error) {
    console.warn('update:', error);
    toast.error(i18n.t('updates.error'));
  } finally {
    useUpdateStore.setState({ progress: null });
  }
}

export function startUpdates() {
  if (Platform.OS !== 'android') return () => {};
  void check();
  const subscription = AppState.addEventListener('change', (state) => {
    if (state === 'active') void check();
  });
  return () => subscription.remove();
}
