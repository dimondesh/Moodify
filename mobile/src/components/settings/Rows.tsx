/** Building blocks of the settings page (web: SettingsSection / SettingsRow). */
import { useState, type ReactNode } from 'react';
import { Pressable, StyleSheet, Switch, Text, View } from 'react-native';
import { colors, radius, spacing, typography } from '@/theme';
import { Icon, icons } from '../Icon';

export function Section({ title, children }: { title?: string; children: ReactNode }) {
  return (
    <View style={styles.section}>
      {title ? (
        <Text accessibilityRole="header" style={styles.title}>
          {title}
        </Text>
      ) : null}
      <View style={styles.card}>{children}</View>
    </View>
  );
}

export function Row({
  label,
  description,
  right,
  onPress,
  disabled,
  testID,
}: {
  label: string;
  description?: string;
  right?: ReactNode;
  onPress?: () => void;
  disabled?: boolean;
  testID?: string;
}) {
  const content = (
    <>
      <View style={styles.text}>
        <Text style={styles.label}>{label}</Text>
        {description ? <Text style={styles.description}>{description}</Text> : null}
      </View>
      {right}
    </>
  );
  if (!onPress) {
    return <View style={[styles.row, disabled && styles.disabled]}>{content}</View>;
  }
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [styles.row, (pressed || disabled) && styles.disabled]}>
      {content}
    </Pressable>
  );
}

export function SwitchRow({
  label,
  description,
  value,
  onChange,
  testID,
}: {
  label: string;
  description?: string;
  value: boolean;
  onChange: (value: boolean) => void;
  testID: string;
}) {
  return (
    <Row
      label={label}
      description={description}
      right={
        <Switch
          testID={testID}
          accessibilityLabel={label}
          value={value}
          onValueChange={onChange}
          trackColor={{ true: colors.primary, false: colors.secondary }}
          thumbColor="#fff"
        />
      }
    />
  );
}

/** One of a few values: the row unfolds into the choices. */
export function SelectRow<T extends string>({
  label,
  description,
  value,
  options,
  onChange,
  disabled,
  testID,
}: {
  label: string;
  description?: string;
  value: T;
  options: { value: T; label: string }[];
  onChange: (value: T) => void;
  disabled?: boolean;
  testID: string;
}) {
  const [open, setOpen] = useState(false);
  const expanded = open && !disabled;
  return (
    <View>
      <Row
        testID={testID}
        label={label}
        description={description}
        disabled={disabled}
        onPress={() => setOpen(!open)}
        right={
          <Text numberOfLines={1} style={styles.value}>
            {options.find((o) => o.value === value)?.label}
          </Text>
        }
      />
      {expanded
        ? options.map((option) => (
            <Pressable
              key={option.value}
              testID={`${testID}-${option.value}`}
              accessibilityRole="radio"
              accessibilityState={{ checked: option.value === value }}
              onPress={() => {
                setOpen(false);
                if (option.value !== value) onChange(option.value);
              }}
              style={({ pressed }) => [styles.option, pressed && styles.disabled]}>
              <Text style={styles.label}>{option.label}</Text>
              {option.value === value ? (
                <Icon name={icons.check} size={18} color={colors.primary} />
              ) : null}
            </Pressable>
          ))
        : null}
    </View>
  );
}

const styles = StyleSheet.create({
  section: { gap: spacing.sm },
  title: { ...typography.heading, fontSize: 17, color: colors.foreground },
  card: { borderRadius: radius.xl, backgroundColor: colors.card, paddingHorizontal: spacing.lg },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    minHeight: 52,
    paddingVertical: spacing.md,
  },
  text: { flex: 1, gap: 2 },
  label: { ...typography.body, color: colors.foreground },
  description: { ...typography.caption, color: colors.mutedForeground },
  value: { ...typography.body, color: colors.mutedForeground, maxWidth: 160 },
  option: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    minHeight: 44,
    paddingLeft: spacing.lg,
  },
  disabled: { opacity: 0.5 },
});
