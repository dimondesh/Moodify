import { Image } from 'expo-image';
import { Platform, StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import type { ImageVariant } from '@moodify/shared/types';
import { pickImageUrl } from '@/lib/images';
import { colors, radius } from '@/theme';
import { Icon, icons } from './Icon';

// Android fades every image in, cached ones too: covers flashed grey on each
// screen. Only downloads fade; the memory cache spares decoding them again.
const loading =
  Platform.OS === 'android'
    ? ({ transition: { duration: 150, skipOnCacheHit: 'all' }, cachePolicy: 'memory-disk' } as const)
    : { transition: 150 };

/** Album/song cover: the best variant for `size` (points × 2 for retina), or a note placeholder. */
export function Cover({
  images,
  size,
  rounded = radius.md,
  style,
  testID,
}: {
  images?: ImageVariant[] | null;
  size: number;
  rounded?: number;
  style?: StyleProp<ViewStyle>;
  testID?: string;
}) {
  const uri = pickImageUrl(images, Math.min(640, size * 2));
  const box = { width: size, height: size, borderRadius: rounded };
  return (
    <View testID={testID} style={[styles.box, box, style]}>
      {uri ? (
        // Keyed, not `recyclingKey`: on Android two quick changes of one image that hit the
        // memory cache are applied in reverse order, leaving the previous track's cover.
        <Image
          key={uri}
          source={{ uri }}
          style={StyleSheet.absoluteFill}
          contentFit="cover"
          {...loading}
        />
      ) : (
        <Icon name={icons.note} color={colors.mutedForeground} size={size * 0.4} />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  box: {
    backgroundColor: colors.muted,
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
  },
});
