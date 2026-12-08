import type { ReactNode } from 'react';
import { StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import Animated, {
  Extrapolation,
  interpolate,
  useAnimatedStyle,
  type SharedValue,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { colors, fadeGradient, spacing, typography } from '@/theme';

/** How far the cover color runs below the header, behind the first rows. */
const TAIL = 160;

/** Centered album/playlist header, as the web draws it on a phone. */
export function CollectionHeader({
  accent,
  cover,
  kind,
  title,
  titleTestID,
  description,
  meta,
  actions,
  scrollY,
}: {
  accent?: string | null;
  cover: (size: number) => ReactNode;
  kind: string;
  title: string;
  titleTestID: string;
  description?: string;
  /** One line under the title: artists and facts, or the owner. */
  meta: ReactNode;
  actions: ReactNode;
  /** The list offset: the cover shrinks and fades as it scrolls away. */
  scrollY: SharedValue<number>;
}) {
  const color = accent || '#27272a';
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const coverSize = Math.min(Math.round(width * 0.64), 300);
  const coverStyle = useAnimatedStyle(() => {
    const range = [0, coverSize];
    return {
      opacity: interpolate(scrollY.get(), range, [1, 0.2], Extrapolation.CLAMP),
      transform: [{ scale: interpolate(scrollY.get(), range, [1, 0.7], Extrapolation.CLAMP) }],
    };
  });
  return (
    <View style={[styles.header, { paddingTop: insets.top + 12 }]}>
      {/* Keeps the color going when the list is pulled down past its top. */}
      <View pointerEvents="none" style={[styles.overscroll, { backgroundColor: color }]} />
      <View
        pointerEvents="none"
        style={[styles.gradient, { experimental_backgroundImage: fadeGradient(color) }]}
      />
      <Animated.View style={[styles.cover, coverStyle]}>{cover(coverSize)}</Animated.View>
      <Text style={styles.kind}>{kind}</Text>
      <Text
        testID={titleTestID}
        accessibilityRole="header"
        numberOfLines={3}
        adjustsFontSizeToFit
        style={styles.title}>
        {title}
      </Text>
      {description ? (
        <Text numberOfLines={2} style={styles.description}>
          {description}
        </Text>
      ) : null}
      <View style={styles.meta}>{meta}</View>
      <View style={styles.actions}>{actions}</View>
    </View>
  );
}

export const collectionMetaStyles = StyleSheet.create({
  strong: { ...typography.caption, fontWeight: '600', color: colors.foreground },
  plain: { ...typography.caption, color: colors.foreground, opacity: 0.85 },
});

const styles = StyleSheet.create({
  header: { paddingHorizontal: spacing.lg, paddingBottom: spacing.sm },
  overscroll: { position: 'absolute', bottom: '100%', left: 0, right: 0, height: 600 },
  gradient: { position: 'absolute', top: 0, bottom: -TAIL, left: 0, right: 0 },
  cover: { alignItems: 'center', marginBottom: spacing.lg },
  kind: { ...typography.caption, color: colors.foreground, textAlign: 'center' },
  title: {
    fontSize: 32,
    fontWeight: '700',
    color: colors.foreground,
    textAlign: 'center',
    marginTop: spacing.xs,
  },
  description: {
    ...typography.label,
    fontWeight: '400',
    color: colors.mutedForeground,
    textAlign: 'center',
    marginTop: spacing.xs,
  },
  meta: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'center',
    alignItems: 'center',
    columnGap: 6,
    marginTop: spacing.sm,
    marginBottom: spacing.md,
  },
  actions: { alignSelf: 'stretch' },
});
