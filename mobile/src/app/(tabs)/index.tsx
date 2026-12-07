import { StyleSheet, Text } from 'react-native';
import { useTranslation } from 'react-i18next';
import { Screen } from '@/components/Screen';
import { useAuthStore } from '@/stores/useAuthStore';
import { colors, typography } from '@/theme';

function greetingKey(hour: number) {
  if (hour < 12) return 'greetings.morning';
  if (hour < 18) return 'greetings.afternoon';
  return 'greetings.evening';
}

/** Placeholder until phase 3a (HomePage). */
export default function HomeScreen() {
  const { t } = useTranslation();
  const user = useAuthStore((s) => s.user);
  return (
    <Screen title={t(greetingKey(new Date().getHours()))}>
      {user ? (
        <Text testID="home-signed-in" style={styles.text}>
          {t('mobile.signedInAs', { name: user.fullName })}
        </Text>
      ) : null}
      <Text style={styles.muted}>{t('mobile.comingSoon')}</Text>
    </Screen>
  );
}

const styles = StyleSheet.create({
  text: { ...typography.body, color: colors.foreground },
  muted: { ...typography.body, color: colors.mutedForeground, marginTop: 8 },
});
