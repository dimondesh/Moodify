import { FlatList, StyleSheet, View } from 'react-native';
import { useLocalSearchParams } from 'expo-router';
import { useTranslation } from 'react-i18next';
import type { ProfileListItem } from '@moodify/shared/api/profile';
import { MediaRow } from '@/components/MediaRow';
import { StackHeader } from '@/components/StackHeader';
import { LoadingState, MessageState } from '@/components/States';
import { useUserList } from '@/hooks/queries';
import { DEFAULT_ARTIST_IMAGES, DEFAULT_PLAYLIST_IMAGES, DEFAULT_USER_IMAGES } from '@/lib/cdn';
import { openArtist, openPlaylist, openUser, type UserListKind } from '@/lib/navigation';
import { colors, spacing } from '@/theme';
import { useTabBarInset } from '@/components/Glass';

const TITLES: Record<UserListKind, string> = {
  followers: 'pages.profile.followersSection',
  following: 'pages.profile.followingSection',
  playlists: 'pages.profile.playlistsSection',
};

const KINDS = {
  user: { label: 'sidebar.subtitle.user', images: DEFAULT_USER_IMAGES, open: openUser },
  artist: { label: 'sidebar.subtitle.artist', images: DEFAULT_ARTIST_IMAGES, open: openArtist },
  playlist: {
    label: 'sidebar.subtitle.playlist',
    images: DEFAULT_PLAYLIST_IMAGES,
    open: openPlaylist,
  },
};

/** Followers, following or public playlists of a user (web: DisplayListPage). */
export default function UserListScreen() {
  const tabBar = useTabBarInset();
  const { t } = useTranslation();
  const { userId, kind } = useLocalSearchParams<{ userId: string; kind: UserListKind }>();
  const query = useUserList(userId, kind);

  const render = (item: ProfileListItem & { title?: string }) => {
    const entity = KINDS[item.type] ?? KINDS.user;
    return (
      <MediaRow
        title={item.name ?? item.title ?? ''}
        subtitle={t(entity.label)}
        images={item.images?.length ? item.images : entity.images}
        round={entity !== KINDS.playlist}
        onPress={() => entity.open(item._id)}
      />
    );
  };

  return (
    <View style={styles.screen}>
      <StackHeader title={t(TITLES[kind] ?? 'pages.displayList.title')} />
      {query.isPending ? (
        <LoadingState />
      ) : (
        <FlatList
          testID="user-list"
          data={query.data ?? []}
          keyExtractor={(item) => item._id}
          contentContainerStyle={[styles.list, { paddingBottom: spacing.xxl + tabBar }]}
          renderItem={({ item }) => render(item)}
          ListEmptyComponent={
            query.isError ? (
              <MessageState
                message={t('errors.loadingFailed')}
                onRetry={() => void query.refetch()}
              />
            ) : (
              <MessageState message={t('common.noData')} />
            )
          }
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  list: { flexGrow: 1, paddingHorizontal: spacing.lg, paddingBottom: spacing.xxl },
});
