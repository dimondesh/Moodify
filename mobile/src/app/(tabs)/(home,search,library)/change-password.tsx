import { useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { Redirect } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { Button } from '@/components/Button';
import { Icon, icons } from '@/components/Icon';
import { IconButton } from '@/components/IconButton';
import { StackHeader } from '@/components/StackHeader';
import { TextField } from '@/components/TextField';
import { changePassword } from '@/lib/account';
import { useAuthStore } from '@/stores/useAuthStore';
import { toast } from '@/stores/useToastStore';
import { colors, spacing, typography } from '@/theme';

/** The server's rules (web: ChangePasswordPage). */
const RULES = [
  { key: 'auth.ruleLength', test: (p: string) => p.length >= 8 },
  { key: 'auth.ruleUppercase', test: (p: string) => /[A-ZА-ЯЁІЇЄ]/.test(p) },
  { key: 'auth.ruleNumber', test: (p: string) => /[0-9]/.test(p) },
];

export default function ChangePasswordScreen() {
  const { t } = useTranslation();
  const user = useAuthStore((s) => s.user);
  const [oldPassword, setOldPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [visible, setVisible] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  if (user && user.hasPassword === false) return <Redirect href="/settings" />;

  const valid = RULES.every((rule) => rule.test(newPassword));

  const submit = async () => {
    setError('');
    if (newPassword !== confirmPassword) {
      setError(t('settings.passwordsMismatch'));
      return;
    }
    setSaving(true);
    try {
      await changePassword(oldPassword, newPassword);
      toast.show(t('settings.passwordChangedRelogin'));
      await useAuthStore.getState().logout();
    } catch (e) {
      setSaving(false);
      const response = (e as { response?: { status?: number; data?: { error?: string } } })
        .response;
      const message = response?.data?.error?.toLowerCase() ?? '';
      if (response?.status === 401 || message.includes('incorrect')) {
        setError(t('settings.wrongCurrentPassword'));
      } else if (message.includes('requirements')) {
        setError(t('auth.passwordRulesHint'));
      } else {
        toast.error(t('settings.passwordChangeFailed'));
      }
    }
  };

  const field = (
    testID: string,
    label: string,
    value: string,
    onChange: (value: string) => void,
    current?: boolean,
  ) => (
    <TextField
      testID={testID}
      label={label}
      value={value}
      onChangeText={(next) => {
        onChange(next);
        setError('');
      }}
      secureTextEntry={!visible}
      autoCapitalize="none"
      autoCorrect={false}
      textContentType={current ? 'password' : 'newPassword'}
    />
  );

  return (
    <View style={styles.screen}>
      <StackHeader title={t('changePassword.title')} />
      <ScrollView
        contentContainerStyle={styles.content}
        keyboardShouldPersistTaps="handled"
        automaticallyAdjustKeyboardInsets>
        <View style={styles.intro}>
          <Text style={styles.hint}>{t('changePassword.hint')}</Text>
          <IconButton
            testID="toggle-password"
            icon={visible ? icons.eyeOff : icons.eye}
            label={t('auth.passwordLabel')}
            active={visible}
            onPress={() => setVisible(!visible)}
          />
        </View>
        {field('old-password', t('settings.oldPassword'), oldPassword, setOldPassword, true)}
        {field('new-password', t('settings.newPassword'), newPassword, setNewPassword)}
        {field('confirm-password', t('settings.confirmPassword'), confirmPassword, setConfirmPassword)}
        <View style={styles.rules}>
          {RULES.map((rule) => {
            const ok = rule.test(newPassword);
            return (
              <View key={rule.key} style={styles.rule}>
                <Icon
                  name={ok ? icons.check : icons.close}
                  size={14}
                  color={ok ? '#22c55e' : colors.mutedForeground}
                />
                <Text style={[styles.hint, ok && styles.ok]}>{t(rule.key)}</Text>
              </View>
            );
          })}
        </View>
        {error ? <Text style={styles.error}>{error}</Text> : null}
        <Button
          testID="update-password"
          title={t('settings.updatePasswordButton')}
          loading={saving}
          disabled={!valid || !oldPassword || !confirmPassword}
          onPress={() => void submit()}
        />
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  content: { padding: spacing.lg, paddingBottom: spacing.xxl, gap: spacing.lg },
  intro: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  hint: { ...typography.caption, color: colors.mutedForeground, flexShrink: 1 },
  rules: { gap: spacing.sm },
  rule: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  ok: { color: colors.foreground },
  error: { ...typography.caption, color: colors.destructive },
});
