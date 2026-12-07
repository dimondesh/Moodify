import { useRef, useState } from 'react';
import {
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useTranslation } from 'react-i18next';
import { Button } from '@/components/Button';
import { TextField, type TextFieldHandle } from '@/components/TextField';
import { useAuthStore } from '@/stores/useAuthStore';
import { colors, spacing, typography } from '@/theme';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * Temporary email/password sign-in (POST /auth/login) until native Google and
 * Apple sign-in land in phase 4. Registration and password reset stay on the web.
 */
export default function LoginScreen() {
  const { t } = useTranslation();
  const loginWithPassword = useAuthStore((s) => s.loginWithPassword);
  const isSubmitting = useAuthStore((s) => s.isSubmitting);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const passwordRef = useRef<TextFieldHandle>(null);

  const submit = async () => {
    const trimmed = email.trim();
    if (!trimmed) return setError(t('auth.emailRequired'));
    if (!EMAIL_RE.test(trimmed)) return setError(t('auth.emailInvalid'));
    if (!password) return setError(t('auth.passwordRequired'));
    setError(null);
    try {
      await loginWithPassword(trimmed, password);
    } catch (e) {
      const response = (e as { response?: { status?: number } }).response;
      if (!response) setError(t('mobile.networkError'));
      else if (response.status === 403) setError(t('auth.verifyEmailPrompt'));
      else if (response.status === 400 || response.status === 401)
        setError(t('auth.errorInvalidCredentials'));
      else setError(t('auth.errorAuthFailed'));
    }
  };

  return (
    <SafeAreaView style={styles.safe}>
      <KeyboardAvoidingView
        style={styles.flex}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
          <View style={styles.header}>
            <Text style={styles.brand}>Moodify</Text>
            <Text style={styles.title}>{t('auth.loginWelcome')}</Text>
            <Text style={styles.subtitle}>{t('auth.loginSubtitle')}</Text>
          </View>

          <TextField
            testID="login-email"
            label={t('auth.emailLabel')}
            placeholder={t('auth.emailPlaceholder')}
            value={email}
            onChangeText={setEmail}
            autoCapitalize="none"
            autoComplete="email"
            autoCorrect={false}
            keyboardType="email-address"
            textContentType="username"
            returnKeyType="next"
            onSubmitEditing={() => passwordRef.current?.focus()}
          />
          <TextField
            ref={passwordRef}
            testID="login-password"
            label={t('auth.passwordLabel')}
            placeholder={t('auth.passwordPlaceholder')}
            value={password}
            onChangeText={setPassword}
            secureTextEntry
            autoComplete="current-password"
            textContentType="password"
            returnKeyType="go"
            onSubmitEditing={submit}
          />

          {error ? (
            <Text testID="login-error" accessibilityRole="alert" style={styles.error}>
              {error}
            </Text>
          ) : null}

          <Button
            testID="login-submit"
            title={t('auth.loginButton')}
            loading={isSubmitting}
            onPress={submit}
          />
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.background },
  flex: { flex: 1 },
  content: {
    flexGrow: 1,
    justifyContent: 'center',
    padding: spacing.xl,
    gap: spacing.lg,
  },
  header: { gap: spacing.sm, marginBottom: spacing.lg },
  brand: { ...typography.heading, color: colors.primary },
  title: { ...typography.title, color: colors.foreground },
  subtitle: { ...typography.body, color: colors.mutedForeground },
  error: { ...typography.caption, fontSize: 14, color: colors.destructive },
});
