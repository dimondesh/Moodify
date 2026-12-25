import { useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  FlatList,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
  type ViewStyle,
} from 'react-native';
import { useIsFocused } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { albumRequestErrorText, type AlbumRequest } from '@moodify/shared/api/albumRequests';
import { Cover } from '@/components/Cover';
import { useGridCardSize } from '@/components/EntityGrid';
import { useTabBarInset } from '@/components/Glass';
import { Icon, icons } from '@/components/Icon';
import { IconButton } from '@/components/IconButton';
import { MediaRow } from '@/components/MediaRow';
import { ProgressRing } from '@/components/ProgressRing';
import { StackHeader } from '@/components/StackHeader';
import { LoadingState, MessageState } from '@/components/States';
import {
  useAlbumRequests,
  useAlbumRequestsOpen,
  useClearAlbumRequests,
  useCreateAlbumRequest,
} from '@/hooks/queries';
import { openAlbum } from '@/lib/navigation';
import { kvStorage } from '@/lib/storage';
import { toast } from '@/stores/useToastStore';
import { colors, radius, spacing, typography } from '@/theme';

/** Longer lists of missing tracks end with "and N more". */
const MAX_MISSING_SHOWN = 2;
const VIEW_KEY = 'moodify-requests-view';

/** The cover is the progress bar: dim at first, it lights up from the bottom. */
function RequestCover({ request, size }: { request: AlbumRequest; size: number }) {
  const { status, images, percent } = request;
  if (status === 'success') return <Cover images={images} size={size} />;
  // No placeholder icon under the retry one.
  if (status === 'failed' && !images.length) {
    return <View style={[styles.blank, { width: size, height: size }]} />;
  }
  return (
    <View>
      <Cover images={images} size={size} style={styles.dim} />
      {status === 'processing' ? (
        <View style={[styles.lit, { height: (size * (percent ?? 0)) / 100 }]}>
          <Cover images={images} size={size} style={styles.litCover} />
        </View>
      ) : null}
    </View>
  );
}

interface RequestItemProps {
  request: AlbumRequest;
  /** Absent while adding is turned off. */
  onRetry?: () => void;
  retryDisabled: boolean;
  onRemove: () => void;
}

/** The artist, or why the album could not be added. */
function useSubtitle({ status, artistName, missingTracks }: AlbumRequest) {
  const { t } = useTranslation();
  if (status !== 'failed') return artistName ?? '';
  if (!missingTracks.length) return t('albumRequests.status.failed');
  const more = missingTracks.length - MAX_MISSING_SHOWN;
  return t(`albumRequests.status.${more > 0 ? 'missingMore' : 'missing'}`, {
    tracks: missingTracks.slice(0, MAX_MISSING_SHOWN).join(', '),
    count: more,
  });
}

/** As in the admin: a clock in the queue, then a ring. */
function ProgressIcon({ percent, style }: { percent: number | null; style?: ViewStyle }) {
  const { t } = useTranslation();
  return (
    <View
      accessible
      accessibilityLabel={t(`albumRequests.status.${percent === null ? 'queued' : 'processing'}`)}
      style={style}>
      {percent === null ? (
        <Icon name={icons.waiting} size={22} color={colors.mutedForeground} />
      ) : (
        <ProgressRing progress={percent} size={24} />
      )}
    </View>
  );
}

function RequestCard({
  request,
  size,
  onRetry,
  retryDisabled,
  onRemove,
}: RequestItemProps & { size: number }) {
  const { t } = useTranslation();
  const subtitle = useSubtitle(request);
  const { albumId, status } = request;
  const failed = status === 'failed';
  const onPress = albumId ? () => openAlbum(albumId) : failed ? onRetry : undefined;
  return (
    <View style={{ width: size }}>
      <Pressable
        testID={`request-${status}`}
        accessibilityRole={onPress ? 'button' : undefined}
        accessibilityHint={failed && onRetry ? t('albumRequests.retry') : undefined}
        disabled={!onPress || (failed && retryDisabled)}
        onPress={onPress}
        style={({ pressed }) => pressed && styles.pressed}>
        <View>
          <RequestCover request={request} size={size} />
          {failed && onRetry ? (
            <View style={styles.overlay}>
              <Icon name={icons.retry} size={26} color={colors.foreground} />
              <Text style={styles.retryText}>{t('albumRequests.retry')}</Text>
            </View>
          ) : null}
          {status === 'processing' ? (
            <View style={styles.badge}>
              <ProgressIcon percent={request.percent} />
              <Text style={styles.badgeText}>
                {request.percent === null
                  ? t('albumRequests.status.queued')
                  : `${request.percent}%`}
              </Text>
            </View>
          ) : null}
        </View>
        <Text numberOfLines={1} style={styles.title}>
          {request.title ?? request.spotifyUrl}
        </Text>
        <View style={styles.subtitle}>
          {failed ? <Icon name={icons.error} size={14} color={colors.destructive} /> : null}
          <Text numberOfLines={2} style={styles.artist}>
            {subtitle}
          </Text>
        </View>
      </Pressable>
      {status === 'processing' ? null : (
        <Pressable
          testID="request-remove"
          accessibilityRole="button"
          accessibilityLabel={t('albumRequests.remove')}
          hitSlop={8}
          onPress={onRemove}
          style={({ pressed }) => [styles.remove, pressed && styles.pressed]}>
          <Icon name={icons.close} size={16} color={colors.foreground} />
        </Pressable>
      )}
    </View>
  );
}

function RequestRow({ request, onRetry, retryDisabled, onRemove }: RequestItemProps) {
  const { t } = useTranslation();
  const subtitle = useSubtitle(request);
  const { albumId, status } = request;
  return (
    <MediaRow
      testID={`request-${status}`}
      title={request.title ?? request.spotifyUrl}
      subtitle={subtitle}
      images={request.images}
      onPress={albumId ? () => openAlbum(albumId) : undefined}
      right={
        <>
          {status === 'failed' && onRetry ? (
            <IconButton
              testID="request-retry"
              icon={icons.retry}
              label={t('albumRequests.retry')}
              size={18}
              color={colors.mutedForeground}
              disabled={retryDisabled}
              onPress={onRetry}
            />
          ) : null}
          {status === 'processing' ? (
            <ProgressIcon percent={request.percent} style={styles.rowIcon} />
          ) : (
            <IconButton
              testID="request-remove"
              icon={icons.close}
              label={t('albumRequests.remove')}
              size={18}
              color={colors.mutedForeground}
              onPress={onRemove}
            />
          )}
        </>
      }
    />
  );
}

/** Add an album by its Spotify link, and the user's requests (web: AlbumRequestsPage). */
export default function AlbumRequestsScreen() {
  const tabBar = useTabBarInset();
  const { t } = useTranslation();
  const [link, setLink] = useState('');
  const [linkError, setLinkError] = useState<string | null>(null);
  const [existing, setExisting] = useState<{
    albumId: string;
    title: string;
  } | null>(null);
  const size = useGridCardSize();
  const query = useAlbumRequests(useIsFocused());
  const open = useAlbumRequestsOpen();
  const create = useCreateAlbumRequest();

  const clear = useClearAlbumRequests();
  const [grid, setGrid] = useState(() => kvStorage.getItem(VIEW_KEY) !== 'list');
  const requests = query.data ?? [];

  const send = (value: string, onDone: (error?: string) => void) => {
    setExisting(null);
    create.mutate(value, {
      // A new one shows up in the list by itself.
      onSuccess: (result) => {
        setExisting(result.existing ?? null);
        onDone();
      },
      onError: (error) => {
        const { keys, minutes } = albumRequestErrorText(error);
        onDone(t(keys, { minutes }));
      },
    });
  };

  const submit = () => {
    const value = link.trim();
    if (!value || create.isPending) return;
    send(value, (error) => {
      setLinkError(error ?? null);
      if (!error) setLink('');
    });
  };

  const remove = (id?: string) =>
    clear.mutate(id, {
      onError: () => toast.error(t('albumRequests.clearError')),
    });

  const confirmClear = () =>
    Alert.alert(t('albumRequests.clearTitle'), t('albumRequests.clearHint'), [
      { text: t('albumRequests.cancel'), style: 'cancel' },
      {
        text: t('albumRequests.clear'),
        style: 'destructive',
        onPress: () => remove(),
      },
    ]);

  return (
    <View style={styles.screen}>
      <StackHeader title={t('albumRequests.title')} />
      <FlatList
        testID="album-requests"
        // The number of columns cannot change on a mounted list.
        key={grid ? 'grid' : 'list'}
        data={requests}
        numColumns={grid ? 2 : 1}
        columnWrapperStyle={grid ? styles.columns : undefined}
        keyExtractor={(request) => request._id}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        contentContainerStyle={[styles.list, { paddingBottom: spacing.xxl + tabBar }]}
        ListHeaderComponent={
          <View style={styles.form}>
            {open ? (
              <View style={[styles.field, linkError ? styles.inputError : null]}>
                <TextInput
                  testID="request-link"
                  accessibilityLabel={t('albumRequests.linkLabel')}
                  value={link}
                  onChangeText={(value) => {
                    setLink(value);
                    setLinkError(null);
                    setExisting(null);
                  }}
                  placeholder={t('albumRequests.linkLabel')}
                  placeholderTextColor={colors.mutedForeground}
                  autoCapitalize="none"
                  autoCorrect={false}
                  keyboardType="url"
                  returnKeyType="send"
                  onSubmitEditing={submit}
                  style={styles.input}
                />
                <Pressable
                  testID="request-submit"
                  accessibilityRole="button"
                  disabled={!link.trim() || create.isPending}
                  onPress={submit}
                  style={({ pressed }) => [
                    styles.submit,
                    !link.trim() && styles.submitIdle,
                    pressed && styles.pressed,
                  ]}>
                  {create.isPending ? (
                    <ActivityIndicator color={colors.foreground} />
                  ) : (
                    <Text style={[styles.submitText, !link.trim() && styles.submitTextIdle]}>
                      {t('albumRequests.submit')}
                    </Text>
                  )}
                </Pressable>
              </View>
            ) : (
              <Text testID="requests-closed" style={styles.hint}>
                {t('albumRequests.closed')}
              </Text>
            )}
            {linkError ? (
              <Text testID="request-error" accessibilityRole="alert" style={styles.error}>
                {linkError}
              </Text>
            ) : null}
            {existing ? (
              <Text
                testID="request-existing"
                accessibilityRole="link"
                onPress={() => openAlbum(existing.albumId)}
                style={styles.existing}>
                {t('albumRequests.exists', { title: existing.title })}.{' '}
                <Text style={styles.link}>{t('albumRequests.openAlbum')}</Text>
              </Text>
            ) : null}
            {requests.length ? (
              <View style={styles.listHeader}>
                <Text accessibilityRole="header" style={styles.heading}>
                  {t('albumRequests.listTitle')}
                </Text>
                {requests.some((request) => request.status !== 'processing') ? (
                  <Pressable
                    testID="requests-clear"
                    accessibilityRole="button"
                    hitSlop={8}
                    onPress={confirmClear}
                    style={({ pressed }) => pressed && styles.pressed}>
                    <Text style={styles.clear}>{t('albumRequests.clear')}</Text>
                  </Pressable>
                ) : null}
                <IconButton
                  testID="requests-view"
                  icon={grid ? icons.queue : icons.grid}
                  label={t(grid ? 'albumRequests.listView' : 'albumRequests.gridView')}
                  size={20}
                  color={colors.mutedForeground}
                  onPress={() => {
                    kvStorage.setItem(VIEW_KEY, grid ? 'list' : 'grid');
                    setGrid(!grid);
                  }}
                />
              </View>
            ) : null}
          </View>
        }
        renderItem={({ item }) => {
          const props = {
            request: item,
            onRetry: open
              ? () => send(item.spotifyUrl, (error) => error && toast.error(error))
              : undefined,
            retryDisabled: create.isPending,
            onRemove: () => remove(item._id),
          };
          return grid ? <RequestCard {...props} size={size} /> : <RequestRow {...props} />;
        }}
        ListEmptyComponent={
          query.isPending ? (
            <LoadingState />
          ) : query.isError ? (
            <MessageState
              message={t('albumRequests.loadError')}
              onRetry={() => void query.refetch()}
            />
          ) : (
            <MessageState message={t(open ? 'albumRequests.hint' : 'albumRequests.empty')} />
          )
        }
      />
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  list: { flexGrow: 1, paddingHorizontal: spacing.lg },
  columns: { gap: spacing.md, marginBottom: spacing.lg },
  form: { gap: spacing.md, paddingTop: spacing.md, paddingBottom: spacing.lg },
  hint: { ...typography.body, color: colors.mutedForeground },
  field: {
    flexDirection: 'row',
    alignItems: 'center',
    height: 48,
    paddingLeft: spacing.lg,
    paddingRight: 4,
    gap: spacing.sm,
    borderRadius: 24,
    borderWidth: 1,
    borderColor: 'transparent',
    backgroundColor: colors.muted,
  },
  input: { flex: 1, height: '100%', fontSize: 16, color: colors.foreground },
  submit: {
    height: 38,
    minWidth: 96,
    paddingHorizontal: spacing.lg,
    borderRadius: 19,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.primary,
  },
  submitIdle: { backgroundColor: 'rgba(255,255,255,0.1)' },
  submitText: { ...typography.label, color: colors.foreground },
  submitTextIdle: { color: colors.mutedForeground },
  inputError: { borderColor: colors.destructive },
  error: { ...typography.caption, color: colors.destructive },
  existing: { ...typography.caption, color: colors.foreground },
  link: { color: colors.primary, fontWeight: '600' },
  listHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 44,
    gap: spacing.sm,
    marginTop: spacing.sm,
  },
  heading: { ...typography.heading, color: colors.foreground, flex: 1 },
  clear: { ...typography.label, color: colors.mutedForeground },
  remove: {
    position: 'absolute',
    top: spacing.sm,
    right: spacing.sm,
    width: 28,
    height: 28,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(0,0,0,0.6)',
  },
  pressed: { opacity: 0.6 },
  blank: { backgroundColor: colors.muted, borderRadius: radius.md },
  dim: { opacity: 0.3 },
  lit: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    overflow: 'hidden',
    borderBottomLeftRadius: radius.md,
    borderBottomRightRadius: radius.md,
  },
  litCover: { position: 'absolute', left: 0, bottom: 0 },
  overlay: {
    ...StyleSheet.absoluteFill,
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.sm,
  },
  retryText: { ...typography.label, color: colors.foreground },
  badge: {
    position: 'absolute',
    left: spacing.sm,
    bottom: spacing.sm,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    height: 32,
    paddingLeft: 5,
    paddingRight: spacing.md,
    borderRadius: 16,
    backgroundColor: 'rgba(0,0,0,0.75)',
  },
  badgeText: {
    ...typography.caption,
    color: colors.foreground,
    fontVariant: ['tabular-nums'],
  },
  subtitle: { flexDirection: 'row', gap: spacing.xs, marginTop: 2 },
  rowIcon: {
    width: 44,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  title: {
    ...typography.label,
    color: colors.foreground,
    marginTop: spacing.sm,
  },
  artist: {
    ...typography.caption,
    color: colors.mutedForeground,
    flexShrink: 1,
  },
});
