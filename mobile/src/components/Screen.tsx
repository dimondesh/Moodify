import type { ReactNode } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { colors, spacing, typography } from '@/theme';
import { AccountButton } from './AccountButton';

/** Tab screen shell: safe area, large title, content below. */
export function Screen({
  title,
  right,
  padded = true,
  children,
}: {
  title: string;
  /** Buttons on the title row. */
  right?: ReactNode;
  /** False for content that pads itself (edge-to-edge carousels). */
  padded?: boolean;
  children?: ReactNode;
}) {
  // Plain padding, not SafeAreaView: its insets must not change while the
  // account drawer moves the screen.
  const insets = useSafeAreaInsets();
  return (
    <View
      style={[
        styles.safe,
        { paddingTop: insets.top, paddingLeft: insets.left, paddingRight: insets.right },
      ]}>
      <View style={styles.header}>
        <Text accessibilityRole="header" numberOfLines={1} style={styles.title}>
          {title}
        </Text>
        {right}
        <AccountButton />
      </View>
      <View style={[styles.body, padded && styles.padded]}>{children}</View>
    </View>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.background },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.md,
    paddingBottom: spacing.md,
  },
  title: { ...typography.title, color: colors.foreground, flex: 1 },
  body: { flex: 1 },
  padded: { paddingHorizontal: spacing.lg },
});
