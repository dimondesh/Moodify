import type { ReactNode } from 'react';
import { Pressable, StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';
import type { ImageVariant } from '@moodify/shared/types';
import { colors, radius, spacing, typography } from '@/theme';
import { Cover } from './Cover';

/** Large cover card: the top search result and the profile's top track. */
export function HeroCard({
  images,
  round,
  accent,
  eyebrow,
  title,
  children,
  onPress,
  onLongPress,
  accessibilityLabel,
  testID,
  style,
}: {
  images?: ImageVariant[] | null;
  /** Artists get a round cover. */
  round?: boolean;
  /** `#rrggbb` filling the card. */
  accent: string;
  /** Small line above the title, e.g. the rank. */
  eyebrow?: string;
  title: string;
  /** Lines under the title: `HeroLine`s. */
  children: ReactNode;
  onPress: () => void;
  onLongPress?: () => void;
  accessibilityLabel: string;
  testID?: string;
  style?: StyleProp<ViewStyle>;
}) {
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      onPress={onPress}
      onLongPress={onLongPress}
      style={({ pressed }) => [
        styles.card,
        // As muted as the player's background.
        { backgroundColor: `${accent}73` },
        style,
        pressed && styles.pressed,
      ]}>
      <Cover images={images} size={96} rounded={round ? radius.full : radius.lg} />
      <View style={styles.text}>
        {eyebrow ? <Text style={styles.eyebrow}>{eyebrow}</Text> : null}
        <Text numberOfLines={2} style={styles.title}>
          {title}
        </Text>
        {children}
      </View>
    </Pressable>
  );
}

export function HeroLine({ children, quote }: { children: ReactNode; quote?: boolean }) {
  return (
    <Text numberOfLines={quote ? 2 : 1} style={[styles.line, quote && styles.quote]}>
      {children}
    </Text>
  );
}

const styles = StyleSheet.create({
  card: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    padding: spacing.md,
    borderRadius: radius.xl,
  },
  pressed: { opacity: 0.6 },
  text: { flex: 1, minWidth: 0, gap: 2 },
  eyebrow: { ...typography.label, color: colors.foreground, opacity: 0.7 },
  title: { ...typography.heading, color: colors.foreground },
  line: { ...typography.caption, color: '#d4d4d8' },
  quote: { fontStyle: 'italic' },
});
