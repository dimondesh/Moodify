import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { useNetworkStore } from '@/offline/network';
import { colors, spacing, typography } from '@/theme';
import { Button } from './Button';
import { OfflineState } from './OfflineState';

export function LoadingState() {
  return (
    <View testID="loading" style={styles.box}>
      <ActivityIndicator color={colors.mutedForeground} />
    </View>
  );
}

/** Empty, not-found or error message; `onRetry` adds the button. */
export function MessageState({
  title,
  message,
  onRetry,
}: {
  title?: string;
  message: string;
  onRetry?: () => void;
}) {
  const { t } = useTranslation();
  const offline = useNetworkStore((s) => s.isOffline);
  // An error with "retry" while offline is the network's fault.
  if (offline && onRetry) return <OfflineState />;
  return (
    <View testID="message-state" style={styles.box}>
      {title ? <Text style={styles.title}>{title}</Text> : null}
      <Text style={styles.message}>{message}</Text>
      {onRetry ? <Button variant="secondary" title={t('mobile.retry')} onPress={onRetry} /> : null}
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
  title: { ...typography.heading, color: colors.foreground, textAlign: 'center' },
  message: { ...typography.body, color: colors.mutedForeground, textAlign: 'center' },
});
