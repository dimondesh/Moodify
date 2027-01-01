import { useEffect } from 'react';
import { StyleSheet, View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { openRadioApi, type RadioKind } from '@moodify/shared/api/playlists';
import { queryKeys } from '@moodify/shared/queryKeys';
import { CollectionTopBar } from '@/components/CollectionTopBar';
import { LoadingState, MessageState } from '@/components/States';
import { useAuthStore } from '@/stores/useAuthStore';
import { colors } from '@/theme';

/** A song's or an artist's radio (web: RadioPage): opens the playlist once the server has it. */
export default function RadioScreen() {
  const { t } = useTranslation();
  const { kind, id } = useLocalSearchParams<{ kind: RadioKind; id: string }>();
  const userId = useAuthStore((s) => s.user?.id ?? '');
  const radio = useQuery({
    queryKey: queryKeys.radio(userId, kind, id),
    queryFn: () => openRadioApi(kind, id),
    // The server may delete a radio nobody opens: always ask for its id.
    gcTime: 0,
    retry: false,
  });
  const playlistId = radio.data?.playlistId;

  useEffect(() => {
    if (playlistId) router.replace({ pathname: '/playlist/[id]', params: { id: playlistId } });
  }, [playlistId]);

  return (
    <View style={styles.screen}>
      {radio.isError && !radio.isFetching ? (
        <MessageState message={t('radio.unavailable')} onRetry={() => void radio.refetch()} />
      ) : (
        <LoadingState />
      )}
      <CollectionTopBar solid={false} />
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
});
