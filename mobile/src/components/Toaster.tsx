import { StyleSheet, Text, View } from 'react-native';
import Animated, { FadeInUp, FadeOut } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useToastStore } from '@/stores/useToastStore';
import { colors, radius, spacing, typography } from '@/theme';

/** Toasts at the top of the screen, over everything (root layout). */
export function Toaster() {
  const toasts = useToastStore((s) => s.toasts);
  const insets = useSafeAreaInsets();
  if (toasts.length === 0) return null;
  return (
    <View pointerEvents="none" style={[styles.wrap, { top: insets.top + spacing.sm }]}>
      {toasts.map((t) => (
        <Animated.View
          key={t.id}
          entering={FadeInUp.duration(180)}
          exiting={FadeOut.duration(180)}
          testID="toast"
          style={[styles.toast, t.kind === 'error' && styles.error]}>
          <Text style={styles.text}>{t.message}</Text>
        </Animated.View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { position: 'absolute', left: spacing.lg, right: spacing.lg, gap: spacing.sm },
  toast: {
    backgroundColor: '#262626',
    borderRadius: radius.lg,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
  },
  error: { borderColor: colors.destructive },
  text: { ...typography.label, color: colors.foreground, textAlign: 'center' },
});
