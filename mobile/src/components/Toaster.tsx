import { Pressable, StyleSheet, Text, View } from 'react-native';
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
    <View pointerEvents="box-none" style={[styles.wrap, { top: insets.top + spacing.sm }]}>
      {toasts.map((t) => (
        <Animated.View
          key={t.id}
          pointerEvents={t.action ? 'auto' : 'none'}
          entering={FadeInUp.duration(180)}
          exiting={FadeOut.duration(180)}
          testID="toast"
          style={[styles.toast, t.kind === 'error' && styles.error]}>
          <Text style={styles.text}>{t.message}</Text>
          {t.action ? (
            <Pressable
              testID="toast-action"
              accessibilityRole="button"
              hitSlop={12}
              onPress={() => {
                useToastStore.getState().dismiss(t.id);
                t.action?.run();
              }}>
              <Text style={styles.action}>{t.action.label}</Text>
            </Pressable>
          ) : null}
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
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.md,
  },
  error: { borderColor: colors.destructive },
  text: { ...typography.label, color: colors.foreground, textAlign: 'center', flexShrink: 1 },
  action: { ...typography.label, color: colors.primary },
});
