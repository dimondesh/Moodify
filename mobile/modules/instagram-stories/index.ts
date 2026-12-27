import { requireOptionalNativeModule, type NativeModule } from 'expo';
import { getContentUriAsync } from 'expo-file-system/legacy';
import { Platform } from 'react-native';

declare class InstagramStoriesModule extends NativeModule {
  isAvailable(): boolean;
  share(sticker: string, top: string, bottom: string, appId: string): Promise<void>;
}

// null in a build from before this module.
const native = requireOptionalNativeModule<InstagramStoriesModule>('InstagramStories');

/** Instagram is installed. */
export const canShareToStories = () => native?.isAvailable() ?? false;

/** Opens a new story with the picture (a PNG file) over a background of two `#rrggbb` colours. */
export async function shareToStories(
  file: string,
  colors: { top: string; bottom: string },
  appId: string,
) {
  // Instagram on Android can't read our files, only what the file provider gives out.
  const sticker = Platform.OS === 'android' ? await getContentUriAsync(file) : file;
  await native?.share(sticker, colors.top, colors.bottom, appId);
}
