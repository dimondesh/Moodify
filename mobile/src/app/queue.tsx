import { useMemo, type ReactNode } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { router } from 'expo-router';
import { useTranslation } from 'react-i18next';
import Animated from 'react-native-reanimated';
import { SafeAreaView } from 'react-native-safe-area-context';
import { applyQueueDragReorder, getQueueSections } from '@moodify/shared/lib/queueDisplay';
import type { Song } from '@moodify/shared/types';
import { Cover } from '@/components/Cover';
import { Icon, icons } from '@/components/Icon';
import { DraggableList, useDragAutoscroll } from '@/components/player/DraggableList';
import { artistNames } from '@/player/format';
import { usePlayerStore } from '@/player/usePlayerStore';
import { colors, radius, spacing, typography } from '@/theme';

const ROW_HEIGHT = 60;

function QueueRow({
  song,
  isCurrent,
  handle,
  onPlay,
  onRemove,
  removeLabel,
  reorderLabel,
}: {
  song: Song;
  isCurrent?: boolean;
  handle?: (child: ReactNode) => ReactNode;
  onPlay?: () => void;
  onRemove?: () => void;
  removeLabel: string;
  reorderLabel: string;
}) {
  return (
    <View style={[styles.row, isCurrent && styles.currentRow]} testID={`queue-row-${song._id}`}>
      <Pressable
        style={styles.rowMain}
        disabled={!onPlay}
        onPress={onPlay}
        accessibilityRole="button"
        accessibilityLabel={`${song.title}, ${artistNames(song)}`}>
        <Cover images={song.images} size={44} />
        <View style={styles.rowText}>
          <Text numberOfLines={1} style={[styles.rowTitle, isCurrent && styles.current]}>
            {song.title}
          </Text>
          <Text numberOfLines={1} style={styles.rowArtist}>
            {artistNames(song)}
          </Text>
        </View>
      </Pressable>
      {onRemove ? (
        <Pressable
          hitSlop={8}
          onPress={onRemove}
          accessibilityRole="button"
          accessibilityLabel={removeLabel}
          style={styles.iconButton}>
          <Icon name={icons.close} color={colors.mutedForeground} size={20} />
        </Pressable>
      ) : null}
      {handle
        ? handle(
            <View style={styles.iconButton} accessibilityLabel={reorderLabel}>
              <Icon name={icons.dragHandle} color={colors.mutedForeground} size={20} />
            </View>,
          )
        : null}
    </View>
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

  const total = (sections.current ? 1 : 0) + sections.userAdded.length + sections.upcoming.length;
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

  const { setCurrentSong, removeFromQueue, clearUserQueue } = usePlayerStore.getState();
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

  return (
    <SafeAreaView style={styles.safe} edges={['top', 'bottom']}>
      <View style={styles.header}>
        <Pressable
          testID="queue-close"
          hitSlop={8}
          onPress={() => router.back()}
          accessibilityRole="button"
          accessibilityLabel={t('player.close')}
          style={styles.iconButton}>
          <Icon name={icons.chevronDown} />
        </Pressable>
        <Text style={styles.headerTitle}>{`${t('player.queue.title')} (${total})`}</Text>
        <View style={styles.iconButton} />
      </View>

      {!sections.current ? (
        <Text style={styles.empty}>{t('player.queue.empty')}</Text>
      ) : (
        <Animated.ScrollView
          ref={scrollRef}
          onContentSizeChange={onContentSizeChange}
          contentContainerStyle={styles.content}>
          <Text style={styles.section}>{t('player.queue.nowPlaying')}</Text>
          <QueueRow song={sections.current} isCurrent {...rowLabels} />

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
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.card },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.border,
  },
  headerTitle: { ...typography.label, fontSize: 16, flex: 1, textAlign: 'center', color: colors.foreground },
  content: { paddingHorizontal: spacing.lg, paddingBottom: spacing.xxl },
  section: {
    ...typography.label,
    color: colors.foreground,
    marginTop: spacing.xl,
    marginBottom: spacing.sm,
  },
  sectionRow: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between' },
  clear: { ...typography.caption, color: colors.mutedForeground, fontWeight: '600' },
  row: {
    height: ROW_HEIGHT,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    // Opaque, so a dragged row doesn't print over the ones it crosses.
    backgroundColor: colors.card,
  },
  rowMain: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: spacing.md, minWidth: 0 },
  rowText: { flex: 1, minWidth: 0 },
  rowTitle: { ...typography.body, fontSize: 15, fontWeight: '600', color: colors.foreground },
  current: { color: colors.primary },
  currentRow: {
    backgroundColor: colors.primaryTint,
    borderRadius: radius.md,
    marginHorizontal: -spacing.sm,
    paddingHorizontal: spacing.sm,
  },
  rowArtist: { ...typography.caption, color: colors.mutedForeground },
  iconButton: { width: 40, height: 40, alignItems: 'center', justifyContent: 'center' },
  empty: { ...typography.body, color: colors.mutedForeground, textAlign: 'center', marginTop: spacing.xxl },
});
