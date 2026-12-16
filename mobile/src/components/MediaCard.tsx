import { Pressable, StyleSheet, Text, View } from 'react-native';
import type { ImageVariant } from '@moodify/shared/types';
import { colors, radius, spacing, typography } from '@/theme';
import { Cover } from './Cover';
import { Icon, icons } from './Icon';

/** Square card for carousels and the library grid (web: EntitySectionCard). */
export function MediaCard({
  title,
  subtitle,
  images,
  size,
  round,
  titleOnCover,
  downloaded,
  onPress,
  testID,
}: {
  title: string;
  subtitle: string;
  images?: ImageVariant[] | null;
  size: number;
  round?: boolean;
  /** Mixes print their title over the cover. */
  titleOnCover?: boolean;
  /** Badge in the cover's corner. */
  downloaded?: boolean;
  onPress: () => void;
  testID?: string;
}) {
  const rounded = round ? size / 2 : radius.md;
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={`${title}, ${subtitle}`}
      onPress={onPress}
      style={({ pressed }) => [{ width: size }, pressed && styles.pressed]}>
      <View>
        <Cover images={images} size={size} rounded={rounded} />
        {titleOnCover ? (
          <View style={[styles.overlay, { borderRadius: rounded }]}>
            <Text numberOfLines={2} style={styles.overlayTitle}>
              {title}
            </Text>
          </View>
        ) : null}
        {downloaded ? (
          <View style={styles.badge}>
            <Icon name={icons.downloaded} size={22} color={colors.primary} />
          </View>
        ) : null}
      </View>
      {titleOnCover ? null : (
        <Text numberOfLines={1} style={[styles.title, round && styles.centered]}>
          {title}
        </Text>
      )}
      <Text numberOfLines={2} style={[styles.subtitle, round && styles.centered]}>
        {subtitle}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  pressed: { opacity: 0.6 },
  badge: { position: 'absolute', right: spacing.xs, bottom: spacing.xs },
  overlay: {
    ...StyleSheet.absoluteFill,
    justifyContent: 'flex-end',
    padding: spacing.sm,
    experimental_backgroundImage:
      'linear-gradient(to bottom, rgba(0,0,0,0) 40%, rgba(0,0,0,0.9) 100%)',
  },
  overlayTitle: { ...typography.label, color: colors.foreground, fontWeight: '700' },
  title: { ...typography.label, color: colors.foreground, marginTop: spacing.sm },
  subtitle: { ...typography.caption, color: colors.mutedForeground, marginTop: 2 },
  centered: { textAlign: 'center' },
});
