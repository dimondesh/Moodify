import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { fetchPlaylistInvite, joinPlaylistApi } from '@moodify/shared/api/playlists';
import { queryKeys } from '@moodify/shared/queryKeys';
import { Button } from '@/components/Button';
import { Cover } from '@/components/Cover';
import { LoadingState, MessageState } from '@/components/States';
import { refreshPlaylistLists } from '@/lib/playlists';
import { queryClient } from '@/lib/queryClient';
import { toast } from '@/stores/useToastStore';
import { colors, spacing, typography } from '@/theme';

const statusOf = (error: unknown) =>
  (error as { response?: { status?: number } } | null)?.response?.status;

/** `moodify://playlists/join/<code>` (web: JoinPlaylistPage). */
export default function JoinPlaylist() {
  const { t } = useTranslation();
  const { code } = useLocalSearchParams<{ code: string }>();
  const [joining, setJoining] = useState(false);
  const invite = useQuery({
    queryKey: queryKeys.playlists.invite(code),
    queryFn: () => fetchPlaylistInvite(code),
    staleTime: 0,
  });
  const playlist = invite.data;

  const join = async () => {
    if (!playlist) return;
    setJoining(true);
    try {
      if (!playlist.isMember) await joinPlaylistApi(code);
      void refreshPlaylistLists();
      void queryClient.invalidateQueries({ queryKey: queryKeys.playlists.detail(playlist._id) });
      router.replace({ pathname: '/playlist/[id]', params: { id: playlist._id } });
    } catch (error) {
      setJoining(false);
      const status = statusOf(error);
      toast.error(
        t(
          status === 409
            ? 'pages.playlist.collab.full'
            : status === 404
              ? 'pages.playlist.collab.goneTitle'
              : 'pages.playlist.collab.failed',
        ),
      );
    }
  };

  const home = (
    <Button variant="secondary" title={t('mobile.back')} onPress={() => router.replace('/')} />
  );

  if (invite.isPending) {
    return (
      <View style={styles.screen}>
        <LoadingState />
      </View>
    );
  }
  if (!playlist) {
    const gone = statusOf(invite.error) === 404;
    return (
      <View style={styles.screen}>
        <MessageState
          title={gone ? t('pages.playlist.collab.goneTitle') : undefined}
          message={t(gone ? 'pages.playlist.collab.goneHint' : 'pages.playlist.collab.failed')}
          onRetry={gone ? undefined : () => void invite.refetch()}
        />
        <View style={styles.back}>{home}</View>
      </View>
    );
  }
  return (
    <View style={[styles.screen, styles.center]}>
      <Cover images={playlist.images} size={200} />
      {playlist.owner ? (
        <Text style={styles.hint}>
          {t('pages.playlist.collab.joinTitle', { name: playlist.owner.fullName })}
        </Text>
      ) : null}
      <Text accessibilityRole="header" style={styles.title}>
        {playlist.title}
      </Text>
      <Text style={styles.hint}>{t('pages.playlist.collab.joinHint')}</Text>
      <Button
        testID="playlist-join"
        title={t(playlist.isMember ? 'pages.playlist.collab.open' : 'pages.playlist.collab.join')}
        disabled={joining}
        onPress={() => void join()}
      />
      {home}
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  center: { alignItems: 'center', justifyContent: 'center', gap: spacing.lg, padding: spacing.xxl },
  back: { padding: spacing.xxl },
  title: { ...typography.heading, color: colors.foreground, textAlign: 'center' },
  hint: { ...typography.body, color: colors.mutedForeground, textAlign: 'center' },
});
