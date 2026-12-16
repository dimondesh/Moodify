import { useEffect, useState } from 'react';
import { ScrollView, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { isAxiosError } from 'axios';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { getHubDisplayName } from '@moodify/shared/lib/entityDisplay';
import type { DisplayItem, HubDetailResponse } from '@moodify/shared/types';
import { CollectionTopBar } from '@/components/CollectionTopBar';
import { EntityCarousel } from '@/components/EntityCarousel';
import { HubChips } from '@/components/HubChips';
import { LoadingState, MessageState } from '@/components/States';
import { useHub } from '@/hooks/queries';
import { useTranslate } from '@/hooks/useTranslate';
import { openList } from '@/lib/navigation';
import { colors, fadeGradient, spacing, typography } from '@/theme';
import { useTabBarInset } from '@/components/Glass';

const REVEAL = 120;

/** Style and language filters, kept in the route like the web keeps them in the URL. */
function Filters({
  hub,
  style,
  language,
}: {
  hub: HubDetailResponse['hub'];
  style: string | null;
  language: string | null;
}) {
  const { t, i18n } = useTranslation();
  const translate = useTranslate();
  // An empty param reads as "no filter".
  const setFilter = (key: 'style' | 'language', value: string | null) =>
    router.setParams({ [key]: value ?? '' });
  const languages = hub.languages.filter((l) => l.trackCount > 0);

  return (
    <View style={styles.filters}>
      <HubChips
        testID="hub-style"
        allLabel={t('hubpage.allStyles')}
        selected={style}
        onSelect={(value) => setFilter('style', value)}
        chips={hub.styles.map((chip) => ({
          value: chip.slug,
          label: getHubDisplayName(
            { name: chip.slug, localizedNames: chip.localizedNames },
            i18n.language,
            translate,
          ),
          disabled: chip.trackCount === 0,
        }))}
      />
      {language || languages.length > 1 ? (
        <HubChips
          testID="hub-language"
          label={t('hubpage.language')}
          allLabel={t('hubpage.allLanguages')}
          selected={language}
          onSelect={(value) => setFilter('language', value)}
          chips={hub.languages.map((chip) => ({
            value: chip.code,
            label: t(`hubpage.languages.${chip.code}`, { defaultValue: chip.code.toUpperCase() }),
            disabled: chip.trackCount === 0,
          }))}
        />
      ) : null}
    </View>
  );
}

const tag = (items: object[], itemType: DisplayItem['itemType']) =>
  items.map((item) => ({ songs: [], ...item, itemType }) as unknown as DisplayItem);

/** A shelf per top style, then albums, artists and mixes (no single tracks). */
function Sections({ data }: { data: HubDetailResponse }) {
  const { t, i18n } = useTranslation();
  const translate = useTranslate();
  const sections = [
    { title: t('hubpage.albums'), section: data.albums, itemType: 'album' },
    { title: t('hubpage.artists'), section: data.artists, itemType: 'artist' },
    { title: t('hubpage.mixes'), section: data.playlists, itemType: 'playlist' },
  ] as const;
  // A chip counts tracks, the rows need whole releases: a filter can leave none.
  const isEmpty = sections.every(({ section }) => !section.total);

  return (
    <>
      {isEmpty ? <Text style={styles.empty}>{t('hubpage.empty')}</Text> : null}
      {data.styleSections.map((section) => (
        <EntityCarousel
          key={section.slug}
          title={getHubDisplayName(
            { name: section.slug, localizedNames: section.localizedNames },
            i18n.language,
            translate,
          )}
          items={tag(section.albums, 'album')}
        />
      ))}
      {sections.map(({ title, section, itemType }) => (
        <EntityCarousel
          key={itemType}
          title={title}
          items={tag(section.preview, itemType)}
          onShowAll={
            section.total > section.preview.length
              ? () => openList(title, tag(section.items, itemType))
              : undefined
          }
        />
      ))}
    </>
  );
}

export default function HubScreen() {
  const tabBar = useTabBarInset();
  const { t, i18n } = useTranslation();
  const translate = useTranslate();
  const insets = useSafeAreaInsets();
  const { height } = useWindowDimensions();
  // `moodify://hub/<id>?style=…&language=…`
  const params = useLocalSearchParams<{ id: string; style?: string; language?: string }>();
  const style = params.style || null;
  const language = params.language || null;
  const query = useHub(params.id, { style, language });
  // An old link can name a filter the hub no longer has (400): show the whole hub.
  const badFilter =
    Boolean(style || language) && isAxiosError(query.error) && query.error.response?.status === 400;
  useEffect(() => {
    if (badFilter) router.setParams({ style: '', language: '' });
  }, [badFilter]);
  const hub = query.data?.hub;
  const name = hub ? getHubDisplayName(hub, i18n.language, translate) : '';
  const [scrolled, setScrolled] = useState(false);

  return (
    <View style={styles.screen}>
      {query.data && hub ? (
        <ScrollView
          testID="hub-page"
          contentContainerStyle={[styles.content, { paddingBottom: spacing.xxl + tabBar }]}
          scrollEventThrottle={32}
          onScroll={(e) => setScrolled(e.nativeEvent.contentOffset.y > REVEAL)}>
          <View
            pointerEvents="none"
            style={[
              styles.gradient,
              {
                height: height * 0.6,
                experimental_backgroundImage: fadeGradient(hub.accentColor),
              },
            ]}
          />
          <View style={[styles.hero, { paddingTop: insets.top + 80 }]}>
            <Text testID="hub-name" accessibilityRole="header" style={styles.name}>
              {name}
            </Text>
          </View>
          <Filters hub={hub} style={style} language={language} />
          {/* A new filter starts its rows from the left. */}
          <View
            key={`${query.data.filters.style}-${query.data.filters.language}`}
            style={query.isPlaceholderData && styles.stale}>
            <Sections data={query.data} />
          </View>
        </ScrollView>
      ) : query.isPending || badFilter ? (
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
  filters: { gap: spacing.sm },
  stale: { opacity: 0.5 },
  empty: {
    ...typography.body,
    color: colors.mutedForeground,
    textAlign: 'center',
    padding: spacing.xxl,
  },
});
