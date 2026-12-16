import type { ReactNode } from 'react';
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import { LIQUID_GLASS } from '@/lib/appearance';
import { GlassView } from 'expo-glass-effect';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

/** iOS 26+: the navigation layer is Liquid Glass. Older iOS and Android keep the flat look. */
export { LIQUID_GLASS };

/**
 * A glass surface for controls, or a plain view with `flat` where there is no
 * glass. Never fade a parent with opacity: the glass disappears.
 */
export function Glass({
  children,
  style,
  flat,
  tint,
  interactive,
}: {
  children?: ReactNode;
  style?: StyleProp<ViewStyle>;
  /** Style of the fallback view only. */
  flat?: StyleProp<ViewStyle>;
  tint?: string;
  interactive?: boolean;
}) {
  if (!LIQUID_GLASS) return <View style={[style, flat]}>{children}</View>;
  return (
    <GlassView
      colorScheme="dark"
      tintColor={tint}
      isInteractive={interactive}
      style={style}>
      {children}
    </GlassView>
  );
}

/**
 * How much of the bottom the floating tab bar and mini player cover: lists under
 * them end with this padding. 0 with the flat tab bar, which takes its own room.
 */
export function useTabBarInset() {
  const { bottom } = useSafeAreaInsets();
  return LIQUID_GLASS ? bottom : 0;
}

export const glassStyles = StyleSheet.create({
  capsule: { borderRadius: 999 },
});
