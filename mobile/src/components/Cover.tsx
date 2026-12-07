import { Image } from 'expo-image';
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import type { ImageVariant } from '@moodify/shared/types';
import { pickImageUrl } from '@/lib/images';
import { colors, radius } from '@/theme';
import { Icon, icons } from './Icon';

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
        <Image
          source={{ uri }}
          style={StyleSheet.absoluteFill}
          contentFit="cover"
          transition={150}
          recyclingKey={uri}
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
