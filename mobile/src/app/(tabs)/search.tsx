import { StyleSheet, Text } from 'react-native';
import { useTranslation } from 'react-i18next';
import { Screen } from '@/components/Screen';
import { colors, typography } from '@/theme';

/** Placeholder until phase 3a (SearchPage). */
export default function SearchScreen() {
  const { t } = useTranslation();
  return (
    <Screen title={t('bottomNav.search')}>
      <Text style={styles.muted}>{t('mobile.comingSoon')}</Text>
    </Screen>
  );
}

const styles = StyleSheet.create({
  muted: { ...typography.body, color: colors.mutedForeground },
});
