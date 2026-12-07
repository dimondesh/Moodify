import { useEffect } from 'react';
import { StyleSheet, View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { fetchSongById } from '@moodify/shared/api/music';
import { Button } from '@/components/Button';
import { LoadingState, MessageState } from '@/components/States';
import { colors, spacing } from '@/theme';

/** `moodify://track/<id>` (web: TrackRedirect): open the album and play the song. */
export default function TrackRedirect() {
  const { t } = useTranslation();
  const { id } = useLocalSearchParams<{ id: string }>();
  const song = useQuery({ queryKey: ['songs', id], queryFn: () => fetchSongById(id) });
  const albumId = song.data?.albumId;

  useEffect(() => {
    if (albumId) router.replace({ pathname: '/album/[id]', params: { id: albumId, play: id } });
  }, [albumId, id]);

  if (song.isPending || albumId) {
    return (
      <View style={styles.screen}>
        <LoadingState />
      </View>
    );
  }
  return (
    <View style={styles.screen}>
      <MessageState message={t('errors.loadingFailed')} onRetry={() => void song.refetch()} />
      <View style={styles.back}>
        <Button variant="secondary" title={t('mobile.back')} onPress={() => router.replace('/')} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  back: { padding: spacing.xxl },
});
