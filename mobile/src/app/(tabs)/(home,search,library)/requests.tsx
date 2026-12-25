import { useState } from 'react';
import { ActivityIndicator, FlatList, StyleSheet, Text, View } from 'react-native';
import { useIsFocused } from 'expo-router';
import { isAxiosError } from 'axios';
import { useTranslation } from 'react-i18next';
import type { AlbumRequest } from '@moodify/shared/api/albumRequests';
import { Button } from '@/components/Button';
import { useTabBarInset } from '@/components/Glass';
import { Icon, icons } from '@/components/Icon';
import { IconButton } from '@/components/IconButton';
import { MediaRow } from '@/components/MediaRow';
import { StackHeader } from '@/components/StackHeader';
import { LoadingState, MessageState } from '@/components/States';
import { TextField } from '@/components/TextField';
import { useAlbumRequests, useCreateAlbumRequest } from '@/hooks/queries';
import { openAlbum } from '@/lib/navigation';
import { toast } from '@/stores/useToastStore';
import { colors, spacing, typography } from '@/theme';

const STATUS_COLOR = {
  processing: colors.mutedForeground,
  success: '#22c55e',
  failed: colors.destructive,
} as const;

function RequestRow({
  request,
  onRetry,
  retryDisabled,
}: {
  request: AlbumRequest;
  onRetry: () => void;
  retryDisabled: boolean;
}) {
  const { t } = useTranslation();
  const { albumId, status } = request;
  const color = STATUS_COLOR[status];
  return (
    <MediaRow
      testID={`request-${status}`}
      title={request.title ?? request.spotifyUrl}
      subtitle={request.artistName ?? ''}
      images={request.images}
      onPress={albumId ? () => openAlbum(albumId) : undefined}
      right={
        <>
          {status === 'failed' ? (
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
          <View style={styles.status}>
            {status === 'processing' ? (
              <ActivityIndicator size="small" color={color} />
            ) : (
              <Icon name={status === 'success' ? icons.success : icons.error} size={16} color={color} />
            )}
            <Text style={[styles.statusText, { color }]}>{t(`albumRequests.status.${status}`)}</Text>
          </View>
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
  const query = useAlbumRequests(useIsFocused());
  const create = useCreateAlbumRequest();

  const send = (value: string, onAccepted?: () => void) =>
    create.mutate(value, {
      onSuccess: ({ status }) => {
        onAccepted?.();
        toast.show(t(`albumRequests.toast.${status === 'success' ? 'exists' : 'created'}`));
      },
      onError: (error) => {
        const code = isAxiosError(error) ? error.response?.data?.code : null;
        toast.error(
          t([`albumRequests.errors.${code ?? 'generic'}`, 'albumRequests.errors.generic']),
        );
      },
    });

  const submit = () => {
    const value = link.trim();
    if (value && !create.isPending) send(value, () => setLink(''));
  };

  return (
    <View style={styles.screen}>
      <StackHeader title={t('albumRequests.title')} />
      <FlatList
        testID="album-requests"
        data={query.data ?? []}
        keyExtractor={(request) => request._id}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        contentContainerStyle={[styles.list, { paddingBottom: spacing.xxl + tabBar }]}
        ListHeaderComponent={
          <View style={styles.form}>
            <Text style={styles.hint}>{t('albumRequests.hint')}</Text>
            <TextField
              testID="request-link"
              label={t('albumRequests.linkLabel')}
              value={link}
              onChangeText={setLink}
              placeholder="https://open.spotify.com/album/…"
              autoCapitalize="none"
              autoCorrect={false}
              keyboardType="url"
              returnKeyType="send"
              clearButtonMode="while-editing"
              onSubmitEditing={submit}
            />
            <Button
              testID="request-submit"
              title={t('albumRequests.submit')}
              loading={create.isPending}
              disabled={!link.trim()}
              onPress={submit}
            />
            <Text accessibilityRole="header" style={styles.heading}>
              {t('albumRequests.listTitle')}
            </Text>
          </View>
        }
        renderItem={({ item }) => (
          <RequestRow
            request={item}
            onRetry={() => send(item.spotifyUrl)}
            retryDisabled={create.isPending}
          />
        )}
        ListEmptyComponent={
          query.isPending ? (
            <LoadingState />
          ) : query.isError ? (
            <MessageState
              message={t('albumRequests.loadError')}
              onRetry={() => void query.refetch()}
            />
          ) : (
            <MessageState message={t('albumRequests.empty')} />
          )
        }
      />
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  list: { flexGrow: 1, paddingHorizontal: spacing.lg },
  form: { gap: spacing.lg, paddingTop: spacing.md, paddingBottom: spacing.sm },
  hint: { ...typography.body, color: colors.mutedForeground },
  heading: { ...typography.heading, color: colors.foreground, marginTop: spacing.sm },
  status: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
  statusText: typography.caption,
});
