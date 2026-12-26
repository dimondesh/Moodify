/**
 * Playback on one of the account's devices, controlled from any of them:
 * @moodify/shared/player/connect wired to the app. Imported by the root
 * layout, before the first render, as it wraps the player store's actions.
 */
import * as Device from 'expo-device';
import { Platform } from 'react-native';
import { createConnect } from '@moodify/shared/player/connect';
import { createJam, isInJam } from '@moodify/shared/player/jam';
import i18n from '@/lib/i18n';
import { kvStorage } from '@/lib/storage';
import { useAuthStore } from '@/stores/useAuthStore';
import { socket } from '@/stores/useChatStore';
import { toast } from '@/stores/useToastStore';
import { useAudioSettingsStore } from './useAudioSettingsStore';
import { useConnectStore } from './useConnectStore';
import { useJamStore } from './useJamStore';
import { usePlayerStore } from './usePlayerStore';

const DEVICE_ID_KEY = 'moodify-connect-device-id';

function deviceId(): string {
  const saved = kvStorage.getItem(DEVICE_ID_KEY);
  if (saved) return saved;
  // Only has to differ between one account's devices.
  const id = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
  kvStorage.setItem(DEVICE_ID_KEY, id);
  return id;
}

/** Before createConnect: both wrap the player's actions, this one first. */
export const jam = createJam({
  player: usePlayerStore,
  jam: useJamStore,
  connect: useConnectStore,
  socket,
  getUser: () => {
    const { user, status } = useAuthStore.getState();
    return user && status === 'signedIn' && !user.isAnonymous
      ? { id: user.id, name: user.fullName }
      : null;
  },
  mayPlay: () => true,
  onNotice: (notice) => {
    const message = i18n.t(`jam.notice.${notice}`);
    if (notice === 'ended') toast.show(message);
    else toast.error(message);
  },
  onInvite: ({ code, host }) =>
    toast.show(i18n.t('jam.invited', { name: host.name }), {
      label: i18n.t('jam.join'),
      run: () => void jam.join(code),
    }),
  takeSound: () => connect.transferTo(useConnectStore.getState().deviceId),
  activate: () => connect.activate(),
});

const connect = createConnect({
  player: usePlayerStore,
  connect: useConnectStore,
  socket,
  device: {
    id: deviceId(),
    // On Android the model is often a code (SM-G991B); iOS hides the given name.
    name:
      (Platform.OS === 'android' ? Device.deviceName : null) ??
      Device.modelName ??
      (Platform.OS === 'ios' ? 'iPhone' : 'Android'),
    type: Device.deviceType === Device.DeviceType.TABLET ? 'tablet' : 'phone',
    // The hardware buttons set it.
    supportsVolume: false,
    supportsEffects: true,
    canPlay: true,
  },
  settings: useAudioSettingsStore,
  isSignedIn: () => useAuthStore.getState().status === 'signedIn',
  onUnreachable: () => toast.error(i18n.t('connect.unreachable')),
  onRegistered: jam.register,
  normalSpeed: () => isInJam(useJamStore.getState()),
});

export const transferPlayback = connect.transferTo;
