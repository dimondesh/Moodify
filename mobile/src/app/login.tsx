import { useEffect, useState, type ReactNode } from 'react';
import {
  BackHandler,
  KeyboardAvoidingView,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Image } from 'expo-image';
import { useTranslation } from 'react-i18next';
import {
  checkAuthEmail,
  forgotPassword,
  registerAccount,
  resendVerificationEmail,
  resetPasswordWithToken,
  verifyResetCode,
} from '@moodify/shared/api/auth';
import { Button } from '@/components/Button';
import { icons } from '@/components/Icon';
import { IconButton } from '@/components/IconButton';
import { PasswordRules } from '@/components/PasswordRules';
import { UpdateBanner } from '@/components/UpdateBanner';
import { TextField } from '@/components/TextField';
import { isGoogleConfigured } from '@/lib/google';
import { isStrongPassword } from '@/lib/password';
import { useAuthStore } from '@/stores/useAuthStore';
import { toast } from '@/stores/useToastStore';
import { colors, spacing, typography } from '@/theme';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const RESEND_SECONDS = 60;

type Mode = 'login' | 'register';
type Step =
  | 'email'
  | 'login_password'
  | 'signup_password'
  | 'signup_name'
  | 'verify_code'
  | 'reset_verify_code'
  | 'reset_new_password';

const EMPTY = { password: '', fullName: '', code: '', newPassword: '', confirmPassword: '' };

function responseOf(error: unknown) {
  return (
    error as {
      response?: { status?: number; data?: { code?: string; retryAfterSeconds?: number } };
    }
  ).response;
}

/** Sign-in and registration with the web's steps (AuthPage), as one screen. */
export default function LoginScreen() {
  const { t } = useTranslation();
  const [mode, setMode] = useState<Mode>('login');
  const [step, setStep] = useState<Step>('email');
  const [email, setEmail] = useState('');
  const [form, setForm] = useState(EMPTY);
  const [error, setError] = useState('');
  /** The email step's "no such account" / "already taken", with a link to the other mode. */
  const [offer, setOffer] = useState<Mode | null>(null);
  const [busy, setBusy] = useState(false);
  const [visible, setVisible] = useState(false);
  const [resetToken, setResetToken] = useState('');
  /** Seconds until the code on screen can be sent again. */
  const [wait, setWait] = useState(0);

  useEffect(() => {
    if (wait <= 0) return;
    const timer = setTimeout(() => setWait(wait - 1), 1000);
    return () => clearTimeout(timer);
  }, [wait]);

  const clearError = () => {
    setError('');
    setOffer(null);
  };

  const go = (next: Step) => {
    clearError();
    setForm((f) => ({ ...f, code: '', newPassword: '', confirmPassword: '' }));
    setStep(next);
  };

  const switchMode = (next: Mode) => {
    setMode(next);
    setForm(EMPTY);
    setWait(0);
    go('email');
  };

  const back = () => {
    if (step === 'signup_name') go('signup_password');
    else if (step === 'verify_code') go(mode === 'register' ? 'email' : 'login_password');
    else if (step === 'reset_verify_code') go('login_password');
    else if (step === 'reset_new_password') go('reset_verify_code');
    else go('email');
  };

  // Android's back button walks the steps instead of leaving the app.
  useEffect(() => {
    if (step === 'email') return;
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      back();
      return true;
    });
    return () => subscription.remove();
  });

  const edit = (key: keyof typeof EMPTY) => (value: string) => {
    setForm((f) => ({ ...f, [key]: value }));
    clearError();
  };

  /** Runs one request; no response at all is reported the same way everywhere. */
  const run = async (
    request: () => Promise<void>,
    onError: (response: NonNullable<ReturnType<typeof responseOf>>) => void,
  ) => {
    if (busy) return;
    setBusy(true);
    clearError();
    try {
      await request();
    } catch (e) {
      const response = responseOf(e);
      if (response) onError(response);
      else setError(t('mobile.networkError'));
    } finally {
      setBusy(false);
    }
  };

  /** Errors of requests that send an email: the server limits them to one a minute. */
  const mailError = (fallback: string) => (response: NonNullable<ReturnType<typeof responseOf>>) => {
    if (response.status === 429) {
      const seconds = response.data?.retryAfterSeconds ?? RESEND_SECONDS;
      setWait(seconds);
      toast.error(t('auth.rateLimitWait', { seconds }));
    } else {
      toast.error(t(fallback));
    }
  };

  /** A refused password or code: wrong, or too many attempts. */
  const attemptError = (
    response: NonNullable<ReturnType<typeof responseOf>>,
    wrong = 'auth.codeInvalid',
  ) =>
    setError(t(response.status === 429 ? 'auth.tooManyAttempts' : wrong));

  const submitEmail = () => {
    const value = email.trim();
    if (!value) return setError(t('auth.emailRequired'));
    if (!EMAIL_RE.test(value)) return setError(t('auth.emailInvalid'));
    void run(
      async () => {
        const { exists, needsVerification } = await checkAuthEmail(value);
        if (mode === 'login') {
          if (exists) go('login_password');
          else setOffer('register');
        } else if (exists && needsVerification) go('verify_code');
        else if (exists) setOffer('login');
        else go('signup_password');
      },
      () => toast.error(t('auth.checkEmailError')),
    );
  };

  const submitGoogle = async () => {
    if (!isGoogleConfigured) return toast.error(t('auth.googleNotConfigured'));
    if (busy) return;
    setBusy(true);
    clearError();
    try {
      if (await useAuthStore.getState().loginWithGoogle()) toast.show(t('auth.loginSuccess'));
    } catch (e) {
      const code = responseOf(e)?.data?.code;
      toast.error(
        t(
          code === 'ACCOUNT_EXISTS_PASSWORD'
            ? 'auth.googleAccountExistsUsePassword'
            : code === 'ACCOUNT_BLOCKED'
              ? 'auth.accountRestricted'
              : 'auth.googleSignInFailed',
        ),
      );
    } finally {
      setBusy(false);
    }
  };

  const submitPassword = () => {
    if (!form.password) return setError(t('auth.passwordRequired'));
    void run(
      async () => {
        await useAuthStore.getState().loginWithPassword(email.trim(), form.password);
        toast.show(t('auth.loginSuccess'));
      },
      (response) => {
        if (response.data?.code === 'EMAIL_NOT_VERIFIED') {
          toast.error(t('auth.verifyEmailPrompt'));
          go('verify_code');
        } else if (response.data?.code === 'ACCOUNT_BLOCKED') {
          setError(t('auth.accountRestricted'));
        } else {
          attemptError(response, 'auth.errorInvalidCredentials');
        }
      },
    );
  };

  const sendResetCode = () =>
    run(async () => {
      await forgotPassword(email.trim());
      setWait(RESEND_SECONDS);
      if (step !== 'reset_verify_code') go('reset_verify_code');
    }, mailError('auth.errorResetFailed'));

  const resendCode = () =>
    run(async () => {
      await resendVerificationEmail(email.trim());
      setWait(RESEND_SECONDS);
      toast.show(t('auth.verificationCodeSent'));
    }, mailError('auth.resendCodeFailed'));

  const submitName = () => {
    if (!form.fullName.trim()) return setError(t('auth.nameRequired'));
    void run(async () => {
      await registerAccount(email.trim(), form.password, form.fullName);
      toast.show(t('auth.verificationCodeSent'));
      go('verify_code');
    }, mailError('auth.errorAuthFailed'));
  };

  const submitVerifyCode = () => {
    if (form.code.length < 6) return;
    void run(
      async () => {
        await useAuthStore.getState().verifyEmailCode(email.trim(), form.code);
        toast.show(t('auth.loginSuccess'));
      },
      (response) => attemptError(response),
    );
  };

  const submitResetCode = () => {
    if (form.code.length < 6) return;
    void run(
      async () => {
        const { resetToken: token } = await verifyResetCode(email.trim(), form.code);
        setResetToken(token);
        go('reset_new_password');
      },
      (response) => attemptError(response),
    );
  };

  const submitNewPassword = () => {
    if (form.newPassword !== form.confirmPassword) return setError(t('auth.passwordsDoNotMatch'));
    if (!isStrongPassword(form.newPassword)) return setError(t('auth.passwordRulesHint'));
    void run(
      async () => {
        await resetPasswordWithToken(resetToken, form.newPassword);
        toast.show(t('auth.passwordUpdated'));
        setForm(EMPTY);
        go('login_password');
      },
      () => toast.error(t('auth.resetPasswordFailed')),
    );
  };

  const title: Record<Step, string> = {
    email: t(mode === 'login' ? 'auth.loginWelcome' : 'auth.registerWelcome'),
    login_password: t('auth.loginTitle'),
    signup_password: t('auth.createPasswordTitle'),
    signup_name: t('auth.whatsYourName'),
    verify_code: t('auth.verifyCodeTitle'),
    reset_verify_code: t('auth.resetVerifyCodeTitle'),
    reset_new_password: t('auth.resetNewPasswordTitle'),
  };

  const errorText = error ? (
    <Text testID="login-error" accessibilityRole="alert" style={styles.error}>
      {error}
    </Text>
  ) : null;

  const passwordField = (
    key: 'password' | 'newPassword' | 'confirmPassword',
    label: string,
    onSubmit: () => void,
  ) => (
    <View>
      <TextField
        testID={`login-${key}`}
        label={label}
        value={form[key]}
        onChangeText={edit(key)}
        secureTextEntry={!visible}
        autoFocus={key !== 'confirmPassword'}
        autoCapitalize="none"
        autoCorrect={false}
        autoComplete={mode === 'login' && key === 'password' ? 'current-password' : 'new-password'}
        textContentType={mode === 'login' && key === 'password' ? 'password' : 'newPassword'}
        returnKeyType="go"
        onSubmitEditing={onSubmit}
        style={styles.passwordInput}
      />
      <View style={styles.eye}>
        <IconButton
          icon={visible ? icons.eyeOff : icons.eye}
          label={t('auth.passwordLabel')}
          onPress={() => setVisible(!visible)}
        />
      </View>
    </View>
  );

  const codeStep = (hint: string, submit: () => void, submitTitle: string, resend: () => void) => (
    <>
      <Text style={styles.hint}>{hint}</Text>
      <TextField
        testID="login-code"
        label={t('auth.verifyCodeLabel')}
        value={form.code}
        onChangeText={(value) => edit('code')(value.replace(/\D/g, ''))}
        autoFocus
        keyboardType="number-pad"
        textContentType="oneTimeCode"
        autoComplete="one-time-code"
        maxLength={6}
        style={styles.codeInput}
      />
      {errorText}
      <Button
        testID="login-submit"
        title={submitTitle}
        loading={busy}
        disabled={form.code.length < 6}
        onPress={submit}
      />
      <Link
        disabled={busy || wait > 0}
        title={wait > 0 ? t('auth.resendInSeconds', { seconds: wait }) : t('auth.resendCode')}
        onPress={resend}
      />
    </>
  );

  let body: ReactNode;
  if (step === 'email') {
    body = (
      <>
        <TextField
          testID="login-email"
          label={t('auth.emailLabel')}
          placeholder={t('auth.emailPlaceholder')}
          value={email}
          onChangeText={(value) => {
            setEmail(value);
            clearError();
          }}
          autoCapitalize="none"
          autoComplete="email"
          autoCorrect={false}
          keyboardType="email-address"
          textContentType="username"
          returnKeyType="go"
          onSubmitEditing={submitEmail}
        />
        {errorText}
        {offer ? (
          <View accessibilityRole="alert">
            <Text style={styles.error}>
              {t(offer === 'register' ? 'auth.errorUserNotFound' : 'auth.errorEmailInUse')}
            </Text>
            <Link
              align="flex-start"
              title={t(
                offer === 'register' ? 'auth.linkCreateAccount' : 'auth.linkLoginInstead',
              )}
              onPress={() => switchMode(offer)}
            />
          </View>
        ) : null}
        <Button
          testID="login-submit"
          title={t('common.continue')}
          loading={busy}
          onPress={submitEmail}
        />
        <View style={styles.divider}>
          <View style={styles.line} />
          <Text style={styles.or}>{t('auth.or')}</Text>
          <View style={styles.line} />
        </View>
        <Button
          testID="login-google"
          variant="outline"
          title={t('auth.continueWithGoogle')}
          icon={
            <Image source={require('../../assets/images/google.svg')} style={styles.googleIcon} />
          }
          disabled={busy}
          onPress={() => void submitGoogle()}
        />
        <View style={styles.switch}>
          <Text style={styles.hint}>
            {t(mode === 'login' ? 'auth.noAccount' : 'auth.haveAccount')}
          </Text>
          <Link
            testID="login-switch"
            title={t(mode === 'login' ? 'auth.signUp' : 'auth.signIn')}
            onPress={() => switchMode(mode === 'login' ? 'register' : 'login')}
          />
        </View>
      </>
    );
  } else if (step === 'login_password') {
    body = (
      <>
        {passwordField('password', t('auth.passwordLabel'), submitPassword)}
        {errorText}
        <Link
          align="flex-end"
          title={t('auth.forgotPassword')}
          disabled={busy}
          onPress={() => void sendResetCode()}
        />
        <Button
          testID="login-submit"
          title={t('auth.loginButton')}
          loading={busy}
          onPress={submitPassword}
        />
      </>
    );
  } else if (step === 'signup_password') {
    const next = () => {
      if (isStrongPassword(form.password)) go('signup_name');
    };
    body = (
      <>
        {passwordField('password', t('auth.passwordLabel'), next)}
        <PasswordRules password={form.password} />
        <Button
          testID="login-submit"
          title={t('common.next')}
          disabled={!isStrongPassword(form.password)}
          onPress={next}
        />
      </>
    );
  } else if (step === 'signup_name') {
    body = (
      <>
        <TextField
          testID="login-name"
          label={t('auth.fullNameLabel')}
          placeholder={t('auth.namePlaceholder')}
          value={form.fullName}
          onChangeText={edit('fullName')}
          autoFocus
          autoComplete="name"
          textContentType="name"
          returnKeyType="go"
          onSubmitEditing={submitName}
        />
        {errorText}
        <Button
          testID="login-submit"
          title={t('auth.createAccount')}
          loading={busy}
          disabled={!form.fullName.trim()}
          onPress={submitName}
        />
      </>
    );
  } else if (step === 'verify_code') {
    body = codeStep(
      t('auth.verifyCodeHint'),
      submitVerifyCode,
      t('auth.verifyCodeSubmit'),
      () => void resendCode(),
    );
  } else if (step === 'reset_verify_code') {
    body = codeStep(
      t('auth.resetVerifyCodeHint'),
      submitResetCode,
      t('auth.resetVerifyCodeContinue'),
      () => void sendResetCode(),
    );
  } else {
    body = (
      <>
        <Text style={styles.hint}>{t('auth.resetNewPasswordHint')}</Text>
        {passwordField('newPassword', t('auth.newPasswordLabel'), submitNewPassword)}
        {passwordField('confirmPassword', t('auth.confirmPasswordLabel'), submitNewPassword)}
        {errorText}
        <Button
          testID="login-submit"
          title={t('auth.saveNewPassword')}
          loading={busy}
          onPress={submitNewPassword}
        />
      </>
    );
  }

  return (
    <SafeAreaView style={styles.safe}>
      <KeyboardAvoidingView style={styles.flex} behavior="padding">
        <View style={styles.topBar}>
          {step !== 'email' ? (
            <IconButton testID="login-back" icon={icons.back} label={t('mobile.back')} onPress={back} />
          ) : null}
        </View>
        <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
          <Image
            source={require('../../assets/images/Moodify-transparent.svg')}
            tintColor={colors.foreground}
            style={styles.logo}
          />
          <View style={styles.header}>
            <Text style={styles.title}>{title[step]}</Text>
            {step === 'signup_name' ? (
              <Text style={styles.hint}>{t('auth.nameSubtitle')}</Text>
            ) : step !== 'email' ? (
              <Text style={styles.hint}>{email.trim()}</Text>
            ) : null}
          </View>
          {/* Keyed so every step gets fresh inputs (and their autofocus). */}
          <View key={step} style={styles.form}>
            {body}
          </View>
        </ScrollView>
        <View style={styles.update}>
          <UpdateBanner />
        </View>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

function Link({
  title,
  onPress,
  disabled,
  align = 'center',
  testID,
}: {
  title: string;
  onPress: () => void;
  disabled?: boolean;
  align?: 'center' | 'flex-start' | 'flex-end';
  testID?: string;
}) {
  return (
    <Pressable
      testID={testID}
      accessibilityRole="link"
      disabled={disabled}
      onPress={onPress}
      hitSlop={spacing.sm}
      style={{ alignSelf: align, opacity: disabled ? 0.5 : 1 }}>
      <Text style={styles.link}>{title}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.background },
  flex: { flex: 1 },
  topBar: { height: 44, paddingHorizontal: spacing.sm, alignItems: 'flex-start' },
  content: {
    flexGrow: 1,
    justifyContent: 'center',
    paddingHorizontal: spacing.xl,
    paddingTop: spacing.md,
    // As tall as the top bar: the form is centred on the screen, not under the bar.
    paddingBottom: 44 + spacing.md,
  },
  update: { paddingHorizontal: spacing.xl, paddingBottom: spacing.md },
  logo: { width: 48, height: 48, alignSelf: 'center', marginBottom: spacing.xl },
  header: { alignItems: 'center', gap: spacing.sm, marginBottom: spacing.xl },
  title: { ...typography.title, color: colors.foreground, textAlign: 'center' },
  hint: { ...typography.label, fontWeight: '400', color: colors.mutedForeground, textAlign: 'center' },
  form: { gap: spacing.lg },
  passwordInput: { paddingRight: 56 },
  codeInput: { textAlign: 'center', fontSize: 24, letterSpacing: 10 },
  eye: { position: 'absolute', right: spacing.xs, bottom: 0, height: 48, justifyContent: 'center' },
  error: { ...typography.label, fontWeight: '400', color: colors.destructive },
  link: { ...typography.label, color: colors.primary },
  divider: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  line: { flex: 1, height: 1, backgroundColor: colors.border },
  or: { ...typography.caption, color: colors.mutedForeground, textTransform: 'uppercase' },
  googleIcon: { width: 20, height: 20 },
  switch: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'center',
    gap: spacing.xs,
    marginTop: spacing.sm,
  },
});
