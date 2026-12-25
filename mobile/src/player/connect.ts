/**
 * Playback on one of the account's devices, controlled from any of them:
 * @moodify/shared/player/connect wired to the app. Imported by the root
 * layout, before the first render, as it wraps the player store's actions.
 */
import * as Device from 'expo-device';
import { Platform } from 'react-native';
import { createConnect } from '@moodify/shared/player/connect';
import i18n from '@/lib/i18n';
import { kvStorage } from '@/lib/storage';
import { useAuthStore } from '@/stores/useAuthStore';
import { socket } from '@/stores/useChatStore';
import { toast } from '@/stores/useToastStore';
import { useAudioSettingsStore } from './useAudioSettingsStore';
import { useConnectStore } from './useConnectStore';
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
});

export const transferPlayback = connect.transferTo;
