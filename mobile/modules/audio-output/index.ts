import { requireNativeView, requireOptionalNativeModule, type NativeModule } from 'expo';
import { useSyncExternalStore, type ComponentType } from 'react';
import { Platform, type ViewProps } from 'react-native';

declare class AudioOutputModule extends NativeModule<{ onChange(): void }> {
  /** The connected headphones, speaker or AirPlay device; null: the phone itself. */
  getName(): string | null;
  /** Android only: the system's window with the outputs. */
  showPicker(): Promise<void>;
}

const native = requireOptionalNativeModule<AudioOutputModule>('AudioOutput');
if (!native) console.warn('[output] native module is missing: rebuild the app');

/** False in a build from before this module. */
export const hasAudioOutput = native !== null;

/**
 * iOS only: Apple's AirPlay button without its picture, to lay over our own.
 * Its window opens only from a touch on it.
 */
export const RoutePickerView: ComponentType<ViewProps & { label: string }> | null =
  native && Platform.OS === 'ios' ? requireNativeView('AudioOutput') : null;

export function showOutputPicker() {
  native?.showPicker().catch((e: unknown) => console.warn('[output] no picker', e));
}

const subscribe = (listener: () => void) => {
  const sub = native?.addListener('onChange', listener);
  return () => sub?.remove();
};
const getName = () => native?.getName() ?? null;

export const useAudioOutputName = () => useSyncExternalStore(subscribe, getName);
