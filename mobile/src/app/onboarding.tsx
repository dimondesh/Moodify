import { useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  useWindowDimensions,
  View,
} from 'react-native';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { fetchHomeFeedStatus } from '@moodify/shared/api/home';
import {
  fetchOnboardingArtistsPage,
  searchOnboardingArtists,
  type OnboardingArtist,
} from '@moodify/shared/api/onboarding';
import {
  TASTE_ONBOARDING_MAX_ARTISTS as MAX,
  TASTE_ONBOARDING_MIN_ARTISTS as MIN,
} from '@moodify/shared/constants/onboarding';
import { Button } from '@/components/Button';
import { Cover } from '@/components/Cover';
import { Icon, icons } from '@/components/Icon';
import { LoadingState, MessageState } from '@/components/States';
import { DEFAULT_ARTIST_IMAGES } from '@/lib/cdn';
import { queryClient } from '@/lib/queryClient';
import { useAuthStore } from '@/stores/useAuthStore';
import { toast } from '@/stores/useToastStore';
import { colors, radius, spacing, typography } from '@/theme';

const COLUMNS = 3;
const POLL_MS = 1500;
const TIMEOUT_MS = 90_000;
const STEP_MS = 3200;
const STEPS = [
  'onboarding.generatingStep1',
  'onboarding.generatingStep2',
  'onboarding.generatingStep3',
];

const unique = (artists: OnboardingArtist[]) => [
  ...new Map(artists.map((a) => [a._id, a])).values(),
];

/** Waits for the first home feed, then lets the app in (web: useOnboardingFeedGeneration). */
function Generating() {
  const { t } = useTranslation();
  const [step, setStep] = useState(0);

  useEffect(() => {
    const steps = setInterval(() => setStep((s) => (s + 1) % STEPS.length), STEP_MS);
    return () => clearInterval(steps);
  }, []);

  useEffect(() => {
    let cancelled = false;
    const finish = (failed: boolean) => {
      if (failed) toast.error(t('onboarding.generatingFailed'));
      queryClient.removeQueries({ queryKey: ['home'] });
      useAuthStore.getState().finishFeedBuilding();
    };
    const poll = async () => {
      const startedAt = Date.now();
      while (!cancelled) {
        try {
          const { status } = await fetchHomeFeedStatus();
          if (cancelled) return;
          if (status === 'ready' || status === 'failed') return finish(status === 'failed');
        } catch {
          if (!cancelled) finish(true);
          return;
        }
        if (Date.now() - startedAt >= TIMEOUT_MS) return finish(true);
        await new Promise((resolve) => setTimeout(resolve, POLL_MS));
      }
    };
    // The submit request is still on its way until the account stops needing onboarding.
    const start = () => {
      if (!useAuthStore.getState().user?.requiresOnboarding) void poll();
    };
    start();
    const unsubscribe = useAuthStore.subscribe((s, prev) => {
      if (prev.user?.requiresOnboarding && !s.user?.requiresOnboarding) start();
    });
    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, [t]);

  return (
    <View testID="onboarding-generating" style={[styles.screen, styles.center]}>
      <Text accessibilityRole="header" style={styles.title}>
        {t('onboarding.generatingTitle')}
      </Text>
      <Text style={styles.subtitle}>{t('onboarding.generatingSubtitle')}</Text>
      <ActivityIndicator size="large" color={colors.primary} style={styles.spinner} />
      <Text style={styles.step}>{t(STEPS[step])}</Text>
    </View>
  );
}

/** A new account picks artists it likes (web: OnboardingPage). */
export default function OnboardingScreen() {
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const generating = useAuthStore((s) => s.isBuildingFeed);
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [search, setSearch] = useState('');
  const [query, setQuery] = useState('');

  useEffect(() => {
    const timer = setTimeout(() => setQuery(search.trim()), 300);
    return () => clearTimeout(timer);
  }, [search]);

  const suggested = useInfiniteQuery({
    queryKey: ['onboarding-artists'],
    queryFn: ({ pageParam }) => fetchOnboardingArtistsPage(pageParam),
    initialPageParam: 0,
    getNextPageParam: (last, pages) =>
      last.hasMore ? pages.reduce((sum, page) => sum + page.artists.length, 0) : undefined,
    enabled: !query,
  });
  const found = useQuery({
    queryKey: ['onboarding-artists', 'search', query],
    queryFn: () => searchOnboardingArtists(query),
    enabled: Boolean(query),
  });

  const artists = useMemo(
    () =>
      unique(
        query ? (found.data ?? []) : (suggested.data?.pages.flatMap((p) => p.artists) ?? []),
      ),
    [query, found.data, suggested.data],
  );
  const active = query ? found : suggested;

  const toggle = (id: string) => {
    if (!selected.has(id) && selected.size >= MAX) {
      toast.error(t('onboarding.maxArtists', { count: MAX }));
      return;
    }
    const next = new Set(selected);
    if (!next.delete(id)) next.add(id);
    setSelected(next);
  };

  const submit = async () => {
    try {
      await useAuthStore.getState().completeTasteOnboarding([...selected]);
    } catch {
      toast.error(t('onboarding.submitFailed'));
    }
  };

  if (generating) return <Generating />;

  const size = Math.floor((width - spacing.lg * 2 - spacing.md * (COLUMNS - 1)) / COLUMNS);

  return (
    <View style={[styles.screen, { paddingTop: insets.top + spacing.lg }]}>
      <View style={styles.header}>
        <Text accessibilityRole="header" style={styles.title}>
          {t('onboarding.title')}
        </Text>
        <Text style={styles.subtitle}>{t('onboarding.subtitle', { count: MIN })}</Text>
        <Text style={styles.count}>
          {t('onboarding.selectedCount', { selected: selected.size, min: MIN })}
        </Text>
        <TextInput
          testID="onboarding-search"
          value={search}
          onChangeText={setSearch}
          placeholder={t('onboarding.searchPlaceholder')}
          placeholderTextColor={colors.mutedForeground}
          selectionColor={colors.primary}
          autoCorrect={false}
          style={styles.input}
        />
      </View>
      {active.isLoading ? (
        <LoadingState />
      ) : (
        <FlatList
          testID="onboarding-artists"
          data={artists}
          extraData={selected}
          numColumns={COLUMNS}
          keyExtractor={(artist) => artist._id}
          style={styles.flex}
          contentContainerStyle={styles.list}
          columnWrapperStyle={styles.columns}
          keyboardDismissMode="on-drag"
          keyboardShouldPersistTaps="handled"
          onEndReachedThreshold={0.5}
          onEndReached={() => {
            if (!query && suggested.hasNextPage && !suggested.isFetchingNextPage) {
              void suggested.fetchNextPage();
            }
          }}
          renderItem={({ item }) => {
            const isSelected = selected.has(item._id);
            return (
              <Pressable
                testID={`onboarding-artist-${item._id}`}
                accessibilityRole="checkbox"
                accessibilityState={{ checked: isSelected }}
                accessibilityLabel={item.name}
                onPress={() => toggle(item._id)}
                style={{ width: size, opacity: isSelected ? 1 : 0.75 }}>
                <Cover
                  images={item.images?.length ? item.images : DEFAULT_ARTIST_IMAGES}
                  size={size}
                  rounded={size / 2}
                />
                {isSelected ? (
                  <View style={styles.check}>
                    <Icon name={icons.check} size={16} color="#000" />
                  </View>
                ) : null}
                <Text numberOfLines={2} style={styles.artist}>
                  {item.name}
                </Text>
              </Pressable>
            );
          }}
          ListEmptyComponent={
            active.isError ? (
              <MessageState
                message={t('errors.loadingFailed')}
                onRetry={() => void active.refetch()}
              />
            ) : (
              <MessageState
                message={t(query ? 'onboarding.noSearchResults' : 'onboarding.noArtists')}
              />
            )
          }
          ListFooterComponent={suggested.isFetchingNextPage ? <LoadingState /> : undefined}
        />
      )}
      <View style={[styles.footer, { paddingBottom: insets.bottom + spacing.sm }]}>
        <Button
          testID="onboarding-continue"
          title={t('onboarding.continue')}
          disabled={selected.size < MIN}
          onPress={() => void submit()}
        />
        <Pressable
          testID="onboarding-logout"
          accessibilityRole="button"
          hitSlop={8}
          onPress={() => void useAuthStore.getState().logout()}
          style={styles.logout}>
          <Text style={styles.subtitle}>{t('topbar.logout')}</Text>
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  flex: { flex: 1 },
  center: { alignItems: 'center', justifyContent: 'center', padding: spacing.xxl, gap: spacing.md },
  header: { paddingHorizontal: spacing.lg, gap: spacing.sm, paddingBottom: spacing.md },
  title: { ...typography.title, fontSize: 24, color: colors.foreground, textAlign: 'center' },
  subtitle: { ...typography.body, fontSize: 14, color: colors.mutedForeground, textAlign: 'center' },
  count: { ...typography.label, color: colors.primary, textAlign: 'center' },
  input: {
    height: 44,
    fontSize: 16,
    paddingHorizontal: spacing.lg,
    borderRadius: radius.full,
    backgroundColor: colors.card,
    color: colors.foreground,
  },
  list: { flexGrow: 1, paddingHorizontal: spacing.lg, paddingBottom: spacing.lg },
  columns: { gap: spacing.md, marginBottom: spacing.lg },
  check: {
    position: 'absolute',
    right: 4,
    top: 4,
    width: 28,
    height: 28,
    borderRadius: 14,
    backgroundColor: colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  artist: { ...typography.label, fontSize: 13, color: colors.foreground, textAlign: 'center', marginTop: spacing.sm },
  footer: { paddingHorizontal: spacing.lg, paddingTop: spacing.sm, gap: spacing.sm },
  logout: { alignSelf: 'center', paddingVertical: spacing.xs },
  spinner: { marginVertical: spacing.xl },
  step: { ...typography.heading, color: colors.primary, textAlign: 'center' },
});
