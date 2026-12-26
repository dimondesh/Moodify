import { Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { router } from 'expo-router';
import { useTranslation } from 'react-i18next';
import {
  otherDevices,
  selectActiveDevice,
  selectRemoteDevice,
  type ConnectDevice,
} from '@moodify/shared/player/connect';
import { Icon, icons } from '@/components/Icon';
import { Sheet, SheetItem, sheetStyles } from '@/components/Sheet';
import { Slider } from '@/components/Slider';
import {
  hasAudioOutput,
  RoutePickerView,
  showOutputPicker,
  useAudioOutputName,
} from '../../modules/audio-output';
import { transferPlayback } from '@/player/connect';
import { useConnectStore } from '@/player/useConnectStore';
import { useJamStore } from '@/player/useJamStore';
import { usePlayerStore } from '@/player/usePlayerStore';
import { colors, radius, spacing, typography } from '@/theme';

/** Which device plays, and moving playback to another one (web: ConnectDevices.tsx). */
export default function DevicesSheet() {
  const { t } = useTranslation();
  const devices = useConnectStore((s) => s.devices);
  const deviceId = useConnectStore((s) => s.deviceId);
  const active = useConnectStore(selectActiveDevice);
  const remote = useConnectStore(selectRemoteDevice);

  // Nothing active: playback would start here.
  const current = active ?? devices.find((d) => d.id === deviceId) ?? null;
  const others = otherDevices(devices, current?.id, deviceId);
  const label = (device: ConnectDevice) =>
    device.id === deviceId ? t('connect.thisDevice') : device.name;

  return (
    <Sheet>
      <View style={sheetStyles.body}>
        {current ? (
          <View style={styles.current}>
            <Icon name={icons[current.type]} size={28} color={colors.primary} />
            <View style={styles.text}>
              <Text accessibilityRole="header" style={styles.title}>
                {t('connect.current')}
              </Text>
              <Text testID="devices-current" numberOfLines={1} style={styles.name}>
                {label(current)}
              </Text>
            </View>
          </View>
        ) : (
          <Text style={styles.hint}>{t('connect.offline')}</Text>
        )}
        {remote?.supportsVolume ? <RemoteVolume /> : null}
        {current ? (
          others.length > 0 ? (
            <>
              <Text style={styles.section}>{t('connect.others')}</Text>
              {others.map((device) => (
                <SheetItem
                  key={device.id}
                  testID={`device-${device.id}`}
                  icon={icons[device.type]}
                  label={label(device)}
                  onPress={() => {
                    router.back();
                    transferPlayback(device.id);
                  }}
                />
              ))}
            </>
          ) : (
            <Text style={styles.hint}>{t('connect.none')}</Text>
          )
        ) : null}
        <View style={styles.tiles}>
          {hasAudioOutput && !remote ? <OutputButton /> : null}
          <JamButton />
        </View>
      </View>
    </Sheet>
  );
}

/** Opens the Jam sheet in place of this one. */
function JamButton() {
  const { t } = useTranslation();
  const count = useJamStore((s) => s.session?.members.length);
  return (
    <Pressable
      testID="devices-jam"
      accessibilityRole="button"
      accessibilityLabel={count ? `${t('jam.title')}, ${t('jam.members', { count })}` : t('jam.start')}
      onPress={() => router.replace('/jam')}
      style={({ pressed }) => [styles.output, pressed && styles.pressed]}>
      <Icon name={icons.jam} size={22} color={count ? colors.primary : colors.foreground} />
      <Text numberOfLines={1} style={[styles.outputLabel, count ? styles.outputActive : null]}>
        {count ? `${t('jam.title')} · ${count}` : t('jam.start')}
      </Text>
    </Pressable>
  );
}

/** Headphones and speakers of this phone: the system's window has their list. */
function OutputButton() {
  const { t } = useTranslation();
  const name = useAudioOutputName();
  const label =
    name ?? t(Platform.OS === 'ios' ? 'connect.bluetoothAirplay' : 'connect.outputs');
  return (
    <Pressable
      testID="devices-output"
      accessibilityRole="button"
      accessible={!RoutePickerView}
      // On iOS Apple's button on top opens it; the touch comes here as well.
      onPress={RoutePickerView ? undefined : showOutputPicker}
      style={({ pressed }) => [styles.output, pressed && styles.pressed]}>
      <Icon
        name={icons.bluetooth}
        size={22}
        color={name ? colors.primary : colors.foreground}
      />
      <Text numberOfLines={1} style={[styles.outputLabel, name ? styles.outputActive : null]}>
        {label}
      </Text>
      {RoutePickerView ? <RoutePickerView label={label} style={StyleSheet.absoluteFill} /> : null}
    </Pressable>
  );
}

/** Its own component: dragging must not re-render the list. */
function RemoteVolume() {
  const { t } = useTranslation();
  const volume = useConnectStore((s) => s.volume);
  return (
    <View style={styles.volume}>
      <Icon name={icons.volume} size={20} color={colors.mutedForeground} />
      <Slider
        testID="devices-volume"
        label={t('connect.volume')}
        value={volume}
        min={0}
        max={100}
        step={1}
        onChange={(v) => usePlayerStore.getState().setMasterVolume(v)}
        style={styles.slider}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  current: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, minHeight: 56 },
  text: { flex: 1, minWidth: 0 },
  title: { ...typography.body, fontWeight: '700', color: colors.foreground },
  name: { ...typography.label, color: colors.primary },
  section: { ...typography.label, color: colors.foreground, marginTop: spacing.md },
  hint: { ...typography.body, color: colors.mutedForeground, paddingVertical: spacing.md },
  volume: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, minHeight: 48 },
  slider: { flex: 1 },
  tiles: { flexDirection: 'row', gap: spacing.md, marginTop: spacing.md },
  output: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.xs,
    minHeight: 72,
    paddingHorizontal: spacing.md,
    borderRadius: radius.md,
    backgroundColor: 'rgba(255,255,255,0.08)',
  },
  outputLabel: { ...typography.label, color: colors.foreground },
  outputActive: { color: colors.primary },
  pressed: { opacity: 0.6 },
});
