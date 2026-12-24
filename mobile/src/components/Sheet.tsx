import type { ReactNode } from 'react';
import { Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { ImageVariant } from '@moodify/shared/types';
import { colors, radius, spacing, typography } from '@/theme';
import { Cover } from './Cover';
import { Icon, type IconName } from './Icon';

const ANDROID = Platform.OS === 'android';

/** What iOS sheets have built in: the grabber, and room for the system bar below. */
export function SheetGrabber() {
  return ANDROID ? <View pointerEvents="none" style={styles.grabber} /> : null;
}

export function useSheetBottomInset() {
  const { bottom } = useSafeAreaInsets();
  return ANDROID ? bottom : 0;
}

/** A sheet that fits its content. */
export function Sheet({ children }: { children: ReactNode }) {
  const bottom = useSheetBottomInset();
  return (
    <View style={[styles.sheet, { paddingBottom: spacing.sm + bottom }]}>
      <SheetGrabber />
      {children}
    </View>
  );
}

/**
 * The parts of every bottom sheet. `collapsable={false}` matters: with a
 * flattened wrapper react-native-screens takes a nested ScrollView for the
 * sheet's own and moves it.
 */
export function SheetHeader({
  images,
  title,
  subtitle,
}: {
  images?: ImageVariant[] | null;
  title: string;
  subtitle?: string;
}) {
  return (
    <View collapsable={false} style={styles.header}>
      <View style={styles.entity}>
        <Cover images={images} size={56} rounded={radius.sm} />
        <View style={styles.text}>
          <Text accessibilityRole="header" numberOfLines={1} style={styles.title}>
            {title}
          </Text>
          {subtitle ? (
            <Text numberOfLines={1} style={styles.subtitle}>
              {subtitle}
            </Text>
          ) : null}
        </View>
      </View>
    </View>
  );
}

export function SheetItem({
  icon,
  label,
  onPress,
  active,
  destructive,
  disabled,
  testID,
}: {
  icon: IconName;
  label: string;
  onPress: () => void;
  active?: boolean;
  destructive?: boolean;
  disabled?: boolean;
  testID?: string;
}) {
  const color = destructive
    ? colors.destructive
    : active
      ? colors.primary
      : colors.mutedForeground;
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [styles.item, (pressed || disabled) && styles.pressed]}>
      <Icon name={icon} size={22} color={color} />
      <Text numberOfLines={1} style={[styles.label, destructive && styles.destructive]}>
        {label}
      </Text>
    </Pressable>
  );
}

export const sheetStyles = StyleSheet.create({
  body: { paddingHorizontal: spacing.lg },
});

const styles = StyleSheet.create({
  // No flex: a sheet with `fitToContents` sizes itself to this.
  sheet: { paddingTop: spacing.xl },
  grabber: {
    position: 'absolute',
    top: 8,
    alignSelf: 'center',
    width: 36,
    height: 5,
    borderRadius: 3,
    backgroundColor: 'rgba(255,255,255,0.3)',
  },
  header: { paddingHorizontal: spacing.lg },
  entity: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    paddingBottom: spacing.md,
    marginBottom: spacing.xs,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.border,
  },
  text: { flex: 1, minWidth: 0 },
  title: { ...typography.body, fontWeight: '700', color: colors.foreground },
  subtitle: { ...typography.caption, color: colors.mutedForeground },
  item: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, minHeight: 48 },
  label: { ...typography.body, color: colors.foreground, flex: 1 },
  destructive: { color: colors.destructive },
  pressed: { opacity: 0.6 },
});
