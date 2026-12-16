import { Pressable, StyleSheet, Text, View } from 'react-native';
import Animated, { FadeInUp, FadeOut, SlideInUp, SlideOutUp } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useToastStore } from '@/stores/useToastStore';
import { colors, radius, spacing, typography } from '@/theme';
import { Glass, LIQUID_GLASS } from '@/components/Glass';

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
          entering={LIQUID_GLASS ? SlideInUp.duration(220) : FadeInUp.duration(180)}
          exiting={LIQUID_GLASS ? SlideOutUp.duration(220) : FadeOut.duration(180)}
          testID="toast">
          <Glass
            style={[styles.toast, t.kind === 'error' && styles.error]}
            flat={styles.toastFlat}>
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
          </Glass>
        </Animated.View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { position: 'absolute', left: spacing.lg, right: spacing.lg, gap: spacing.sm },
  toast: {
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
  toastFlat: { backgroundColor: '#262626' },
  error: { borderColor: colors.destructive },
  text: { ...typography.label, color: colors.foreground, textAlign: 'center', flexShrink: 1 },
  action: { ...typography.label, color: colors.primary },
});
