import type { ReactNode } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { router } from 'expo-router';
import { useTranslation } from 'react-i18next';
import Animated from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useReducedMotion } from '@/hooks/useReducedMotion';
import { colors, fadeGradient, spacing, typography } from '@/theme';
import { icons } from './Icon';
import { IconButton } from './IconButton';
import { LIQUID_GLASS } from '@/components/Glass';

/** Offset of `scrollY` after which the bar turns solid and shows the title. */
export const TOP_BAR_REVEAL = 300;

/** Floating back button over album/artist headers. */
export function CollectionTopBar({
  title,
  solid,
  action,
  accent,
}: {
  title?: string;
  solid: boolean;
  /** Shown on the right once the bar is solid. */
  action?: ReactNode;
  /** Cover color that tints the solid bar. */
  accent?: string | null;
}) {
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  // Layers are always mounted so they can cross-fade.
  const fade = useReducedMotion() ? null : styles.fade;
  const shown = [fade, { opacity: solid ? 1 : 0 }];
  return (
    <View style={[styles.bar, { paddingTop: insets.top }]} pointerEvents="box-none">
      {/* With glass, content fades out under the bar instead of hitting a solid one. */}
      <Animated.View
        pointerEvents="none"
        style={[StyleSheet.absoluteFill, LIQUID_GLASS ? styles.edge : styles.solid, shown]}>
        {accent && !LIQUID_GLASS ? (
          <View style={[StyleSheet.absoluteFill, styles.tint, { backgroundColor: accent }]} />
        ) : null}
      </Animated.View>
      <View>
        {LIQUID_GLASS ? null : (
          <Animated.View
            pointerEvents="none"
            style={[StyleSheet.absoluteFill, styles.circle, fade, { opacity: solid ? 0 : 1 }]}
          />
        )}
        <IconButton
          glass
          testID="back"
          icon={icons.back}
          label={t('mobile.back')}
          onPress={() => (router.canGoBack() ? router.back() : router.replace('/'))}
        />
      </View>
      <Animated.View pointerEvents="none" style={[styles.titleSlot, shown]}>
        <Text numberOfLines={1} style={styles.title}>
          {title}
        </Text>
      </Animated.View>
      <Animated.View
        pointerEvents={solid ? 'auto' : 'none'}
        accessibilityElementsHidden={!solid}
        importantForAccessibility={solid ? 'auto' : 'no-hide-descendants'}
        style={[styles.spacer, shown]}>
        {action}
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  bar: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: spacing.sm,
    paddingBottom: spacing.xs,
  },
  solid: { backgroundColor: colors.background },
  edge: { experimental_backgroundImage: fadeGradient(colors.background) },
  tint: { opacity: 0.6 },
  circle: { borderRadius: 22, backgroundColor: 'rgba(0,0,0,0.35)' },
  fade: { transitionProperty: 'opacity', transitionDuration: 220 },
  titleSlot: { flex: 1 },
  title: { ...typography.label, fontSize: 16, color: colors.foreground, textAlign: 'center' },
  spacer: { width: 44, alignItems: 'center' },
});
