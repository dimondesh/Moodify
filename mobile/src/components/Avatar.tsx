import { StyleSheet, View } from 'react-native';
import type { ImageVariant } from '@moodify/shared/types';
import { DEFAULT_USER_IMAGES } from '@/lib/cdn';
import { colors, radius } from '@/theme';
import { Cover } from './Cover';

/** Round user picture; `online` adds the presence dot. */
export function Avatar({
  images,
  size,
  online,
}: {
  images?: ImageVariant[] | null;
  size: number;
  online?: boolean;
}) {
  const dot = Math.max(10, Math.round(size * 0.24));
  return (
    <View>
      <Cover images={images?.length ? images : DEFAULT_USER_IMAGES} size={size} rounded={radius.full} />
      {online === undefined ? null : (
        <View
          style={[
            styles.dot,
            { width: dot, height: dot, borderRadius: dot / 2 },
            { backgroundColor: online ? '#22c55e' : '#6b7280' },
          ]}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  dot: { position: 'absolute', right: 0, bottom: 0, borderWidth: 2, borderColor: colors.background },
});
