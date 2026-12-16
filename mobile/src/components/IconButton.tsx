import { Pressable, StyleSheet, type StyleProp, type ViewStyle } from 'react-native';
import { colors } from '@/theme';
import { Icon, type IconName } from './Icon';
import { Glass, LIQUID_GLASS } from '@/components/Glass';

export function IconButton({
  icon,
  label,
  onPress,
  size = 24,
  color = colors.foreground,
  active,
  disabled,
  testID,
  style,
  glass,
  tint,
}: {
  icon: IconName;
  label: string;
  onPress: () => void;
  size?: number;
  color?: string;
  active?: boolean;
  disabled?: boolean;
  testID?: string;
  style?: StyleProp<ViewStyle>;
  /** A round glass button where there is Liquid Glass. */
  glass?: boolean;
  /** Colour of the glass: a prominent action. */
  tint?: string;
}) {
  const inGlass = glass && LIQUID_GLASS;
  const button = (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled, selected: active }}
      disabled={disabled}
      hitSlop={6}
      onPress={onPress}
      // The glass answers the touch itself, and fading inside it looks broken.
      style={({ pressed }) => [
        styles.button,
        (disabled || (pressed && !inGlass)) && styles.dimmed,
        style,
      ]}>
      <Icon name={icon} size={size} color={active ? colors.primary : color} />
    </Pressable>
  );
  return inGlass ? (
    <Glass interactive tint={tint} style={styles.circle}>
      {button}
    </Glass>
  ) : (
    button
  );
}

const styles = StyleSheet.create({
  button: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  circle: { borderRadius: 22 },
  dimmed: { opacity: 0.5 },
});
