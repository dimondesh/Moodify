import { useMemo, type ReactNode } from 'react';
import { Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { router } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { GestureDetector } from 'react-native-gesture-handler';
import Animated from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { applyQueueDragReorder, getQueueSections } from '@moodify/shared/lib/queueDisplay';
import type { Song } from '@moodify/shared/types';
import { useModalTopInset } from '@/components/FormScrollView';
import { IconButton } from '@/components/IconButton';
import { Cover } from '@/components/Cover';
import { Glass, glassStyles } from '@/components/Glass';
import { Icon, icons, type IconName } from '@/components/Icon';
import { DraggableList, useDragAutoscroll } from '@/components/player/DraggableList';
import { useHeldValue } from '@/hooks/useHeldValue';
import { useSwipeDownToClose } from '@/hooks/useSwipeDownToClose';
import { isInJam } from '@moodify/shared/player/jam';
import { artistNames } from '@/player/format';
import { cycleRepeatMode, usePlayerControlsState } from '@/player/hooks';
import { useJamStore } from '@/player/useJamStore';
import { usePlayerStore } from '@/player/usePlayerStore';
import { colors, fadeGradient, radius, spacing, typography } from '@/theme';

const ROW_HEIGHT = 64;
const FAINT = 'rgba(255,255,255,0.5)';

function QueueRow({
  song,
  handle,
  onPlay,
  onRemove,
  removeLabel,
  reorderLabel,
}: {
  song: Song;
  handle: (child: ReactNode) => ReactNode;
  onPlay: () => void;
  onRemove: () => void;
  removeLabel: string;
  reorderLabel: string;
}) {
  const { t } = useTranslation();
  const inJam = useJamStore(isInJam);
  return (
      <View style={styles.row} testID={`queue-row-${song._id}`}>
        <Pressable
          style={({ pressed }) => [styles.rowMain, pressed && styles.pressed]}
          onPress={onPlay}
          accessibilityRole="button"
          accessibilityLabel={`${song.title}, ${artistNames(song)}`}>
          <Cover images={song.images} size={48} rounded={radius.sm} />
          <View style={styles.rowText}>
            <Text numberOfLines={1} style={styles.rowTitle}>
              {song.title}
            </Text>
            <Text numberOfLines={1} style={styles.rowArtist}>
              {artistNames(song)}
            </Text>
            {inJam && song.jamAddedBy ? (
              <Text numberOfLines={1} style={[styles.rowArtist, { color: colors.primary }]}>
                {t('jam.addedBy', { name: song.jamAddedBy.name })}
              </Text>
            ) : null}
          </View>
        </Pressable>
        <Pressable
          onPress={onRemove}
          accessibilityRole="button"
          accessibilityLabel={removeLabel}
          style={styles.handle}>
          <Icon name={icons.close} color={FAINT} size={18} />
        </Pressable>
        {handle(
          <View style={styles.handle} accessibilityLabel={reorderLabel}>
            <Icon name={icons.dragHandle} color={FAINT} size={20} />
          </View>,
        )}
      </View>
  );
}

function ModeButton({
  icon,
  label,
  active,
  disabled,
  onPress,
  testID,
}: {
  icon: IconName;
  label: string;
  active: boolean;
  disabled: boolean;
  onPress: () => void;
  testID: string;
}) {
  return (
    <Glass
      interactive
      tint={active ? colors.primary : undefined}
      style={[glassStyles.capsule, styles.mode]}
      flat={active ? styles.modeActive : styles.modeFlat}>
      <Pressable
        testID={testID}
        accessibilityRole="button"
        accessibilityLabel={label}
        accessibilityState={{ selected: active, disabled }}
        disabled={disabled}
        onPress={onPress}
        style={[styles.modeButton, disabled && styles.pressed]}>
        <Icon name={icon} size={20} color={colors.foreground} />
      </Pressable>
    </Glass>
  );
}

/** Queue (web: QueueDrawer + useQueueList): now playing, user queue, then upcoming. */
export default function QueueScreen() {
  const { t } = useTranslation();
  const queue = usePlayerStore((s) => s.queue);
  const userQueue = usePlayerStore((s) => s.userQueue);
  const currentSong = usePlayerStore((s) => s.currentSong);
  const currentIndex = usePlayerStore((s) => s.currentIndex);
  const shuffleMode = usePlayerStore((s) => s.shuffleMode);
  const repeatMode = usePlayerStore((s) => s.repeatMode);
  const shuffleHistory = usePlayerStore((s) => s.shuffleHistory);
  const shufflePointer = usePlayerStore((s) => s.shufflePointer);
  const playbackOrderIds = usePlayerStore((s) => s.playbackOrderIds);
  const playbackPointer = usePlayerStore((s) => s.playbackPointer);
  const context = usePlayerStore((s) => s.currentPlaybackContext);
  const isShuffle = shuffleMode !== 'off';
  const { scrollRef, onContentSizeChange, ...autoscroll } = useDragAutoscroll();
  const controls = usePlayerControlsState();
  // Plain padding, not SafeAreaView: its insets would shift while dragging.
  const top = useModalTopInset();
  const { bottom } = useSafeAreaInsets();
  // Off on iOS: there the sheet itself is dragged.
  const swipe = useSwipeDownToClose(undefined, Platform.OS === 'android');
  const accent = useHeldValue(currentSong?.coverAccentHex ?? undefined);

  const sections = useMemo(
    () =>
      getQueueSections({
        queue,
        userQueue,
        currentSong,
        currentIndex,
        repeatMode,
        isShuffle,
        shuffleHistory,
        shufflePointer,
        getNextSongsInShuffle: usePlayerStore.getState().getNextSongsInShuffle,
        playbackOrderIds,
        playbackPointer,
      }),
    [
      queue,
      userQueue,
      currentSong,
      currentIndex,
      repeatMode,
      isShuffle,
      shuffleHistory,
      shufflePointer,
      playbackOrderIds,
      playbackPointer,
    ],
  );

  const upcomingLabel = context?.entityTitle
    ? t('player.queue.nextFrom', { title: context.entityTitle })
    : t('player.queue.upNext');

  const move = (list: Song[], from: number, to: number) => {
    const s = usePlayerStore.getState();
    applyQueueDragReorder({
      activeId: list[from]._id,
      overId: list[to]?._id,
      sections,
      queue: s.queue,
      isShuffle,
      moveSongInQueue: s.moveSongInQueue,
      moveSongInUserQueue: s.moveSongInUserQueue,
      promoteUpcomingToUserQueue: s.promoteUpcomingToUserQueue,
      demoteUserQueueToUpcoming: s.demoteUserQueueToUpcoming,
      getShuffleHistory: () => usePlayerStore.getState().shuffleHistory,
      setShuffleHistory: (next) => usePlayerStore.setState({ shuffleHistory: next }),
      getPlaybackOrderIds: () => usePlayerStore.getState().playbackOrderIds,
      setPlaybackOrderIds: (next) => usePlayerStore.setState({ playbackOrderIds: next }),
    });
  };

  const { setCurrentSong, removeFromQueue, clearUserQueue, toggleShuffle } =
    usePlayerStore.getState();
  const rowLabels = { removeLabel: t('player.queue.removeFromQueue'), reorderLabel: t('mobile.reorder') };

  const renderDraggable = (list: Song[], testID: string) => (
    <DraggableList
      testID={testID}
      autoscroll={autoscroll}
      items={list}
      rowHeight={ROW_HEIGHT}
      keyOf={(s) => s._id}
      onMove={(from, to) => move(list, from, to)}
      renderRow={(song, _index, handle) => (
        <QueueRow
          song={song}
          handle={handle}
          onPlay={() => void setCurrentSong(song)}
          onRemove={() => removeFromQueue(song._id)}
          {...rowLabels}
        />
      )}
    />
  );

  const shuffleLabel =
    controls.shuffleMode === 'smart'
      ? t('player.smartShuffle')
      : controls.shuffleMode === 'regular'
        ? t('player.shuffleOn')
        : t('player.shuffleOff');
  const song = sections.current;

  return (
    <Animated.View
      style={[styles.safe, { paddingTop: top, paddingBottom: bottom }, swipe.style]}>
      {/* The cover's colour fading into the background, as on the entity pages. */}
      {accent ? (
        <View
          pointerEvents="none"
          style={[styles.glow, { experimental_backgroundImage: fadeGradient(accent) }]}
        />
      ) : null}
      <GestureDetector gesture={swipe.gesture}>
      <View style={styles.header}>
        {song ? (
          <View style={styles.nowPlaying} testID={`queue-row-${song._id}`} accessible>
            <Cover images={song.images} size={64} rounded={radius.md} />
            <View style={styles.rowText}>
              <Text numberOfLines={1} style={styles.nowTitle}>
                {song.title}
              </Text>
              <Text numberOfLines={1} style={styles.nowArtist}>
                {artistNames(song)}
              </Text>
            </View>
          </View>
        ) : (
          <Text accessibilityRole="header" style={[styles.nowTitle, styles.rowText]}>
            {t('player.queue.title')}
          </Text>
        )}
        <IconButton
          glass
          testID="queue-close"
          icon={icons.chevronDown}
          label={t('player.close')}
          onPress={() => router.back()}
        />
      </View>
      </GestureDetector>

      {!song ? (
        <Text style={styles.empty}>{t('player.queue.empty')}</Text>
      ) : (
        <Animated.ScrollView
          ref={scrollRef}
          onContentSizeChange={onContentSizeChange}
          contentContainerStyle={styles.content}>
          <View style={styles.modes}>
            <ModeButton
              testID="queue-shuffle"
              icon={controls.shuffleMode === 'smart' ? icons.smartShuffle : icons.shuffle}
              label={shuffleLabel}
              active={controls.shuffleMode !== 'off'}
              disabled={controls.isAutoplayActive}
              onPress={toggleShuffle}
            />
            <ModeButton
              testID="queue-repeat"
              icon={controls.repeatMode === 'one' ? icons.repeatOne : icons.repeat}
              label={t('player.toggleRepeat')}
              active={controls.repeatMode !== 'off'}
              disabled={controls.isAutoplayActive}
              onPress={cycleRepeatMode}
            />
          </View>

          {sections.userAdded.length > 0 ? (
            <>
              <View style={styles.sectionRow}>
                <Text style={styles.section}>{t('player.queue.nextInQueue')}</Text>
                <Pressable testID="queue-clear" hitSlop={8} onPress={clearUserQueue}>
                  <Text style={styles.clear}>{t('player.queue.clear')}</Text>
                </Pressable>
              </View>
              {renderDraggable(sections.userAdded, 'queue-user')}
            </>
          ) : null}

          {/* Repeat one: the queue has no "next", so say why it's empty. */}
          {controls.repeatMode === 'one' && sections.upcoming.length === 0 ? (
            <View testID="queue-repeat-one" style={styles.hint}>
              <Icon name={icons.repeatOne} color={FAINT} size={32} />
              <Text style={styles.hintTitle}>{t('mobile.repeatOneTitle')}</Text>
              <Text style={styles.hintText}>{t('mobile.repeatOneHint')}</Text>
            </View>
          ) : null}

          {sections.upcoming.length > 0 ? (
            <>
              <Text numberOfLines={1} style={styles.section}>
                {upcomingLabel}
              </Text>
              {renderDraggable(sections.upcoming, 'queue-upcoming')}
            </>
          ) : null}
        </Animated.ScrollView>
      )}
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.background },
  glow: { position: 'absolute', top: 0, left: 0, right: 0, height: 360, opacity: 0.7 },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    paddingHorizontal: spacing.xl,
    paddingTop: spacing.xl,
    paddingBottom: spacing.md,
  },
  nowPlaying: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: spacing.md, minWidth: 0 },
  nowTitle: { ...typography.heading, fontSize: 19, color: colors.foreground },
  nowArtist: { ...typography.body, color: 'rgba(255,255,255,0.65)' },
  content: { paddingBottom: spacing.xxl },
  modes: { flexDirection: 'row', gap: spacing.md, paddingHorizontal: spacing.xl },
  mode: { flex: 1 },
  modeFlat: { backgroundColor: 'rgba(255,255,255,0.1)' },
  modeActive: { backgroundColor: colors.primary },
  modeButton: { height: 44, alignItems: 'center', justifyContent: 'center' },
  section: {
    ...typography.heading,
    fontSize: 18,
    color: colors.foreground,
    paddingHorizontal: spacing.xl,
    marginTop: spacing.xl,
    marginBottom: spacing.sm,
  },
  sectionRow: { flexDirection: 'row', alignItems: 'flex-end', justifyContent: 'space-between' },
  clear: {
    ...typography.label,
    color: colors.primary,
    paddingHorizontal: spacing.xl,
    marginBottom: spacing.sm,
  },
  row: {
    height: ROW_HEIGHT,
    flexDirection: 'row',
    alignItems: 'center',
    paddingLeft: spacing.xl,
    paddingRight: spacing.md,
  },
  rowMain: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: spacing.md, minWidth: 0 },
  rowText: { flex: 1, minWidth: 0 },
  rowTitle: { ...typography.body, fontSize: 16, fontWeight: '600', color: colors.foreground },
  rowArtist: { ...typography.caption, color: FAINT },
  handle: { width: 36, height: ROW_HEIGHT, alignItems: 'center', justifyContent: 'center' },
  hint: { alignItems: 'center', gap: spacing.sm, paddingHorizontal: spacing.xxl, paddingTop: 64 },
  hintTitle: { ...typography.heading, fontSize: 18, textAlign: 'center', color: colors.foreground },
  hintText: { ...typography.body, textAlign: 'center', color: FAINT },
  pressed: { opacity: 0.5 },
  empty: { ...typography.body, color: colors.mutedForeground, textAlign: 'center', marginTop: spacing.xxl },
});
