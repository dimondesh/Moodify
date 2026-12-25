import type { ReactNode } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import type { ImageVariant } from '@moodify/shared/types';
import { colors, radius, spacing, typography } from '@/theme';
import { Cover } from './Cover';
import { rankStyle } from './rank';

/** Cover + title + subtitle row for albums, artists, playlists and users. */
export function MediaRow({
  title,
  subtitle,
  images,
  round,
  onPress,
  right,
  testID,
  coverSize = 52,
  index,
}: {
  title: string;
  subtitle: string;
  images?: ImageVariant[] | null;
  round?: boolean;
  /** Without it the row is not a button. */
  onPress?: () => void;
  right?: ReactNode;
  testID?: string;
  coverSize?: number;
  /** Ranked lists number their rows, like SongRow. */
  index?: number;
}) {
  return (
    <View style={styles.row}>
      <Pressable
        testID={testID}
        accessibilityRole={onPress ? 'button' : undefined}
        disabled={!onPress}
        accessibilityLabel={`${title}, ${subtitle}`}
        onPress={onPress}
        style={({ pressed }) => [styles.main, pressed && styles.pressed]}>
        {index !== undefined ? <Text style={rankStyle}>{index}</Text> : null}
        <Cover images={images} size={coverSize} rounded={round ? radius.full : radius.sm} />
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
  title: { ...typography.body, fontWeight: '600', color: colors.foreground },
  subtitle: { ...typography.caption, color: colors.mutedForeground },
});
