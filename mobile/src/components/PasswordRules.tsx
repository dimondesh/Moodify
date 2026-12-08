import { StyleSheet, Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { Icon, icons } from '@/components/Icon';
import { PASSWORD_RULES } from '@/lib/password';
import { colors, spacing, typography } from '@/theme';

/** Checklist under a new password. */
export function PasswordRules({ password }: { password: string }) {
  const { t } = useTranslation();
  return (
    <View style={styles.rules}>
      {PASSWORD_RULES.map((rule) => {
        const ok = rule.test(password);
        return (
          <View key={rule.key} style={styles.rule}>
            <Icon
              name={ok ? icons.check : icons.close}
              size={14}
              color={ok ? '#22c55e' : colors.mutedForeground}
            />
            <Text style={[styles.text, ok && styles.ok]}>{t(rule.key)}</Text>
          </View>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  rules: { gap: spacing.sm },
  rule: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  text: { ...typography.caption, color: colors.mutedForeground, flexShrink: 1 },
  ok: { color: colors.foreground },
});
