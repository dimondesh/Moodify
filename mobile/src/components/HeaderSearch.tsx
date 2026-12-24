import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import Animated, {
  Easing,
  interpolate,
  interpolateColor,
  useAnimatedStyle,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';
import { colors, radius, spacing, typography } from '@/theme';
import { useBackButton } from '@/hooks/useBackButton';
import { ClearButton } from './ClearButton';
import { Icon, icons } from './Icon';
import { Glass, LIQUID_GLASS, glassStyles } from '@/components/Glass';

/** The icon button the field grows out of. */
const BUTTON = 44;
const TIMING = { duration: 320, easing: Easing.bezier(0.2, 0.8, 0.2, 1) };

/**
 * The search button stretching leftwards into a field over the title row, the
 * magnifier riding its left edge; "Cancel" fades in. Cancel plays it backwards
 * and then calls onClosed. The caller hides its button while progress > 0.
 */
export function HeaderSearch({
  origin,
  progress,
  value,
  onChangeText,
  onClosed,
}: {
  /** Left edge of the search button inside the title row. */
  origin: number;
  /** 0 = the button, 1 = the open field; the row under it fades by it. */
  progress: SharedValue<number>;
  value: string;
  onChangeText: (text: string) => void;
  onClosed: () => void;
}) {
  const { t } = useTranslation();
  const [rowWidth, setRowWidth] = useState(0);
  const [cancelWidth, setCancelWidth] = useState(0);
  const ready = rowWidth > 0 && cancelWidth > 0;

  useEffect(() => {
    if (ready) progress.set(withTiming(1, TIMING));
  }, [ready, progress]);

  const close = () => {
    progress.set(
      withTiming(0, TIMING, (finished) => {
        if (finished) scheduleOnRN(onClosed);
      }),
    );
  };

  useBackButton(true, close);

  const field = useAnimatedStyle(() => ({
    left: interpolate(progress.get(), [0, 1], [origin, 0]),
    right: interpolate(
      progress.get(),
      [0, 1],
      [rowWidth - origin - BUTTON, cancelWidth + spacing.md],
    ),
    // With glass the field's own surface is the glass under its content.
    backgroundColor: LIQUID_GLASS
      ? 'transparent'
      : interpolateColor(progress.get(), [0, 1], ['transparent', colors.card]),
  }));
  // 24 pt in the button, 18 pt in the field.
  const glyph = useAnimatedStyle(() => ({
    transform: [{ scale: interpolate(progress.get(), [0, 1], [24 / 18, 1]) }],
  }));
  const text = useAnimatedStyle(() => ({
    opacity: interpolate(progress.get(), [0.4, 1], [0, 1], 'clamp'),
  }));
  const cancel = useAnimatedStyle(() => ({ opacity: progress.get() }));

  return (
    <View style={styles.row} onLayout={(e) => setRowWidth(e.nativeEvent.layout.width)}>
      <Animated.View style={[styles.field, ready ? field : styles.hidden]}>
        {LIQUID_GLASS && ready ? (
          <Glass style={[StyleSheet.absoluteFill, glassStyles.capsule]} />
        ) : null}
        <Animated.View style={glyph}>
          <Icon name={icons.search} size={18} color={colors.foreground} />
        </Animated.View>
        <Animated.View style={[styles.inputSlot, text]}>
          <TextInput
            testID="library-search-input"
            autoFocus
            value={value}
            onChangeText={onChangeText}
            placeholder={t('topbar.searchPlaceholder')}
            placeholderTextColor={colors.mutedForeground}
            selectionColor={colors.primary}
            autoCorrect={false}
            returnKeyType="search"
            clearButtonMode="while-editing"
            style={styles.input}
          />
        </Animated.View>
        <ClearButton value={value} onClear={() => onChangeText('')} />
      </Animated.View>
      <Animated.View
        onLayout={(e) => setCancelWidth(e.nativeEvent.layout.width)}
        style={[styles.cancelSlot, ready ? cancel : styles.hidden]}>
        <Pressable
          testID="library-search-cancel"
          accessibilityRole="button"
          hitSlop={12}
          onPress={close}
          style={({ pressed }) => pressed && styles.pressed}>
          <Text style={styles.cancel}>{t('mobile.cancel')}</Text>
        </Pressable>
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  row: { ...StyleSheet.absoluteFill },
  hidden: { opacity: 0 },
  // Overhangs the 34 pt row instead of growing the header.
  field: {
    position: 'absolute',
    top: -2,
    bottom: -2,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    // Centers the 18 pt magnifier in the 44 pt button it starts as.
    paddingLeft: (BUTTON - 18) / 2,
    paddingRight: spacing.sm,
    borderRadius: radius.full,
    overflow: 'hidden',
  },
  inputSlot: { flex: 1, alignSelf: 'stretch' },
  input: { flex: 1, padding: 0, fontSize: 16, color: colors.foreground },
  cancelSlot: { position: 'absolute', right: 0, top: 0, bottom: 0, justifyContent: 'center' },
  cancel: { ...typography.body, color: colors.foreground },
  pressed: { opacity: 0.6 },
});
