import { StyleSheet, Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { Button } from '@/components/Button';
import { installUpdate, useUpdateStore } from '@/lib/updates';
import { colors, radius, spacing, typography } from '@/theme';

/** Shown while a new version of the app waits. `inset`: the page has no side padding of its own. */
export function UpdateBanner({ inset }: { inset?: boolean }) {
  const { t } = useTranslation();
  const { release, progress } = useUpdateStore();
  if (!release) return null;
  return (
    <View testID="update-banner" style={[styles.banner, inset && styles.inset]}>
      <Text style={styles.text}>{t('updates.availableTitle', { version: release.version })}</Text>
      <Button
        testID="update-install"
        disabled={progress !== null}
        title={
          progress === null
            ? t('updates.available')
            : t('updates.downloading', { percent: Math.round(progress * 100) })
        }
        onPress={() => void installUpdate()}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  banner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    paddingVertical: spacing.sm,
    paddingLeft: spacing.lg,
    paddingRight: spacing.sm,
    borderRadius: radius.xl,
    backgroundColor: colors.primaryTint,
  },
  inset: { marginHorizontal: spacing.lg, marginBottom: spacing.lg },
  text: { ...typography.label, flex: 1, color: colors.foreground },
});
