import { reloadAppAsync } from 'expo';
import { isLiquidGlassAvailable } from 'expo-glass-effect';
import { kvStorage } from '@/lib/storage';

const KEY = 'appearance';

/** Liquid Glass exists on iOS 26+ only; elsewhere there is nothing to choose. */
export const LIQUID_GLASS_SUPPORTED = isLiquidGlassAvailable();

/** Read once: styles, radii and the tab bar are all built from it at startup. */
export const LIQUID_GLASS = LIQUID_GLASS_SUPPORTED && kvStorage.getItem(KEY) !== 'flat';

/** Saves the choice and restarts the JS app, which is what applies it. */
export function setLiquidGlass(enabled: boolean) {
  kvStorage.setItem(KEY, enabled ? 'glass' : 'flat');
  void reloadAppAsync('appearance');
}
