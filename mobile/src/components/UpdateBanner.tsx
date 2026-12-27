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
  const percent = Math.round((progress ?? 0) * 100);
  return (
    <View testID="update-banner" style={[styles.banner, inset && styles.inset]}>
      {progress === null ? (
        <>
          <Text style={styles.text}>{t('updates.availableTitle', { version: release.version })}</Text>
          <Button
            testID="update-install"
            title={t('updates.available')}
            onPress={() => void installUpdate()}
          />
        </>
      ) : (
        <View
          testID="update-progress"
          accessible
          accessibilityRole="progressbar"
          accessibilityLabel={t('updates.downloading', { percent })}
          accessibilityValue={{ min: 0, max: 100, now: percent }}
          style={styles.download}>
          <Text style={styles.label}>{t('updates.downloading', { percent })}</Text>
          <View style={styles.track}>
            <View style={[styles.fill, { width: `${percent}%` }]} />
          </View>
        </View>
      )}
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
  // As tall as the button it replaces.
  download: { flex: 1, minHeight: 48, justifyContent: 'center', gap: spacing.sm, paddingRight: spacing.sm },
  label: { ...typography.label, color: colors.foreground, fontVariant: ['tabular-nums'] },
  track: { height: 6, borderRadius: radius.full, backgroundColor: 'rgba(255,255,255,0.15)', overflow: 'hidden' },
  fill: { height: '100%', borderRadius: radius.full, backgroundColor: colors.primary },
});
