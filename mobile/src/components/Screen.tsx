import type { ReactNode } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { colors, spacing, typography } from '@/theme';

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
  return (
    <SafeAreaView style={styles.safe} edges={['top', 'left', 'right']}>
      <View style={styles.header}>
        <Text accessibilityRole="header" numberOfLines={1} style={styles.title}>
          {title}
        </Text>
        {right}
      </View>
      <View style={[styles.body, padded && styles.padded]}>{children}</View>
    </SafeAreaView>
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
