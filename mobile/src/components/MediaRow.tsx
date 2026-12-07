import type { ReactNode } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import type { ImageVariant } from '@moodify/shared/types';
import { colors, radius, spacing, typography } from '@/theme';
import { Cover } from './Cover';

/** Cover + title + subtitle row for albums, artists, playlists and users. */
export function MediaRow({
  title,
  subtitle,
  images,
  round,
  onPress,
  right,
  testID,
}: {
  title: string;
  subtitle: string;
  images?: ImageVariant[] | null;
  round?: boolean;
  onPress: () => void;
  right?: ReactNode;
  testID?: string;
}) {
  return (
    <View style={styles.row}>
      <Pressable
        testID={testID}
        accessibilityRole="button"
        accessibilityLabel={`${title}, ${subtitle}`}
        onPress={onPress}
        style={({ pressed }) => [styles.main, pressed && styles.pressed]}>
        <Cover images={images} size={52} rounded={round ? radius.full : radius.sm} />
        <View style={styles.text}>
          <Text numberOfLines={1} style={styles.title}>
            {title}
          </Text>
          <Text numberOfLines={1} style={styles.subtitle}>
            {subtitle}
          </Text>
        </View>
      </Pressable>
      {right}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
  main: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    paddingVertical: spacing.sm,
  },
  pressed: { opacity: 0.6 },
  text: { flex: 1, minWidth: 0, gap: 2 },
  title: { ...typography.body, color: colors.foreground },
  subtitle: { ...typography.caption, color: colors.mutedForeground },
});
