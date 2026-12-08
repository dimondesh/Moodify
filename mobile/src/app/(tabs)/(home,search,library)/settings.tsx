import { useState } from 'react';
import { Alert, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { router } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { PLAYBACK_RATE_PRESETS, type PlaybackRatePreset } from '@moodify/shared/lib/playbackRate';
import { Button } from '@/components/Button';
import { Icon, icons } from '@/components/Icon';
import { IconButton } from '@/components/IconButton';
import { Row, Section, SelectRow, SwitchRow } from '@/components/settings/Rows';
import { StackHeader } from '@/components/StackHeader';
import { TextField } from '@/components/TextField';
import { deleteAccount, setAnonymous, setLanguage, setShowRecentArtists } from '@/lib/account';
import { freeBytes } from '@/offline/db';
import {
  clearAllDownloads,
  setDownloadInstrumentals,
  setWifiOnly,
  useOfflineStore,
} from '@/offline/useOfflineStore';
import { useAudioSettingsStore } from '@/player/useAudioSettingsStore';
import { usePlayerStore } from '@/player/usePlayerStore';
import { useAuthStore } from '@/stores/useAuthStore';
import { toast } from '@/stores/useToastStore';
import { colors, spacing, typography } from '@/theme';

const LANGUAGES = [
  { value: 'ru', label: 'Русский' },
  { value: 'uk', label: 'Українська' },
  { value: 'en', label: 'English' },
];

const RATE_STEP = 0.05;
const RATE_MIN = 0.5;
const RATE_MAX = 1.5;

/** Speed only for now; EQ, reverb, normalization and the analyser are phase 6. */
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
  const { t, i18n } = useTranslation();
  const user = useAuthStore((s) => s.user);
  const hasPassword = user?.hasPassword ?? true;
  const autoplay = usePlayerStore((s) => s.autoplayEnabled);
  const setAutoplay = usePlayerStore((s) => s.setAutoplayEnabled);
  const repeatMode = usePlayerStore((s) => s.smartShuffleRepeatMode);
  const setRepeatMode = usePlayerStore((s) => s.setSmartShuffleRepeatMode);

  return (
    <View style={styles.screen}>
      <StackHeader title={t('settings.title')} />
      <ScrollView
        testID="settings"
        contentContainerStyle={styles.content}
        keyboardShouldPersistTaps="handled"
        automaticallyAdjustKeyboardInsets>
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
          <SwitchRow
            testID="settings-recent-artists"
            label={t('settings.privacy.showRecentlyListenedArtists')}
            description={t('settings.privacy.showRecentlyListenedArtistsDesc')}
            value={user?.showRecentlyListenedArtists ?? true}
            onChange={(value) => void setShowRecentArtists(value)}
          />
        </Section>

        <Section title={t('settings.audioTitle')}>
          <PlaybackSpeed />
        </Section>

        <Section title={t('settings.playbackTitle')}>
          <SwitchRow
            testID="settings-autoplay"
            label={t('settings.autoplay')}
            description={t('settings.autoplayDesc')}
            value={autoplay}
            onChange={setAutoplay}
          />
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
        {__DEV__ ? (
          <Pressable testID="open-spike" onPress={() => router.push('/dev/spike')}>
            <Text style={styles.description}>Audio spike (dev)</Text>
          </Pressable>
        ) : null}
      </ScrollView>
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
  danger: { gap: spacing.md, paddingVertical: spacing.md },
  dangerTitle: { ...typography.body, color: colors.destructive, fontWeight: '600' },
  dangerLink: { ...typography.label, color: colors.destructive },
  description: { ...typography.caption, color: colors.mutedForeground },
});
