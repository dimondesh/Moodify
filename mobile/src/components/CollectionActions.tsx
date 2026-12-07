import type { ReactNode } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { readEntityShufflePref, type EntityType } from '@moodify/shared/lib/entityShufflePrefs';
import { usePlayerStore } from '@/player/usePlayerStore';
import { colors, spacing } from '@/theme';
import { Icon, icons } from './Icon';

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
          <PlayCircle playing={playing} onPress={onPlay} />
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

/** Big round play/pause. */
function PlayCircle({ playing, onPress }: { playing: boolean; onPress: () => void }) {
  const { t } = useTranslation();
  return (
    <Pressable
      testID="collection-play"
      accessibilityRole="button"
      accessibilityLabel={t(playing ? 'mobile.pause' : 'mobile.play')}
      onPress={onPress}
      style={({ pressed }) => [styles.play, pressed && styles.dimmed]}>
      <Icon name={playing ? icons.pause : icons.play} color="#000" size={26} />
    </Pressable>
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
      <Icon name={icons.shuffle} size={28} color={mode !== 'off' ? colors.primary : colors.foreground} />
      {mode === 'smart' ? <View style={styles.dot} /> : null}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  play: {
    width: 56,
    height: 56,
    borderRadius: 28,
    backgroundColor: colors.foreground,
    alignItems: 'center',
    justifyContent: 'center',
  },
  button: { width: 48, height: 48, alignItems: 'center', justifyContent: 'center' },
  dimmed: { opacity: 0.5 },
  dot: { position: 'absolute', bottom: 4, width: 4, height: 4, borderRadius: 2, backgroundColor: colors.primary },
});
