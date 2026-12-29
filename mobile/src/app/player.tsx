import { useEffect, useState, type ReactNode } from 'react';
import {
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
import { Icon, icons, type IconName } from '@/components/Icon';
import { InstrumentalChip } from '@/components/player/InstrumentalChip';
import { CoverCarousel } from '@/components/player/CoverCarousel';
import { LyricsPreview } from '@/components/player/LyricsPreview';
import { LikeButton } from '@/components/player/LikeButton';
import { SeekBar } from '@/components/player/SeekBar';
import { SpeedRuler } from '@/components/player/SpeedRuler';
import { Slider } from '@/components/Slider';
import { useBlend } from '@/hooks/useBlend';
import { useHeldValue } from '@/hooks/useHeldValue';
import { useReducedMotion } from '@/hooks/useReducedMotion';
import { useSwipeDownToClose } from '@/hooks/useSwipeDownToClose';
import { openAlbum, openArtist, openPlaylist } from '@/lib/navigation';
import { COLOR_EDGE, colorGradient } from '@moodify/shared/player/blend';
import { selectRemoteDevice } from '@moodify/shared/player/connect';
import { isInJam } from '@moodify/shared/player/jam';
import { artistNames } from '@/player/format';
import { cycleRepeatMode, usePlayerControlsState, useShowSparkles } from '@/player/hooks';
import { selectPlaybackRate, useAudioSettingsStore } from '@/player/useAudioSettingsStore';
import { useConnectStore } from '@/player/useConnectStore';
import { useJamStore } from '@/player/useJamStore';
import { usePlayerStore } from '@/player/usePlayerStore';
import { openPlayerOptions, openSongOptions } from '@/stores/useSongSheetStore';
import { colors, radius, spacing, typography } from '@/theme';
import { Glass, glassStyles, LIQUID_GLASS } from '@/components/Glass';

function ControlButton({
  icon,
  onPress,
  disabled,
  active,
  size = 24,
  label,
  testID,
  glass,
}: {
  glass?: boolean;
  icon: IconName;
  onPress: () => void;
  disabled?: boolean;
  active?: boolean;
  size?: number;
  label: string;
  testID?: string;
}) {
  const inGlass = glass && LIQUID_GLASS;
  const button = (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled, selected: active }}
      disabled={disabled}
      hitSlop={8}
      onPress={onPress}
      style={({ pressed }) => [styles.control, (disabled || (pressed && !inGlass)) && styles.dimmed]}>
      <Icon name={icon} color={active ? colors.primary : colors.foreground} size={size} />
    </Pressable>
  );
  return inGlass ? (
    <Glass interactive style={glassStyles.capsule}>
      {button}
    </Glass>
  ) : (
    button
  );
}

/** How much of the lyrics card shows under the controls. */
const LYRICS_PEEK = 64;

/** Full-screen player (web: the mobile drawer in PlaybackControls.tsx). */
export default function PlayerScreen() {
  const { t } = useTranslation();
  const { width, height } = useWindowDimensions();
  const song = usePlayerStore((s) => s.currentSong);
  // AutoMix: all but the colour and the covers stays the outgoing track's until the drop.
  const { blend, held, frame } = useBlend();
  const shown = held?.from ?? song;
  const context = usePlayerStore((s) => (held?.before ?? s).currentPlaybackContext);
  const albumTitle = useHeldValue(shown?.albumTitle);
  const controls = usePlayerControlsState(held);
  const showSparkles = useShowSparkles(held);
  const isPlaying = usePlayerStore((s) => s.isPlaying);
  const { togglePlay, playNext, playPrevious, toggleShuffle } = usePlayerStore.getState();
  // Safari, when that is the device playing, has no reverb.
  const reverbSupported = useConnectStore((s) => selectRemoteDevice(s)?.supportsEffects ?? true);
  const reverbEnabled = useAudioSettingsStore((s) => s.reverbEnabled) && reverbSupported;
  // A boolean: dragging the mix must not re-render the whole player.
  const reverbActive = useAudioSettingsStore((s) => s.reverbMix > 0);
  // One panel at a time under the extras row.
  const [panel, setPanel] = useState<'speed' | 'reverb' | null>(null);
  const togglePanel = (p: 'speed' | 'reverb') => setPanel(panel === p ? null : p);
  const reducedMotion = useReducedMotion();
  // Plain padding, not SafeAreaView: its insets would shift while dragging.
  const insets = useSafeAreaInsets();
  const scroll = useNativeGesture({});
  const swipe = useSwipeDownToClose(scroll);
  const [viewport, setViewport] = useState(0);
  const hasLyrics = Boolean(shown?.lyrics);
  const colorStyle = useAnimatedStyle(() => {
    const f = frame.get();
    return {
      opacity: f ? f.colorOpacity : 1,
      // Off screen until the first frame of the blend.
      transform: [{ translateX: (f ? 1 - f.colorReach : 1) * width }],
    };
  });
  const accent = useHeldValue(song?.coverAccentHex ?? undefined);

  // Nothing to show (queue cleared, signed out): close.
  useEffect(() => {
    if (!song && router.canGoBack()) router.back();
  }, [song]);
  if (!song || !shown) return null;

  const shuffleLabel =
    controls.shuffleMode === 'smart'
      ? t('player.smartShuffle')
      : controls.shuffleMode === 'regular'
        ? t('player.shuffleOn')
        : t('player.shuffleOff');

  const openSongAlbum = () => {
    if (shown.albumId) openAlbum(shown.albumId, { fromModal: true });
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

  // Everything below the cover takes ~430 pt plus the safe areas: on short
  // phones (SE) the cover shrinks instead of pushing the controls off screen.
  const coverSize = Math.max(160, Math.min(width - spacing.xl * 2, 420, height - 470));

  return (
    <GestureDetector gesture={swipe.gesture}>
      <Animated.View
        style={[styles.safe, { paddingTop: insets.top }, swipe.style]}>
        {/* Its own key: after a blend the colour is there already, not on its way. */}
        <Animated.View
          key={blend ? 'blend' : 'accent'}
          style={[
            StyleSheet.absoluteFill,
            !reducedMotion && !blend && styles.accent,
            { backgroundColor: (blend ? blend.from.coverAccentHex : accent) || colors.card },
          ]}
        />
        {blend ? (
          <Animated.View
            pointerEvents="none"
            style={[
              styles.blendColor,
              {
                width: width * (1 + COLOR_EDGE),
                experimental_backgroundImage: colorGradient(accent || colors.card),
              },
              colorStyle,
            ]}
          />
        ) : null}
        <View style={[StyleSheet.absoluteFill, styles.shade]} />

        <View style={styles.header}>
          <ControlButton
            glass
              testID="player-close"
            icon={icons.chevronDown}
            label={t('player.close')}
            onPress={() => router.back()}
          />
          <View style={styles.headerText}>
            <Text
              testID="player-context"
              numberOfLines={1}
              style={styles.context}
              accessibilityRole="link"
              onPress={openHeader}>
              {headerTitle.toUpperCase()}
            </Text>
            <RemoteDeviceName />
          </View>
          <ControlButton
            glass
              testID="player-more"
            icon={icons.more}
            label={t('mobile.more')}
            onPress={() => openPlayerOptions(song)}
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
          <CoverCarousel size={coverSize} canNext={!controls.isNextDisabled} blend={reducedMotion ? undefined : frame} />

          <View style={styles.titleRow}>
            <View style={styles.titleText}>
              <Text
                testID="player-title"
                numberOfLines={1}
                style={styles.title}
                accessibilityRole="link"
                onPress={openSongAlbum}>
                {shown.title}
              </Text>
              <View style={styles.artistRow}>
                {showSparkles ? <Icon name={icons.sparkles} color={colors.primary} size={14} /> : null}
                <Text
                  numberOfLines={1}
                  style={styles.artist}
                  accessibilityRole="link"
                  // Several artists: the sheet lets the user pick one.
                  onPress={() =>
                    shown.artist.length === 1
                      ? openArtist(shown.artist[0]._id, { fromModal: true })
                      : openSongOptions(shown)
                  }>
                  {artistNames(shown)}
                </Text>
              </View>
            </View>
            <LikeButton song={shown} size={30} />
          </View>

          <SeekBar held={held} />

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
            <Glass
              interactive
              tint="rgba(255,255,255,0.18)"
              style={glassStyles.capsule}
              flat={styles.playFlat}>
            <Pressable
              testID="player-toggle"
              accessibilityRole="button"
              accessibilityLabel={t(isPlaying ? 'mobile.pause' : 'mobile.play')}
              onPress={togglePlay}
              style={({ pressed }) => [styles.playButton, pressed && !LIQUID_GLASS && styles.dimmed]}>
              <Icon
                name={isPlaying ? icons.pause : icons.play}
                color={LIQUID_GLASS ? colors.foreground : '#000'}
                size={30}
              />
            </Pressable>
            </Glass>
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
            <InstrumentalChip />
            <SpeedChip open={panel === 'speed'} onPress={() => togglePanel('speed')} />
            {reverbEnabled ? (
              // Web: the Waves button next to the volume, a mix slider in its menu.
              <Glass
  interactive
  tint={reverbActive ? colors.primary : undefined}
  style={glassStyles.capsule}
  flat={reverbActive ? styles.chipActive : styles.chipFlat}>
<Pressable
                testID="player-reverb"
                accessibilityRole="button"
                accessibilityLabel={t('player.reverb')}
                accessibilityState={{ expanded: panel === 'reverb' }}
                onPress={() => togglePanel('reverb')}
                style={({ pressed }) => [
                  styles.chip,
                  styles.iconChip,
                  
                  pressed && styles.dimmed,
                ]}>
                <Icon name={icons.reverb} size={16} color={colors.foreground} />
              </Pressable>
</Glass>
            ) : null}
            <View style={styles.spacer} />
            <DevicesButton />
            <ControlButton
              glass
              testID="player-queue"
              icon={icons.queue}
              label={t('player.queue.title')}
              onPress={() => router.push('/queue')}
            />
          </View>
          <Unfold open={panel === 'speed'} height={SPEED_PANEL_HEIGHT}>
            <SpeedRuler />
          </Unfold>
          {reverbEnabled ? (
            <Unfold open={panel === 'reverb'} height={REVERB_ROW_HEIGHT}>
              <ReverbMix />
            </Unfold>
          ) : null}
          </View>
        </View>
        {hasLyrics ? (
          // Slides in when it appears, and stays put between tracks that have lyrics.
          <Animated.View style={[styles.preview, !reducedMotion && styles.slideIn]}>
            <LyricsPreview held={held} blend={blend} frame={frame} />
          </Animated.View>
        ) : null}
          </ScrollView>
        </GestureDetector>
      </Animated.View>
    </GestureDetector>
  );
}

const openDevices = () => router.push('/devices');

/** Lit while another device plays (its name is in the header) and during a Jam. */
function DevicesButton() {
  const { t } = useTranslation();
  const remote = useConnectStore((s) => selectRemoteDevice(s) !== null);
  const inJam = useJamStore(isInJam);
  return (
    <ControlButton
      glass
      testID="player-devices"
      icon={icons.devices}
      active={remote || inJam}
      label={t('connect.title')}
      onPress={openDevices}
    />
  );
}

/** In the header, as the row of buttons has no width to spare for a name. */
function RemoteDeviceName() {
  const { t } = useTranslation();
  const name = useConnectStore((s) => selectRemoteDevice(s)?.name);
  if (!name) return null;
  return (
    <Pressable
      testID="player-remote-device"
      accessibilityRole="button"
      accessibilityLabel={t('connect.listeningOn', { device: name })}
      hitSlop={{ bottom: 8 }}
      onPress={openDevices}
      style={({ pressed }) => [styles.remoteDevice, pressed && styles.dimmed]}>
      <Icon name={icons.devices} size={13} color={colors.primary} />
      <Text numberOfLines={1} style={styles.remoteDeviceText}>
        {name}
      </Text>
    </Pressable>
  );
}

/** Its own component: dragging the speed must not re-render the whole player. */
function SpeedChip({ open, onPress }: { open: boolean; onPress: () => void }) {
  const { t } = useTranslation();
  const rate = useAudioSettingsStore(selectPlaybackRate);
  return (
    <Glass
      interactive
      tint={rate !== 1 ? colors.primary : undefined}
      style={glassStyles.capsule}
      flat={rate !== 1 ? styles.chipActive : styles.chipFlat}>
<Pressable
      testID="player-speed"
      accessibilityRole="button"
      accessibilityLabel={t('settings.playbackSpeed')}
      accessibilityState={{ expanded: open }}
      onPress={onPress}
      style={({ pressed }) => [styles.chip, pressed && !LIQUID_GLASS && styles.dimmed]}>
      <Icon name={icons.speed} size={16} color={colors.foreground} />
      <Text style={[styles.chipText, styles.rateText]}>{`${Number(rate.toFixed(2))}×`}</Text>
    </Pressable>
    </Glass>
  );
}

const REVERB_ROW_HEIGHT = 44;
const SPEED_PANEL_HEIGHT = 88;

/**
 * A panel under the extras row (height, fade, slight drop); Reduce Motion
 * makes it instant (ReducedMotionConfig in the root layout).
 */
function Unfold({ open, height, children }: { open: boolean; height: number; children: ReactNode }) {
  const progress = useSharedValue(open ? 1 : 0);
  useEffect(() => {
    progress.set(withTiming(open ? 1 : 0, { duration: 220, easing: Easing.out(Easing.cubic) }));
  }, [open, progress]);
  const style = useAnimatedStyle(() => ({
    height: progress.value * height,
    opacity: progress.value,
    transform: [{ translateY: (progress.value - 1) * 8 }],
  }));
  return (
    <Animated.View
      style={[styles.clip, style]}
      pointerEvents={open ? 'auto' : 'none'}
      accessibilityElementsHidden={!open}
      importantForAccessibility={open ? 'auto' : 'no-hide-descendants'}>
      {children}
    </Animated.View>
  );
}

/** Web: the mix slider in the Waves button's menu. */
function ReverbMix() {
  const { t } = useTranslation();
  const mix = useAudioSettingsStore((s) => s.reverbMix);
  const percent = Math.round(mix * 100);
  return (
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
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.background },
  // The colour flows from one track's to the next.
  accent: { transitionProperty: 'backgroundColor', transitionDuration: 600 },
  blendColor: { position: 'absolute', top: 0, bottom: 0, left: 0 },
  shade: { backgroundColor: 'rgba(0,0,0,0.55)' },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: spacing.md,
    paddingTop: spacing.sm,
  },
  headerText: { flex: 1, minWidth: 0, alignItems: 'center' },
  remoteDevice: { flexDirection: 'row', alignItems: 'center', gap: 4, maxWidth: '100%' },
  remoteDeviceText: {
    ...typography.caption,
    flexShrink: 1,
    color: colors.primary,
    fontWeight: '600',
  },
  context: {
    ...typography.caption,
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
  },
  chipFlat: { backgroundColor: 'rgba(255,255,255,0.1)' },
  playFlat: { backgroundColor: colors.foreground },
  chipActive: { backgroundColor: colors.primary },
  iconChip: { width: 36, paddingHorizontal: 0, justifyContent: 'center' },
  clip: { overflow: 'hidden' },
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
  rateText: { fontVariant: ['tabular-nums'] },
  chipText: { ...typography.label, fontSize: 13, color: colors.foreground },
});
