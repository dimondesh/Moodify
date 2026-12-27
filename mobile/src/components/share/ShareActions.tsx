import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Icon, type IconName } from '@/components/Icon';
import { colors, radius, spacing, typography } from '@/theme';

export interface ShareAction {
  key: string;
  icon: IconName;
  label: string;
  onPress: () => void;
  busy?: boolean;
  disabled?: boolean;
  /** Fill of the circle. */
  background?: string;
}

/** The round buttons at the bottom of the share sheet. */
export function ShareActions({ actions }: { actions: ShareAction[] }) {
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      contentContainerStyle={styles.row}>
      {actions.map((action) => {
        const disabled = action.disabled || action.busy;
        return (
          <Pressable
            key={action.key}
            testID={`share-${action.key}`}
            accessibilityRole="button"
            accessibilityState={{ disabled, busy: action.busy }}
            disabled={disabled}
            onPress={action.onPress}
            style={({ pressed }) => [
              styles.action,
              (pressed || action.disabled) && styles.dimmed,
            ]}>
            <View
              style={[
                styles.circle,
                action.background
                  ? { experimental_backgroundImage: action.background }
                  : null,
              ]}>
              {action.busy ? (
                <ActivityIndicator color={colors.foreground} />
              ) : (
                <Icon name={action.icon} size={24} />
              )}
            </View>
            <Text numberOfLines={2} style={styles.label}>
              {action.label}
            </Text>
          </Pressable>
        );
      })}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  row: { flexGrow: 1, paddingHorizontal: spacing.lg, gap: spacing.md },
  action: { width: 76, alignItems: 'center', gap: spacing.xs },
  circle: {
    width: 56,
    height: 56,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.full,
    backgroundColor: 'rgba(255,255,255,0.12)',
    overflow: 'hidden',
  },
  label: { ...typography.caption, fontSize: 12, color: colors.foreground, textAlign: 'center' },
  dimmed: { opacity: 0.5 },
});
