import { useRef, useState, type ComponentRef } from 'react';
import { Alert, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import Constants from 'expo-constants';
import { router, useLocalSearchParams } from 'expo-router';
import { useTranslation } from 'react-i18next';
import {
  defaultFrequencies,
  EQ_GAIN_MAX,
  EQ_GAIN_MIN,
  equalizerPresets,
  NORMALIZATION_MODES,
  REVERB_ROOM_SIZES,
} from '@moodify/shared/lib/audioEffects';
import { selectRemoteDevice } from '@moodify/shared/player/connect';
import { PLAYBACK_RATE_PRESETS, type PlaybackRatePreset } from '@moodify/shared/lib/playbackRate';
import { Button } from '@/components/Button';
import { Icon, icons } from '@/components/Icon';
import { IconButton } from '@/components/IconButton';
import { AppIconPicker } from '@/components/settings/AppIconPicker';
import { DiscordRow } from '@/components/settings/DiscordRow';
import { Row, Section, SelectRow, SwitchRow } from '@/components/settings/Rows';
import { UpdateBanner } from '@/components/UpdateBanner';
import { Slider } from '@/components/Slider';
import { StackHeader } from '@/components/StackHeader';
import { FormScrollView } from '@/components/FormScrollView';
import { TextField } from '@/components/TextField';
import { LIQUID_GLASS, LIQUID_GLASS_SUPPORTED, setLiquidGlass } from '@/lib/appearance';
import { deleteAccount, setAnonymous, setLanguage, setShowRecentArtists } from '@/lib/account';
import { freeBytes } from '@/offline/db';
import {
  clearAllDownloads,
  setDownloadInstrumentals,
  setWifiOnly,
  useOfflineStore,
} from '@/offline/useOfflineStore';
import { CROSSFADE_MAX_SEC } from '@moodify/shared/player/transitions';
import { useAudioSettingsStore } from '@/player/useAudioSettingsStore';
import { useConnectStore } from '@/player/useConnectStore';
import { usePlayerStore } from '@/player/usePlayerStore';
import { useAuthStore } from '@/stores/useAuthStore';
import { toast } from '@/stores/useToastStore';
import { colors, spacing, typography } from '@/theme';
import { useTabBarInset } from '@/components/Glass';

const LANGUAGES = [
  { value: 'ru', label: 'Русский' },
  { value: 'uk', label: 'Українська' },
  { value: 'en', label: 'English' },
];

const RATE_STEP = 0.05;
const RATE_MIN = 0.5;
const RATE_MAX = 1.5;

/** Web: the playback speed rows of the audio section. */
function PlaybackSpeed() {
  const { t } = useTranslation();
  const {
    playbackRateEnabled: enabled,
    playbackRatePreset: preset,
    playbackRate: rate,
    setPlaybackRateEnabled,
    setPlaybackRatePreset,
    setPlaybackRate,
  } = useAudioSettingsStore();

  const labels: Record<PlaybackRatePreset, string> = {
    slowed: t('settings.playbackPresetSlowed'),
    normal: t('settings.playbackPresetNormal'),
    spedUp: t('settings.playbackPresetSpedUp'),
    custom: t('settings.playbackPresetCustom'),
  };
  const step = (delta: number) =>
    setPlaybackRate(
      Math.round(Math.min(RATE_MAX, Math.max(RATE_MIN, rate + delta)) * 100) / 100,
    );

  return (
    <>
      <SwitchRow
        testID="settings-speed"
        label={t('settings.playbackSpeed')}
        description={t('settings.playbackSpeedDesc')}
        value={enabled}
        onChange={setPlaybackRateEnabled}
      />
      <SelectRow
        testID="settings-speed-preset"
        label={t('settings.playbackPreset')}
        value={preset}
        disabled={!enabled}
        options={([...Object.keys(PLAYBACK_RATE_PRESETS), 'custom'] as PlaybackRatePreset[]).map(
          (value) => ({ value, label: labels[value] }),
        )}
        onChange={setPlaybackRatePreset}
      />
      {enabled && preset === 'custom' ? (
        <Row
          label={t('settings.playbackPresetCustom')}
          right={
            <View style={styles.stepper}>
              <IconButton
                icon={icons.minus}
                label={t('mobile.decrease')}
                disabled={rate <= RATE_MIN}
                onPress={() => step(-RATE_STEP)}
              />
              <Text style={styles.rate}>{rate.toFixed(2)}x</Text>
              <IconButton
                icon={icons.add}
                label={t('mobile.increase')}
                disabled={rate >= RATE_MAX}
                onPress={() => step(RATE_STEP)}
              />
            </View>
          }
        />
      ) : null}
    </>
  );
}

/** Mobile only: crossfade length, off or 1–12 s (shared player/transitions.ts). */
function Crossfade() {
  const { t } = useTranslation();
  const seconds = useAudioSettingsStore((s) => s.crossfadeSeconds);
  const setSeconds = useAudioSettingsStore((s) => s.setCrossfadeSeconds);
  return (
    <Row
      label={t('mobile.crossfade')}
      description={t('mobile.crossfadeDesc')}
      right={
        <View style={styles.stepper}>
          <IconButton
            testID="settings-crossfade-decrease"
            icon={icons.minus}
            label={t('mobile.decrease')}
            disabled={seconds <= 0}
            onPress={() => setSeconds(seconds - 1)}
          />
          <Text testID="settings-crossfade-value" style={styles.rate}>
            {seconds > 0 ? t('mobile.crossfadeSeconds', { count: seconds }) : t('mobile.crossfadeOff')}
          </Text>
          <IconButton
            testID="settings-crossfade-increase"
            icon={icons.add}
            label={t('mobile.increase')}
            disabled={seconds >= CROSSFADE_MAX_SEC}
            onPress={() => setSeconds(seconds + 1)}
          />
        </View>
      }
    />
  );
}

const bandLabel = (freq: string) => (Number(freq) >= 1000 ? `${Number(freq) / 1000}k` : freq);

/** False while Safari plays: it has no equalizer, reverb or normalization. */
const useEffectsSupported = () =>
  useConnectStore((s) => selectRemoteDevice(s)?.supportsEffects ?? true);

/** Web: equalizer and reverb rows of the audio section. */
function Effects() {
  const { t } = useTranslation();
  const s = useAudioSettingsStore();
  if (!useEffectsSupported()) return null;

  return (
    <>
      <SwitchRow
        testID="settings-eq"
        label={t('settings.equalizer')}
        value={s.equalizerEnabled}
        onChange={s.setEqualizerEnabled}
      />
      <SelectRow
        testID="settings-eq-preset"
        label={t('settings.preset')}
        value={s.activePresetName}
        disabled={!s.equalizerEnabled}
        options={equalizerPresets.map((p) => ({
          value: p.name,
          label: t(`equalizerPresets.${p.name}`),
        }))}
        onChange={(name) => {
          const preset = equalizerPresets.find((p) => p.name === name);
          if (preset) s.applyPreset(preset);
        }}
      />
      {s.equalizerEnabled ? (
        <View testID="settings-eq-bands" style={styles.bands}>
          {defaultFrequencies.map((freq) => {
            const gain = s.equalizerGains[freq] ?? 0;
            return (
              <View key={freq} style={styles.band}>
                <Text style={styles.bandValue}>{gain > 0 ? `+${gain}` : `${gain}`}</Text>
                <Slider
                  testID={`settings-eq-${freq}`}
                  vertical
                  label={t('mobile.eqBand', { freq })}
                  value={gain}
                  min={EQ_GAIN_MIN}
                  max={EQ_GAIN_MAX}
                  step={0.5}
                  onChange={(v) => s.setEqualizerGain(freq, v)}
                  style={styles.bandSlider}
                />
                <Text style={styles.bandFreq}>{bandLabel(freq)}</Text>
              </View>
            );
          })}
        </View>
      ) : null}

      <SwitchRow
        testID="settings-reverb"
        label={t('settings.reverb')}
        value={s.reverbEnabled}
        onChange={s.setReverbEnabled}
      />
      <SelectRow
        testID="settings-reverb-room"
        label={t('settings.roomSize')}
        value={s.reverbRoomSize}
        disabled={!s.reverbEnabled}
        options={REVERB_ROOM_SIZES.map((size) => ({ value: size, label: t(`settings.${size}`) }))}
        onChange={s.setReverbRoomSize}
      />
      {s.reverbEnabled ? (
        <Row
          label={t('settings.dryWetMix')}
          right={
            <View style={styles.mix}>
              <Slider
                testID="settings-reverb-mix"
                label={t('settings.dryWetMix')}
                value={Math.round(s.reverbMix * 100)}
                min={0}
                max={100}
                step={1}
                onChange={(v) => s.setReverbMix(v / 100)}
                style={styles.mixSlider}
              />
              <Text style={styles.mixValue}>{`${Math.round(s.reverbMix * 100)}%`}</Text>
            </View>
          }
        />
      ) : null}
    </>
  );
}

function NormalizationAndReset() {
  const { t } = useTranslation();
  const effectsSupported = useEffectsSupported();
  const mode = useAudioSettingsStore((s) => s.normalizationMode);
  const wave = useAudioSettingsStore((s) => s.waveAnalyzerEnabled);
  const { setNormalizationMode, setWaveAnalyzerEnabled, resetAudioSettings } =
    useAudioSettingsStore.getState();

  return (
    <>
      {effectsSupported ? (
        <SelectRow
          testID="settings-normalization"
          label={t('settings.normalization')}
          description={t('settings.normalizationDesc')}
          value={mode}
          options={NORMALIZATION_MODES.map((m) => ({ value: m, label: t(`settings.${m}`) }))}
          onChange={setNormalizationMode}
        />
      ) : null}
      <SwitchRow
        testID="settings-wave"
        label={t('settings.waveAnalyzer')}
        description={t('mobile.waveAnalyzerDesc')}
        value={wave}
        onChange={setWaveAnalyzerEnabled}
      />
      <Row
        testID="settings-reset-audio"
        label={t('settings.resetAudio')}
        description={t('settings.resetAudioDesc')}
        onPress={() =>
          Alert.alert(t('settings.resetAudio'), t('settings.resetAudioDesc'), [
            { text: t('mobile.cancel'), style: 'cancel' },
            { text: t('settings.resetAudio'), style: 'destructive', onPress: resetAudioSettings },
          ])
        }
      />
    </>
  );
}

const megabytes = (bytes: number) =>
  bytes >= 1024 ** 3 ? `${(bytes / 1024 ** 3).toFixed(1)} GB` : `${(bytes / 1024 ** 2).toFixed(1)} MB`;

/** Web: "Storage management", plus the Wi-Fi only switch. */
function Downloads() {
  const { t } = useTranslation();
  const wifiOnly = useOfflineStore((s) => s.wifiOnly);
  const count = useOfflineStore((s) => s.downloadedItemIds.size + Object.keys(s.jobs).length);
  const used = useOfflineStore((s) => s.usedBytes);
  const instrumentals = useOfflineStore((s) => s.downloadInstrumentals);

  const confirmClear = () =>
    Alert.alert(t('settings.clearAllDownloads'), t('settings.clearLabel'), [
      { text: t('mobile.cancel'), style: 'cancel' },
      {
        text: t('settings.clearAllDownloads'),
        style: 'destructive',
        onPress: () => {
          clearAllDownloads();
          toast.show(t('toasts.downloadsCleared'));
        },
      },
    ]);

  return (
    <Section title={t('settings.downloads')}>
      <SwitchRow
        testID="settings-wifi-only"
        label={t('mobile.wifiOnly')}
        description={t('mobile.wifiOnlyDesc')}
        value={wifiOnly}
        onChange={setWifiOnly}
      />
      <SwitchRow
        testID="settings-download-instrumentals"
        label={t('settings.downloadInstrumentals')}
        description={t('settings.downloadInstrumentalsDesc')}
        value={instrumentals}
        onChange={setDownloadInstrumentals}
      />
      <Row
        label={t('settings.downloadedContent')}
        description={t('mobile.freeSpace', { size: megabytes(freeBytes()) })}
        right={<Text style={styles.rate}>{megabytes(used)}</Text>}
      />
      <Row
        testID="settings-clear-downloads"
        label={t('settings.clearAllDownloads')}
        description={t('settings.clearLabel')}
        disabled={count === 0}
        onPress={count > 0 ? confirmClear : undefined}
      />
    </Section>
  );
}

function DangerZone() {
  const { t } = useTranslation();
  const user = useAuthStore((s) => s.user);
  const hasPassword = user?.hasPassword ?? true;
  const [open, setOpen] = useState(false);
  const [value, setValue] = useState('');
  const [deleting, setDeleting] = useState(false);

  const canConfirm = hasPassword
    ? value.length > 0
    : value.trim().toLowerCase() === (user?.email ?? '').toLowerCase();

  const remove = async () => {
    setDeleting(true);
    try {
      await deleteAccount(hasPassword ? { password: value } : { confirmEmail: value.trim() });
      toast.show(t('settings.deleteAccountDialog.success'));
    } catch (error) {
      setDeleting(false);
      const response = (error as { response?: { status?: number; data?: { error?: string } } })
        .response;
      toast.error(
        t(
          response?.status === 403
            ? 'settings.deleteAccountDialog.adminForbidden'
            : response?.status === 401 || response?.data?.error?.toLowerCase().includes('password')
              ? 'settings.wrongCurrentPassword'
              : 'settings.deleteAccountDialog.failed',
        ),
      );
    }
  };

  const confirm = () =>
    Alert.alert(
      t('settings.deleteAccountDialog.title'),
      t('settings.deleteAccountDialog.description'),
      [
        { text: t('settings.deleteAccountDialog.cancel'), style: 'cancel' },
        {
          text: t('settings.deleteAccountDialog.confirm'),
          style: 'destructive',
          onPress: () => void remove(),
        },
      ],
    );

  return (
    <View style={styles.danger}>
      <Text style={styles.dangerTitle}>{t('settings.dangerZone')}</Text>
      <Text style={styles.description}>
        {t(
          user?.isAdmin
            ? 'settings.deleteAccountDialog.adminForbidden'
            : 'settings.deleteAccountDesc',
        )}
      </Text>
      {user?.isAdmin ? null : open ? (
        <>
          <TextField
            testID="delete-account-input"
            label={t(
              hasPassword
                ? 'settings.deleteAccountDialog.passwordLabel'
                : 'settings.deleteAccountDialog.confirmEmailLabel',
            )}
            value={value}
            onChangeText={setValue}
            secureTextEntry={hasPassword}
            autoCapitalize="none"
            autoCorrect={false}
          />
          <Button
            testID="delete-account-confirm"
            title={t('settings.deleteAccountDialog.confirm')}
            loading={deleting}
            disabled={!canConfirm}
            onPress={confirm}
          />
        </>
      ) : null}
      {user?.isAdmin ? null : (
        <Pressable
          testID="delete-account"
          accessibilityRole="button"
          hitSlop={10}
          onPress={() => {
            setOpen(!open);
            setValue('');
          }}>
          <Text style={styles.dangerLink}>
            {t(open ? 'settings.deleteAccountDialog.cancel' : 'settings.deleteAccount')}
          </Text>
        </Pressable>
      )}
    </View>
  );
}

/** Web: SettingsPage. */
export default function SettingsScreen() {
  const tabBar = useTabBarInset();
  const { t, i18n } = useTranslation();
  const user = useAuthStore((s) => s.user);
  const hasPassword = user?.hasPassword ?? true;
  const autoplay = usePlayerStore((s) => s.autoplayEnabled);
  const setAutoplay = usePlayerStore((s) => s.setAutoplayEnabled);
  const automix = useAudioSettingsStore((s) => s.automixEnabled);
  const setAutomix = useAudioSettingsStore((s) => s.setAutomixEnabled);
  const repeatMode = usePlayerStore((s) => s.smartShuffleRepeatMode);
  const setRepeatMode = usePlayerStore((s) => s.setSmartShuffleRepeatMode);
  const reduceMotion = useAudioSettingsStore((s) => s.isReduceMotionEnabled);
  // `/settings?section=audio|playback` opens on that section.
  const { section } = useLocalSearchParams<{ section?: string }>();
  const scrollRef = useRef<ComponentRef<typeof ScrollView>>(null);

  return (
    <View style={styles.screen}>
      <StackHeader title={t('settings.title')} />
      <FormScrollView
        ref={scrollRef}
        testID="settings"
        contentContainerStyle={[styles.content, { paddingBottom: spacing.xxl + tabBar }]}>
        <Section>
          <SelectRow
            testID="settings-language"
            label={t('settings.language')}
            value={i18n.language}
            options={LANGUAGES}
            onChange={(language) => void setLanguage(language)}
          />
          <SwitchRow
            testID="settings-anonymous"
            label={t('settings.privacy.anonymousMode')}
            description={t('settings.privacy.anonymousModeDesc')}
            value={user?.isAnonymous ?? false}
            onChange={(value) => void setAnonymous(value)}
          />
          {LIQUID_GLASS_SUPPORTED ? (
            <SwitchRow
              testID="settings-liquid-glass"
              label="Liquid Glass"
              description={t('mobile.liquidGlassDesc')}
              value={LIQUID_GLASS}
              onChange={(value) =>
                Alert.alert('Liquid Glass', t('mobile.appearanceRestart'), [
                  { text: t('mobile.cancel'), style: 'cancel' },
                  { text: t('mobile.restart'), onPress: () => setLiquidGlass(value) },
                ])
              }
            />
          ) : null}
          <AppIconPicker />
          <SwitchRow
            testID="settings-reduce-motion"
            label={t('settings.reduceMotion')}
            value={reduceMotion}
            onChange={useAudioSettingsStore.getState().setIsReduceMotionEnabled}
          />
          <SwitchRow
            testID="settings-recent-artists"
            label={t('settings.privacy.showRecentlyListenedArtists')}
            description={t('settings.privacy.showRecentlyListenedArtistsDesc')}
            value={user?.showRecentlyListenedArtists ?? true}
            onChange={(value) => void setShowRecentArtists(value)}
          />
          <DiscordRow />
        </Section>

        <View
          onLayout={(e) => {
            if (section === 'audio') scrollRef.current?.scrollTo({ y: e.nativeEvent.layout.y, animated: false });
          }}>
        <Section title={t('settings.audioTitle')}>
          <Effects />
          <PlaybackSpeed />
          <NormalizationAndReset />
        </Section>
        </View>

        <View
          onLayout={(e) => {
            if (section === 'playback') scrollRef.current?.scrollTo({ y: e.nativeEvent.layout.y, animated: false });
          }}>
        <Section title={t('settings.playbackTitle')}>
          <SwitchRow
            testID="settings-autoplay"
            label={t('settings.autoplay')}
            description={t('settings.autoplayDesc')}
            value={autoplay}
            onChange={setAutoplay}
          />
          <SwitchRow
            testID="settings-automix"
            label={t('mobile.automix')}
            description={t('mobile.automixDesc')}
            value={automix}
            onChange={setAutomix}
          />
          <Crossfade />
          <SelectRow
            testID="settings-smart-shuffle"
            label={t('settings.smartShuffleRepeats')}
            description={t('settings.smartShuffleRepeatsDesc')}
            value={repeatMode}
            options={[
              { value: 'default', label: t('settings.smartShuffleRepeatsDefault') },
              { value: 'fewerRepeats', label: t('settings.smartShuffleRepeatsFewer') },
            ]}
            onChange={setRepeatMode}
          />
        </Section>
        </View>

        <Downloads />

        <Section title={t('settings.securityTitle')}>
          <Row
            testID="settings-change-password"
            label={t('settings.changePassword')}
            description={t(
              hasPassword ? 'settings.changePasswordDesc' : 'settings.changePasswordUnavailable',
            )}
            onPress={hasPassword ? () => router.push('/change-password') : undefined}
            right={
              hasPassword ? (
                <Icon name={icons.chevronRight} size={16} color={colors.mutedForeground} />
              ) : null
            }
          />
          <DangerZone />
        </Section>

        <Button
          testID="logout"
          variant="secondary"
          title={t('topbar.logout')}
          onPress={() => void useAuthStore.getState().logout()}
        />
        <UpdateBanner />
        <Text testID="app-version" style={[styles.description, styles.version]}>
          Moodify {Constants.expoConfig?.version}
        </Text>
        {__DEV__ ? (
          <Pressable testID="open-spike" onPress={() => router.push('/dev/spike')}>
            <Text style={styles.description}>Audio spike (dev)</Text>
          </Pressable>
        ) : null}
        {__DEV__ ? (
          <Pressable testID="open-automix-dev" onPress={() => router.push('/dev/automix')}>
            <Text style={styles.description}>AutoMix pair (dev)</Text>
          </Pressable>
        ) : null}
      </FormScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  content: { padding: spacing.lg, paddingBottom: spacing.xxl, gap: spacing.xl },
  stepper: { flexDirection: 'row', alignItems: 'center' },
  rate: {
    ...typography.body,
    color: colors.foreground,
    minWidth: 52,
    textAlign: 'center',
    fontVariant: ['tabular-nums'],
  },
  bands: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingTop: spacing.sm,
    paddingBottom: spacing.lg,
  },
  band: { alignItems: 'center', gap: spacing.xs, flex: 1 },
  bandSlider: { height: 120 },
  bandValue: {
    ...typography.caption,
    color: colors.foreground,
    fontVariant: ['tabular-nums'],
  },
  bandFreq: { ...typography.caption, color: colors.mutedForeground },
  mix: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, width: 170 },
  mixSlider: { flex: 1 },
  mixValue: {
    ...typography.caption,
    color: colors.foreground,
    minWidth: 36,
    textAlign: 'right',
    fontVariant: ['tabular-nums'],
  },
  danger: { gap: spacing.md, paddingVertical: spacing.md },
  dangerTitle: { ...typography.body, color: colors.destructive, fontWeight: '600' },
  dangerLink: { ...typography.label, color: colors.destructive },
  description: { ...typography.caption, color: colors.mutedForeground },
  version: { textAlign: 'center' },
});
