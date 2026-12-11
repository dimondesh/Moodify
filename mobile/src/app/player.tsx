import { useEffect, useState } from 'react';
import {
  ActionSheetIOS,
  ActivityIndicator,
  Alert,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import { router } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { GestureDetector, useNativeGesture } from 'react-native-gesture-handler';
import Animated, { Easing, useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { PlaybackRatePreset } from '@moodify/shared/lib/playbackRate';
import { Icon, icons, type IconName } from '@/components/Icon';
import { CoverCarousel } from '@/components/player/CoverCarousel';
import { LyricsPreview } from '@/components/player/LyricsPreview';
import { LikeButton } from '@/components/player/LikeButton';
import { PlayPauseIcon } from '@/components/player/PlayPauseIcon';
import { SeekBar } from '@/components/player/SeekBar';
import { Slider } from '@/components/Slider';
import { useHeldValue } from '@/hooks/useHeldValue';
import { useReducedMotion } from '@/hooks/useReducedMotion';
import { useSwipeDownToClose } from '@/hooks/useSwipeDownToClose';
import { openAlbum, openArtist, openPlaylist } from '@/lib/navigation';
import { artistNames } from '@/player/format';
import { cycleRepeatMode, usePlayerControlsState, useShowSparkles } from '@/player/hooks';
import { selectPlaybackRate, useAudioSettingsStore } from '@/player/useAudioSettingsStore';
import { localPath } from '@/offline/db';
import { useNetworkStore } from '@/offline/network';
import { useOfflineStore } from '@/offline/useOfflineStore';
import { usePlayerStore } from '@/player/usePlayerStore';
import { openSongOptions } from '@/stores/useSongSheetStore';
import { colors, radius, spacing, typography } from '@/theme';

function ControlButton({
  icon,
  onPress,
  disabled,
  active,
  size = 24,
  label,
  testID,
}: {
  icon: IconName;
  onPress: () => void;
  disabled?: boolean;
  active?: boolean;
  size?: number;
  label: string;
  testID?: string;
}) {
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled, selected: active }}
      disabled={disabled}
      hitSlop={8}
      onPress={onPress}
      style={({ pressed }) => [styles.control, (pressed || disabled) && styles.dimmed]}>
      <Icon name={icon} color={active ? colors.primary : colors.foreground} size={size} />
    </Pressable>
  );
}

const RATE_PRESETS: PlaybackRatePreset[] = ['slowed', 'normal', 'spedUp'];
const presetLabelKey: Record<PlaybackRatePreset, string> = {
  slowed: 'settings.playbackPresetSlowed',
  normal: 'settings.playbackPresetNormal',
  spedUp: 'settings.playbackPresetSpedUp',
  custom: 'settings.playbackPresetCustom',
};

/** How much of the lyrics card shows under the controls. */
const LYRICS_PEEK = 64;

/** Full-screen player (web: the mobile drawer in PlaybackControls.tsx). */
export default function PlayerScreen() {
  const { t } = useTranslation();
  const { width, height } = useWindowDimensions();
  const song = usePlayerStore((s) => s.currentSong);
  const isPlaying = usePlayerStore((s) => s.isPlaying);
  const context = usePlayerStore((s) => s.currentPlaybackContext);
  const instrumentalMode = usePlayerStore((s) => s.instrumentalMode);
  const isInstrumentalLoading = usePlayerStore((s) => s.isInstrumentalLoading);
  const offline = useNetworkStore((s) => s.isOffline);
  const stemUrl = usePlayerStore((s) => s.currentSong?.instrumentalAudioUrl);
  // Offline only a downloaded instrumental can play.
  const stemOnDisk = useOfflineStore(() => Boolean(stemUrl && localPath(stemUrl)));
  const stemBlocked = offline && !stemOnDisk;
  const { togglePlay, playNext, playPrevious, toggleShuffle, toggleInstrumental } =
    usePlayerStore.getState();
  const controls = usePlayerControlsState();
  const showSparkles = useShowSparkles();
  const rate = useAudioSettingsStore(selectPlaybackRate);
  const reverbEnabled = useAudioSettingsStore((s) => s.reverbEnabled);
  // A boolean: dragging the mix must not re-render the whole player.
  const reverbActive = useAudioSettingsStore((s) => s.reverbMix > 0);
  const [reverbOpen, setReverbOpen] = useState(false);
  const reducedMotion = useReducedMotion();
  // Plain padding, not SafeAreaView: its insets would shift while dragging.
  const insets = useSafeAreaInsets();
  const scroll = useNativeGesture({});
  const swipe = useSwipeDownToClose(scroll);
  const [viewport, setViewport] = useState(0);
  const hasLyrics = Boolean(song?.lyrics);
  const albumTitle = useHeldValue(song?.albumTitle);
  const accent = useHeldValue(song?.coverAccentHex ?? undefined);

  // Nothing to show (queue cleared, signed out): close.
  useEffect(() => {
    if (!song && router.canGoBack()) router.back();
  }, [song]);
  if (!song) return null;

  const shuffleLabel =
    controls.shuffleMode === 'smart'
      ? t('player.smartShuffle')
      : controls.shuffleMode === 'regular'
        ? t('player.shuffleOn')
        : t('player.shuffleOff');

  const openSongAlbum = () => {
    if (song.albumId) openAlbum(song.albumId, { fromModal: true });
  };
  // The header names what a tap opens: the playlist, album or artist being
  // played, else the song's album.
  const source =
    context?.entityId && context.entityTitle && context.type !== 'song' ? context : null;
  const headerTitle = source?.entityTitle || albumTitle || t('player.nowPlaying');
  const openHeader = () => {
    if (!source) return openSongAlbum();
    const open =
      source.type === 'playlist' ? openPlaylist : source.type === 'artist' ? openArtist : openAlbum;
    open(source.entityId!, { fromModal: true });
  };

  const chooseSpeed = () => {
    const { setPlaybackRateEnabled, setPlaybackRatePreset } = useAudioSettingsStore.getState();
    const labels = RATE_PRESETS.map((p) => t(presetLabelKey[p]));
    const apply = (index: number) => {
      const preset = RATE_PRESETS[index];
      if (!preset) return;
      setPlaybackRatePreset(preset);
      setPlaybackRateEnabled(preset !== 'normal');
    };
    if (Platform.OS === 'ios') {
      ActionSheetIOS.showActionSheetWithOptions(
        { title: t('settings.playbackSpeed'), options: [...labels, t('mobile.cancel')], cancelButtonIndex: labels.length },
        apply,
      );
    } else {
      Alert.alert(t('settings.playbackSpeed'), undefined, [
        ...labels.map((text, i) => ({ text, onPress: () => apply(i) })),
        { text: t('mobile.cancel'), style: 'cancel' as const },
      ]);
    }
  };

  // Everything below the cover takes ~430 pt plus the safe areas: on short
  // phones (SE) the cover shrinks instead of pushing the controls off screen.
  const coverSize = Math.max(160, Math.min(width - spacing.xl * 2, 420, height - 470));

  return (
    <GestureDetector gesture={swipe.gesture}>
      <Animated.View
        style={[styles.safe, { paddingTop: insets.top }, swipe.style]}>
        <Animated.View
          style={[StyleSheet.absoluteFill, !reducedMotion && styles.accent, { backgroundColor: accent || colors.card }]}
        />
        <View style={[StyleSheet.absoluteFill, styles.shade]} />

        <View style={styles.header}>
          <ControlButton
            testID="player-close"
            icon={icons.chevronDown}
            label={t('player.close')}
            onPress={() => router.back()}
          />
          <Text
            testID="player-context"
            numberOfLines={1}
            style={styles.context}
            accessibilityRole="link"
            onPress={openHeader}>
            {headerTitle.toUpperCase()}
          </Text>
          <ControlButton
            testID="player-more"
            icon={icons.more}
            label={t('mobile.more')}
            onPress={() => openSongOptions(song)}
          />
        </View>

        <GestureDetector gesture={scroll}>
          <ScrollView
            testID="player-scroll"
            // The inset is inside the content: the lyrics card runs to the screen edge.
            contentContainerStyle={{ paddingBottom: insets.bottom }}
            // No rubber band: a drag down at the top closes the player.
            bounces={false}
            overScrollMode="never"
            showsVerticalScrollIndicator={false}
            scrollEventThrottle={16}
            onScroll={(e) => swipe.scrollY.set(e.nativeEvent.contentOffset.y)}
            onLayout={(e) => setViewport(e.nativeEvent.layout.height)}>
        {/* Same height with or without lyrics, so the controls never shift between tracks. */}
        <View style={[styles.body, { minHeight: viewport - LYRICS_PEEK - insets.bottom }]}>
          <CoverCarousel size={coverSize} canNext={!controls.isNextDisabled} />

          <View style={styles.titleRow}>
            <View style={styles.titleText}>
              <Text
                testID="player-title"
                numberOfLines={1}
                style={styles.title}
                accessibilityRole="link"
                onPress={openSongAlbum}>
                {song.title}
              </Text>
              <View style={styles.artistRow}>
                {showSparkles ? <Icon name={icons.sparkles} color={colors.primary} size={14} /> : null}
                <Text
                  numberOfLines={1}
                  style={styles.artist}
                  accessibilityRole="link"
                  // Several artists: the sheet lets the user pick one.
                  onPress={() =>
                    song.artist.length === 1
                      ? openArtist(song.artist[0]._id, { fromModal: true })
                      : openSongOptions(song)
                  }>
                  {artistNames(song)}
                </Text>
              </View>
            </View>
            <LikeButton song={song} size={30} />
          </View>

          <SeekBar />

          <View style={styles.controls}>
            <ControlButton
              testID="player-shuffle"
              icon={controls.shuffleMode === 'smart' ? icons.smartShuffle : icons.shuffle}
              label={shuffleLabel}
              active={controls.shuffleMode !== 'off'}
              disabled={controls.isAutoplayActive}
              onPress={toggleShuffle}
            />
            <ControlButton
              testID="player-previous"
              icon={icons.previous}
              size={28}
              label={t('mobile.previous')}
              disabled={controls.isPrevDisabled}
              onPress={() => void playPrevious()}
            />
            <Pressable
              testID="player-toggle"
              accessibilityRole="button"
              accessibilityLabel={t(isPlaying ? 'mobile.pause' : 'mobile.play')}
              onPress={togglePlay}
              style={({ pressed }) => [styles.playButton, pressed && styles.dimmed]}>
              <PlayPauseIcon size={30} />
            </Pressable>
            <ControlButton
              testID="player-next"
              icon={icons.next}
              size={28}
              label={t('mobile.next')}
              disabled={controls.isNextDisabled}
              onPress={() => void playNext()}
            />
            <ControlButton
              testID="player-repeat"
              icon={controls.repeatMode === 'one' ? icons.repeatOne : icons.repeat}
              label={t('player.toggleRepeat')}
              active={controls.repeatMode !== 'off'}
              disabled={controls.isAutoplayActive}
              onPress={cycleRepeatMode}
            />
          </View>

          {/* One block: the folded reverb row adds no gap. */}
          <View>
          <View style={styles.extras}>
            <Pressable
              testID="player-instrumental"
              accessibilityRole="button"
              accessibilityLabel={t(isInstrumentalLoading ? 'player.instrumentalGenerating' : 'player.instrumental')}
              accessibilityState={{
                selected: instrumentalMode && !stemBlocked,
                busy: isInstrumentalLoading,
                disabled: stemBlocked,
              }}
              disabled={stemBlocked}
              onPress={() => void toggleInstrumental()}
              style={({ pressed }) => [
                styles.chip,
                instrumentalMode && !stemBlocked && styles.chipActive,
                (pressed || stemBlocked) && styles.dimmed,
              ]}>
              {isInstrumentalLoading ? (
                <ActivityIndicator size="small" color={colors.foreground} />
              ) : (
                <Icon name={icons.instrumental} size={16} color={colors.foreground} />
              )}
              <Text style={styles.chipText}>
                {t(isInstrumentalLoading ? 'mobile.generating' : 'player.instrumental')}
              </Text>
            </Pressable>
            <Pressable
              testID="player-speed"
              accessibilityRole="button"
              accessibilityLabel={t('settings.playbackSpeed')}
              onPress={chooseSpeed}
              style={({ pressed }) => [styles.chip, rate !== 1 && styles.chipActive, pressed && styles.dimmed]}>
              <Icon name={icons.speed} size={16} color={colors.foreground} />
              <Text style={styles.chipText}>{`${Number(rate.toFixed(2))}×`}</Text>
            </Pressable>
            {reverbEnabled ? (
              // Web: the Waves button next to the volume, a mix slider in its menu.
              <Pressable
                testID="player-reverb"
                accessibilityRole="button"
                accessibilityLabel={t('player.reverb')}
                accessibilityState={{ expanded: reverbOpen }}
                onPress={() => setReverbOpen(!reverbOpen)}
                style={({ pressed }) => [
                  styles.chip,
                  styles.iconChip,
                  reverbActive && styles.chipActive,
                  pressed && styles.dimmed,
                ]}>
                <Icon name={icons.reverb} size={16} color={colors.foreground} />
              </Pressable>
            ) : null}
            <View style={styles.spacer} />
            <ControlButton
              testID="player-queue"
              icon={icons.queue}
              label={t('player.queue.title')}
              onPress={() => router.push('/queue')}
            />
          </View>
          {reverbEnabled ? <ReverbMix open={reverbOpen} /> : null}
          </View>
        </View>
        {hasLyrics ? (
          // Slides in when it appears, and stays put between tracks that have lyrics.
          <Animated.View style={[styles.preview, !reducedMotion && styles.slideIn]}>
            <LyricsPreview />
          </Animated.View>
        ) : null}
          </ScrollView>
        </GestureDetector>
      </Animated.View>
    </GestureDetector>
  );
}

const REVERB_ROW_HEIGHT = 44;

/**
 * Web: the mix slider in the Waves button's menu. Unfolds under the extras
 * row (height, fade, slight drop); Reduce Motion makes it instant
 * (ReducedMotionConfig in the root layout).
 */
function ReverbMix({ open }: { open: boolean }) {
  const { t } = useTranslation();
  const mix = useAudioSettingsStore((s) => s.reverbMix);
  const progress = useSharedValue(open ? 1 : 0);
  useEffect(() => {
    progress.set(withTiming(open ? 1 : 0, { duration: 220, easing: Easing.out(Easing.cubic) }));
  }, [open, progress]);
  const style = useAnimatedStyle(() => ({
    height: progress.value * REVERB_ROW_HEIGHT,
    opacity: progress.value,
    transform: [{ translateY: (progress.value - 1) * 8 }],
  }));
  const percent = Math.round(mix * 100);
  return (
    <Animated.View
      style={[styles.reverbClip, style]}
      pointerEvents={open ? 'auto' : 'none'}
      accessibilityElementsHidden={!open}
      importantForAccessibility={open ? 'auto' : 'no-hide-descendants'}>
      <View style={styles.reverbRow}>
        <Text style={styles.reverbLabel}>{t('player.reverb')}</Text>
        <Slider
          testID="player-reverb-mix"
          label={t('player.reverb')}
          value={percent}
          min={0}
          max={100}
          step={1}
          onChange={(v) => useAudioSettingsStore.getState().setReverbMix(v / 100)}
          style={styles.reverbSlider}
        />
        <Text style={styles.reverbValue}>{`${percent}%`}</Text>
      </View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.background },
  // The colour flows from one track's to the next.
  accent: { transitionProperty: 'backgroundColor', transitionDuration: 600 },
  shade: { backgroundColor: 'rgba(0,0,0,0.55)' },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: spacing.md,
    paddingTop: spacing.sm,
  },
  context: {
    ...typography.caption,
    flex: 1,
    textAlign: 'center',
    color: colors.mutedForeground,
    fontWeight: '600',
    letterSpacing: 0.5,
  },
  body: {
    paddingHorizontal: spacing.xl,
    paddingVertical: spacing.md,
    justifyContent: 'center',
    gap: spacing.xl,
  },
  preview: { paddingHorizontal: spacing.lg, paddingBottom: spacing.lg },
  // As the web: slide-in-from-bottom-8 fade-in, 700ms ease-out.
  slideIn: {
    animationName: { from: { opacity: 0, transform: [{ translateY: 32 }] }, to: { opacity: 1, transform: [{ translateY: 0 }] } },
    animationDuration: 700,
    animationTimingFunction: 'ease-out',
  },
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  titleText: { flex: 1, minWidth: 0 },
  title: { ...typography.heading, fontSize: 22, color: colors.foreground },
  artistRow: { flexDirection: 'row', alignItems: 'center', gap: 4, marginTop: 2 },
  artist: { ...typography.body, color: colors.mutedForeground, flexShrink: 1 },
  controls: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  control: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  playButton: {
    width: 68,
    height: 68,
    borderRadius: 34,
    backgroundColor: colors.foreground,
    alignItems: 'center',
    justifyContent: 'center',
  },
  dimmed: { opacity: 0.5 },
  extras: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  spacer: { flex: 1 },
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    height: 36,
    paddingHorizontal: spacing.md,
    borderRadius: radius.full,
    backgroundColor: 'rgba(255,255,255,0.1)',
  },
  chipActive: { backgroundColor: colors.primary },
  iconChip: { width: 36, paddingHorizontal: 0, justifyContent: 'center' },
  reverbClip: { overflow: 'hidden' },
  reverbRow: {
    height: REVERB_ROW_HEIGHT,
    paddingTop: spacing.sm,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
  },
  reverbLabel: { ...typography.label, fontSize: 13, color: colors.mutedForeground },
  reverbSlider: { flex: 1 },
  reverbValue: {
    ...typography.label,
    fontSize: 13,
    color: colors.foreground,
    minWidth: 40,
    textAlign: 'right',
    fontVariant: ['tabular-nums'],
  },
  chipText: { ...typography.label, fontSize: 13, color: colors.foreground },
});
