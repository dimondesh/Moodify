import { FlatList, StyleSheet, View } from 'react-native';
import { useLocalSearchParams } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { LikeButton } from '@/components/player/LikeButton';
import { SongRow } from '@/components/SongRow';
import { StackHeader } from '@/components/StackHeader';
import { LoadingState, MessageState } from '@/components/States';
import { useTopTracks } from '@/hooks/queries';
import { playFromList } from '@/lib/play';
import { colors, spacing } from '@/theme';
import { useTabBarInset } from '@/components/Glass';

/** A user's most played tracks this month; the profile links here (phase 3c). */
export default function TopTracksScreen() {
  const tabBar = useTabBarInset();
  const { t } = useTranslation();
  const { userId } = useLocalSearchParams<{ userId: string }>();
  const query = useTopTracks(userId);
  const tracks = query.data ?? [];

  return (
    <View style={styles.screen}>
      <StackHeader title={t('pages.profile.topTracksThisMonth')} />
      {query.isPending ? (
        <LoadingState />
      ) : query.isError ? (
        <MessageState
          message={t('pages.profile.topTracksError')}
          onRetry={() => void query.refetch()}
        />
      ) : (
        <FlatList
          testID="top-tracks"
          data={tracks}
          keyExtractor={(song, index) => `${song._id}-${index}`}
          contentContainerStyle={[styles.list, { paddingBottom: spacing.xxl + tabBar }]}
          renderItem={({ item, index }) => (
            <SongRow
              song={item}
              index={index + 1}
              right={<LikeButton song={item} size={22} />}
              onPress={() => playFromList(tracks, index)}
            />
          )}
          ListEmptyComponent={<MessageState message={t('pages.profile.noTopTracksThisMonth')} />}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  list: { flexGrow: 1, paddingLeft: spacing.lg, paddingRight: spacing.sm, paddingBottom: spacing.xxl },
});
