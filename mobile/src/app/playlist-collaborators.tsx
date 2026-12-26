import { useState } from 'react';
import { Alert, Platform, Pressable, ScrollView, Share, StyleSheet, Text, View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { createPlaylistInvite, removeCollaboratorApi } from '@moodify/shared/api/playlists';
import { SITE_URL } from '@moodify/shared/lib/entityDisplay';
import { isPlaylistCollaborator, playlistCollaborators } from '@moodify/shared/lib/playlistKinds';
import { queryKeys } from '@moodify/shared/queryKeys';
import type { Playlist, PlaylistPerson } from '@moodify/shared/types';
import { Avatar } from '@/components/Avatar';
import { Button } from '@/components/Button';
import { Icon, icons } from '@/components/Icon';
import { SheetGrabber, SheetItem, useSheetBottomInset } from '@/components/Sheet';
import { LoadingState } from '@/components/States';
import { usePlaylist } from '@/hooks/queries';
import { refreshPlaylistLists } from '@/lib/playlists';
import { queryClient } from '@/lib/queryClient';
import { removeDownload } from '@/offline/useOfflineStore';
import { useAuthStore } from '@/stores/useAuthStore';
import { toast } from '@/stores/useToastStore';
import { colors, spacing, typography } from '@/theme';

/** The people of a playlist (web: CollaboratorsDialog). */
export default function PlaylistCollaboratorsSheet() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { data } = usePlaylist(id);
  const bottom = useSheetBottomInset();
  return (
    <>
      <View collapsable={false} style={styles.top}>
        <SheetGrabber />
      </View>
      <ScrollView contentContainerStyle={[styles.body, { paddingBottom: spacing.xl + bottom }]}>
        {data ? <People playlist={data} /> : <LoadingState />}
      </ScrollView>
    </>
  );
}

function People({ playlist }: { playlist: Playlist }) {
  const { t } = useTranslation();
  const userId = useAuthStore((s) => s.user?.id);
  const [busy, setBusy] = useState(false);
  const isOwner = Boolean(userId && playlist.owner?._id === userId);
  const collaborators = playlistCollaborators(playlist);
  const people = playlist.owner ? [playlist.owner, ...collaborators] : collaborators;

  const run = async (work: () => Promise<unknown>) => {
    setBusy(true);
    try {
      await work();
    } catch {
      toast.error(t('pages.playlist.collab.failed'));
    } finally {
      setBusy(false);
    }
  };

  const share = () =>
    run(async () => {
      const { code } = await createPlaylistInvite(playlist._id);
      const url = `${SITE_URL}playlists/join/${code}`;
      // Android has no `url`, and iOS would share both as two links.
      const content = Platform.OS === 'ios' ? { url } : { message: url };
      // Closing the system sheet is not a failure.
      await Share.share(content).catch(() => {});
    });

  const reset = () =>
    run(async () => {
      await createPlaylistInvite(playlist._id, true);
      toast.show(t('pages.playlist.collab.resetDone'));
    });

  const remove = (person: PlaylistPerson) =>
    run(async () => {
      await removeCollaboratorApi(playlist._id, person._id);
      const queryKey = queryKeys.playlists.detail(playlist._id);
      if (person._id === userId) {
        // The sheet and the playlist under it.
        router.dismissTo('/');
        removeDownload(playlist._id);
        queryClient.removeQueries({ queryKey });
      } else {
        await queryClient.invalidateQueries({ queryKey, exact: true });
      }
      void refreshPlaylistLists();
    });

  const confirmRemove = (person: PlaylistPerson) => {
    const self = person._id === userId;
    Alert.alert(
      self
        ? t('pages.playlist.collab.leaveTitle')
        : t('pages.playlist.collab.removeTitle', { name: person.fullName }),
      t(self ? 'pages.playlist.collab.leaveText' : 'pages.playlist.collab.removeText'),
      [
        { text: t('pages.playlist.collab.cancel'), style: 'cancel' },
        {
          text: t(self ? 'pages.playlist.collab.leaveConfirm' : 'pages.playlist.collab.removeConfirm'),
          style: 'destructive',
          onPress: () => void remove(person),
        },
      ],
    );
  };

  return (
    <>
      <Text accessibilityRole="header" style={styles.title}>
        {t('pages.playlist.collab.title')}
      </Text>
      {isOwner ? <Text style={styles.caption}>{t('pages.playlist.collab.about')}</Text> : null}
      {people.map((person) => {
        const isTheOwner = person._id === playlist.owner?._id;
        return (
          <View key={person._id} style={styles.row}>
            <Avatar images={person.images} size={40} />
            <View style={styles.text}>
              <Text numberOfLines={1} style={styles.name}>
                {person._id === userId
                  ? `${person.fullName} (${t('pages.playlist.collab.you')})`
                  : person.fullName}
              </Text>
              <Text style={styles.caption}>
                {t(isTheOwner ? 'pages.playlist.collab.owner' : 'pages.playlist.collab.collaborator')}
              </Text>
            </View>
            {isOwner && !isTheOwner ? (
              <Pressable
                testID={`collaborator-remove-${person._id}`}
                accessibilityRole="button"
                accessibilityLabel={t('pages.playlist.collab.remove', { name: person.fullName })}
                disabled={busy}
                hitSlop={12}
                onPress={() => confirmRemove(person)}>
                <Icon name={icons.close} size={20} color={colors.mutedForeground} />
              </Pressable>
            ) : null}
          </View>
        );
      })}
      {isOwner ? (
        <>
          <Button
            testID="playlist-invite-share"
            title={t('pages.playlist.collab.shareLink')}
            disabled={busy}
            onPress={() => void share()}
          />
          <SheetItem
            testID="playlist-invite-reset"
            icon={icons.retry}
            label={t('pages.playlist.collab.resetLink')}
            disabled={busy}
            onPress={() => void reset()}
          />
          <Text style={styles.caption}>{t('pages.playlist.collab.resetHint')}</Text>
        </>
      ) : null}
      {isPlaylistCollaborator(playlist, userId) ? (
        <SheetItem
          testID="playlist-leave"
          icon={icons.logout}
          label={t('pages.playlist.collab.leave')}
          destructive
          disabled={busy}
          onPress={() => {
            const me = collaborators.find((person) => person._id === userId);
            if (me) confirmRemove(me);
          }}
        />
      ) : null}
    </>
  );
}

const styles = StyleSheet.create({
  top: { paddingTop: spacing.xl },
  body: { paddingHorizontal: spacing.lg, gap: spacing.md },
  title: { ...typography.heading, fontSize: 20, color: colors.foreground },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, minHeight: 48 },
  text: { flex: 1, minWidth: 0 },
  name: { ...typography.body, color: colors.foreground },
  caption: { ...typography.caption, color: colors.mutedForeground },
});
