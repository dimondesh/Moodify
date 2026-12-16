import type { ReactNode } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, type PressableProps } from 'react-native';
import { colors, radius, spacing, typography } from '@/theme';
import { Glass, LIQUID_GLASS, glassStyles } from '@/components/Glass';

type Variant = 'primary' | 'secondary' | 'outline';

interface ButtonProps extends Omit<PressableProps, 'children' | 'style'> {
  title: string;
  variant?: Variant;
  loading?: boolean;
  /** Shown before the title. */
  icon?: ReactNode;
}

export function Button({ title, variant = 'primary', loading, disabled, icon, ...rest }: ButtonProps) {
  const isDisabled = disabled || loading;
  // Outline stays an outline; filled buttons become (tinted) glass.
  const inGlass = LIQUID_GLASS && variant !== 'outline';
  const button = (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled: isDisabled, busy: loading }}
      disabled={isDisabled}
      style={({ pressed }) => [
        styles.base,
        !inGlass && styles[variant],
        (isDisabled || (pressed && !inGlass)) && styles.dimmed,
      ]}
      {...rest}>
      {loading ? (
        <ActivityIndicator color={colors.primaryForeground} />
      ) : (
        <>
          {icon}
          <Text style={styles.label}>{title}</Text>
        </>
      )}
    </Pressable>
  );
  return inGlass ? (
    <Glass
      interactive
      tint={variant === 'primary' ? colors.primary : undefined}
      style={glassStyles.capsule}>
      {button}
    </Glass>
  ) : (
    button
  );
}

const styles = StyleSheet.create({
  base: {
    minHeight: 48,
    borderRadius: radius.full,
    flexDirection: 'row',
    gap: spacing.md,
    paddingHorizontal: spacing.xl,
    alignItems: 'center',
    justifyContent: 'center',
  },
  primary: { backgroundColor: colors.primary },
  secondary: { backgroundColor: colors.secondary },
  outline: { borderWidth: 1, borderColor: '#374151' },
  dimmed: { opacity: 0.6 },
  label: { ...typography.label, fontSize: 16, color: colors.primaryForeground },
});
