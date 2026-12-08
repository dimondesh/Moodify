import { useState } from 'react';
import { ScrollView, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { useLocalSearchParams } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { getHubDisplayName } from '@moodify/shared/lib/entityDisplay';
import type { DisplayItem, HubDetailResponse } from '@moodify/shared/types';
import { CollectionTopBar } from '@/components/CollectionTopBar';
import { EntityCarousel } from '@/components/EntityCarousel';
import { LoadingState, MessageState } from '@/components/States';
import { useHub } from '@/hooks/queries';
import { useTranslate } from '@/hooks/useTranslate';
import { openList } from '@/lib/navigation';
import { colors, spacing } from '@/theme';

const REVEAL = 120;
// Eased alpha every 10%: a linear fade shows a visible edge where the color ends.
const FADE = ['ff', 'f7', 'e6', 'c7', 'a1', '78', '52', '30', '17', '08', '00'];

function Sections({ data }: { data: HubDetailResponse }) {
  const { t } = useTranslation();
  const sections = [
    { title: t('hubpage.albums'), section: data.albums, itemType: 'album' },
    { title: t('hubpage.artists'), section: data.artists, itemType: 'artist' },
    { title: t('hubpage.playlists'), section: data.playlists, itemType: 'playlist' },
  ] as const;
  return sections.map(({ title, section, itemType }) => {
    const tag = (items: object[] = []) =>
      items.map((item) => ({ songs: [], ...item, itemType }) as unknown as DisplayItem);
    const preview = tag(section?.preview);
    return (
      <EntityCarousel
        key={itemType}
        title={title}
        items={preview}
        onShowAll={
          (section?.total ?? 0) > preview.length
            ? () => openList(title, tag(section.items))
            : undefined
        }
      />
    );
  });
}

export default function HubScreen() {
  const { t, i18n } = useTranslation();
  const translate = useTranslate();
  const insets = useSafeAreaInsets();
  const { height } = useWindowDimensions();
  const { id } = useLocalSearchParams<{ id: string }>();
  const query = useHub(id);
  const hub = query.data?.hub;
  const name = hub ? getHubDisplayName(hub, i18n.language, translate) : '';
  const [scrolled, setScrolled] = useState(false);

  return (
    <View style={styles.screen}>
      {query.data && hub ? (
        <ScrollView
          testID="hub-page"
          contentContainerStyle={styles.content}
          scrollEventThrottle={32}
          onScroll={(e) => setScrolled(e.nativeEvent.contentOffset.y > REVEAL)}>
          <View
            pointerEvents="none"
            style={[
              styles.gradient,
              {
                height: height * 0.6,
                experimental_backgroundImage: `linear-gradient(to bottom, ${FADE.map((alpha, i) => `${hub.accentColor}${alpha} ${i * 10}%`).join(', ')})`,
              },
            ]}
          />
          <View style={[styles.hero, { paddingTop: insets.top + 80 }]}>
            <Text testID="hub-name" accessibilityRole="header" style={styles.name}>
              {name}
            </Text>
          </View>
          <Sections data={query.data} />
        </ScrollView>
      ) : query.isPending ? (
        <LoadingState />
      ) : (
        <MessageState message={t('hubpage.notFound')} onRetry={() => void query.refetch()} />
      )}
      <CollectionTopBar title={name} solid={scrolled} />
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  content: { paddingBottom: spacing.xxl },
  gradient: { position: 'absolute', top: 0, left: 0, right: 0 },
  hero: { paddingHorizontal: spacing.lg, paddingBottom: spacing.lg },
  name: { fontSize: 40, fontWeight: '700', color: colors.foreground },
});
