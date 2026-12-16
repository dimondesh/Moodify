import { Pressable, ScrollView, StyleSheet, Text } from 'react-native';
import { colors, spacing, typography } from '@/theme';
import { Glass, glassStyles } from '@/components/Glass';

/** One row of filter chips; tapping the selected one clears it (web: HubChips). */
export function HubChips({
  testID,
  label,
  allLabel,
  chips,
  selected,
  onSelect,
}: {
  testID: string;
  /** Visible name of the facet. */
  label?: string;
  allLabel: string;
  chips: { value: string; label: string; disabled: boolean }[];
  selected: string | null;
  onSelect: (value: string | null) => void;
}) {
  if (!chips.length) return null;
  const items = [{ value: null, label: allLabel, disabled: false }, ...chips];

  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      contentContainerStyle={styles.row}>
      {label ? <Text style={styles.label}>{label}</Text> : null}
      {items.map((chip) => {
        const active = chip.value === selected;
        // The chosen chip stays pressable even if it has become empty.
        const disabled = chip.disabled && !active;
        return (
          <Glass
            key={chip.value ?? ''}
            interactive
            tint={active ? colors.foreground : undefined}
            style={glassStyles.capsule}
            flat={[styles.flat, active && styles.active]}>
          <Pressable
            testID={`${testID}-${chip.value ?? 'all'}`}
            accessibilityRole="button"
            accessibilityState={{ selected: active, disabled }}
            disabled={disabled}
            hitSlop={6}
            onPress={() => onSelect(active ? null : chip.value)}
            style={[styles.chip, disabled && styles.disabled]}>
            <Text style={[styles.text, active && styles.activeText]}>{chip.label}</Text>
          </Pressable>
          </Glass>
        );
      })}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  row: { alignItems: 'center', gap: spacing.sm, paddingHorizontal: spacing.lg },
  label: { ...typography.label, color: colors.foreground },
  chip: {
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
  },
  flat: { backgroundColor: 'rgba(0,0,0,0.3)' },
  active: { backgroundColor: colors.foreground },
  disabled: { opacity: 0.4 },
  text: { ...typography.label, color: colors.foreground },
  activeText: { color: '#000' },
});
