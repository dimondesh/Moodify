import type { ReactNode } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { readEntityShufflePref, type EntityType } from '@moodify/shared/lib/entityShufflePrefs';
import { usePlayerStore } from '@/player/usePlayerStore';
import { colors, spacing } from '@/theme';
import { Icon, icons } from './Icon';
import { Glass, LIQUID_GLASS, glassStyles } from './Glass';

/** Play, shuffle and the page's own buttons under a collection header. */
export function CollectionActions({
  entityType,
  entityId,
  playing,
  onPlay,
  supportsSmartShuffle = false,
  empty,
  children,
}: {
  entityType: EntityType;
  entityId: string;
  playing: boolean;
  onPlay: () => void;
  supportsSmartShuffle?: boolean;
  /** Nothing to play: only the page's own buttons remain. */
  empty?: boolean;
  children?: ReactNode;
}) {
  return (
    <View style={styles.row}>
      {empty ? null : (
        <>
          <View style={styles.playSlot}>
            <PlayCircle playing={playing} onPress={onPlay} />
          </View>
          <EntityShuffleButton
            entityType={entityType}
            entityId={entityId}
            supportsSmartShuffle={supportsSmartShuffle}
          />
        </>
      )}
      {children}
    </View>
  );
}

/** Round play/pause: under the header, and in the top bar once it scrolls away. */
export function PlayCircle({
  playing,
  onPress,
  size = 48,
}: {
  playing: boolean;
  onPress: () => void;
  size?: number;
}) {
  const { t } = useTranslation();
  // In the top bar it fades with the bar, which glass does not survive.
  const inGlass = LIQUID_GLASS && size === 48;
  const button = (
    <Pressable
      testID={size === 48 ? 'collection-play' : 'bar-play'}
      accessibilityRole="button"
      accessibilityLabel={t(playing ? 'mobile.pause' : 'mobile.play')}
      onPress={onPress}
      style={({ pressed }) => [
        styles.play,
        { width: size, height: size, borderRadius: size / 2 },
        inGlass && styles.clear,
        pressed && !inGlass && styles.dimmed,
      ]}>
      <Icon
        name={playing ? icons.pause : icons.play}
        color={LIQUID_GLASS ? colors.primaryForeground : '#000'}
        size={size * 0.42}
      />
    </Pressable>
  );
  return inGlass ? (
    <Glass interactive tint={colors.primary} style={glassStyles.capsule}>
      {button}
    </Glass>
  ) : (
    button
  );
}

/** Per-entity shuffle preference (web: EntityShuffleButton). */
function EntityShuffleButton({
  entityType,
  entityId,
  supportsSmartShuffle,
}: {
  entityType: EntityType;
  entityId: string;
  supportsSmartShuffle: boolean;
}) {
  const { t } = useTranslation();
  const shuffleMode = usePlayerStore((s) => s.shuffleMode);
  const isActive = usePlayerStore(
    (s) =>
      s.currentPlaybackContext?.type === entityType &&
      s.currentPlaybackContext?.entityId === entityId,
  );
  const isAutoplaySource = usePlayerStore(
    (s) =>
      s.isAutoplayActive &&
      s.autoplaySourceContext?.type === entityType &&
      s.autoplaySourceContext?.entityId === entityId,
  );
  const saved = usePlayerStore((s) => {
    void s.entityShufflePrefsRevision;
    return readEntityShufflePref(entityType, entityId, supportsSmartShuffle);
  });

  const raw = isActive ? shuffleMode : saved;
  const mode = isAutoplaySource ? 'off' : !supportsSmartShuffle && raw === 'smart' ? 'regular' : raw;
  const label = t(
    mode === 'smart' ? 'player.smartShuffle' : mode === 'regular' ? 'player.shuffleOn' : 'player.shuffleOff',
  );

  return (
    <Pressable
      testID="collection-shuffle"
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ selected: mode !== 'off', disabled: isAutoplaySource }}
      disabled={isAutoplaySource}
      onPress={() =>
        usePlayerStore.getState().cycleEntityShufflePref(entityType, entityId, supportsSmartShuffle)
      }
      style={({ pressed }) => [styles.button, (pressed || isAutoplaySource) && styles.dimmed]}>
      <Icon
        name={mode === 'smart' ? icons.smartShuffle : icons.shuffle}
        size={32}
        color={mode !== 'off' ? colors.primary : colors.foreground}
      />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  play: {
    backgroundColor: LIQUID_GLASS ? colors.primary : colors.foreground,
    alignItems: 'center',
    justifyContent: 'center',
  },
  clear: { backgroundColor: 'transparent' },
  playSlot: { marginRight: spacing.xs },
  button: { width: 48, height: 48, alignItems: 'center', justifyContent: 'center' },
  dimmed: { opacity: 0.5 },
});
