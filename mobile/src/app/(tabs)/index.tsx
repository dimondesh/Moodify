import { ActivityIndicator, FlatList, StyleSheet, Text } from 'react-native';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import type { Song } from '@moodify/shared/types';
import { Screen } from '@/components/Screen';
import { SongRow } from '@/components/SongRow';
import { http } from '@/lib/api';
import { usePlayerStore } from '@/player/usePlayerStore';
import { useAuthStore } from '@/stores/useAuthStore';
import { colors, spacing, typography } from '@/theme';

function greetingKey(hour: number) {
  if (hour < 12) return 'greetings.morning';
  if (hour < 18) return 'greetings.afternoon';
  return 'greetings.evening';
}

/**
 * Placeholder until phase 3a (HomePage): trending songs, so the player can be
 * used before the real screens exist.
 */
export default function HomeScreen() {
  const { t } = useTranslation();
  const user = useAuthStore((s) => s.user);
  const trending = useQuery({
    queryKey: ['mobile', 'trendingSongs'],
    queryFn: async () => (await http.get<Song[]>('/songs/trending')).data,
  });
  const songs = trending.data ?? [];

  return (
    <Screen title={t(greetingKey(new Date().getHours()))}>
      <FlatList
        testID="home-trending"
        data={songs}
        keyExtractor={(s) => s._id}
        contentContainerStyle={styles.list}
        ListHeaderComponent={
          <>
            {user ? (
              <Text testID="home-signed-in" style={styles.muted}>
                {t('mobile.signedInAs', { name: user.fullName })}
              </Text>
            ) : null}
            <Text style={styles.heading}>{t('homepage.trendingSongs')}</Text>
          </>
        }
        renderItem={({ item, index }) => (
          <SongRow song={item} onPress={() => void usePlayerStore.getState().playAlbum(songs, index)} />
        )}
        ListEmptyComponent={
          trending.isPending ? (
            <ActivityIndicator color={colors.mutedForeground} />
          ) : (
            <Text style={styles.muted}>{t('errors.loadingFailed')}</Text>
          )
        }
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  list: { paddingBottom: spacing.xxl },
  heading: { ...typography.heading, color: colors.foreground, marginTop: spacing.lg, marginBottom: spacing.sm },
  muted: { ...typography.body, color: colors.mutedForeground },
});
