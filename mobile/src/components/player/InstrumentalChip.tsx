import { ActivityIndicator, Pressable, StyleSheet, Text } from 'react-native';
import { useTranslation } from 'react-i18next';
import { Glass, glassStyles } from '@/components/Glass';
import { Icon, icons } from '@/components/Icon';
import { localPath } from '@/offline/db';
import { useNetworkStore } from '@/offline/network';
import { useOfflineStore } from '@/offline/useOfflineStore';
import { usePlayerStore } from '@/player/usePlayerStore';
import { colors, radius, spacing, typography } from '@/theme';

/** Vocals on/off: a chip in the player, a round button (`round`) on the lyrics. */
export function InstrumentalChip({ round }: { round?: boolean }) {
  const { t } = useTranslation();
  const instrumentalMode = usePlayerStore((s) => s.instrumentalMode);
  const isLoading = usePlayerStore((s) => s.isInstrumentalLoading);
  const offline = useNetworkStore((s) => s.isOffline);
  const stemUrl = usePlayerStore((s) => s.currentSong?.instrumentalAudioUrl);
  // Offline only a downloaded instrumental can play.
  const stemOnDisk = useOfflineStore(() => Boolean(stemUrl && localPath(stemUrl)));
  const blocked = offline && !stemOnDisk;
  const active = instrumentalMode && !blocked;

  return (
    <Glass
      interactive
      tint={active ? colors.primary : undefined}
      style={glassStyles.capsule}
      flat={active ? styles.active : styles.flat}>
      <Pressable
        testID="player-instrumental"
        accessibilityRole="button"
        accessibilityLabel={t(isLoading ? 'player.instrumentalGenerating' : 'player.instrumental')}
        accessibilityState={{ selected: active, busy: isLoading, disabled: blocked }}
        disabled={blocked}
        onPress={() => void usePlayerStore.getState().toggleInstrumental()}
        style={({ pressed }) => [
          styles.chip,
          round && styles.round,
          (pressed || blocked) && styles.dimmed,
        ]}>
        {isLoading ? (
          <ActivityIndicator size="small" color={colors.foreground} />
        ) : (
          <Icon name={icons.instrumental} size={round ? 20 : 16} color={colors.foreground} />
        )}
        {round ? null : (
          <Text style={styles.text}>
            {t(isLoading ? 'mobile.generating' : 'player.instrumental')}
          </Text>
        )}
      </Pressable>
    </Glass>
  );
}

const styles = StyleSheet.create({
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    height: 36,
    paddingHorizontal: spacing.md,
    borderRadius: radius.full,
  },
  round: { width: 44, height: 44, paddingHorizontal: 0, justifyContent: 'center' },
  flat: { backgroundColor: 'rgba(255,255,255,0.1)' },
  active: { backgroundColor: colors.primary },
  dimmed: { opacity: 0.5 },
  text: { ...typography.label, fontSize: 13, color: colors.foreground },
});
