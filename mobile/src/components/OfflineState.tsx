import { StyleSheet, Text, View } from 'react-native';
import { router } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { colors, spacing, typography } from '@/theme';
import { Button } from './Button';
import { Icon, icons } from './Icon';

/** What a page that needs the network shows instead (web: OfflinePage). */
export function OfflineState() {
  const { t } = useTranslation();
  return (
    <View testID="offline-state" style={styles.box}>
      <Icon name={icons.offline} size={64} color={colors.mutedForeground} />
      <Text accessibilityRole="header" style={styles.title}>
        {t('offline.heading')}
      </Text>
      <Text style={styles.message}>{t('offline.description')}</Text>
      <Button title={t('offline.goToLibrary')} onPress={() => router.navigate('/library')} />
    </View>
  );
}

const styles = StyleSheet.create({
  box: {
    flexGrow: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.md,
    padding: spacing.xxl,
  },
  title: { ...typography.title, color: colors.foreground, textAlign: 'center' },
  message: { ...typography.body, color: colors.mutedForeground, textAlign: 'center' },
});
