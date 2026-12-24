import { Platform } from 'react-native';

/**
 * Android's own screen transitions are fades and scales: move like iOS instead.
 * Undefined on iOS, which keeps its native ones.
 */
export const PUSH_ANIMATION = Platform.OS === 'android' ? ('ios_from_right' as const) : undefined;

/** Modals and the full-screen player slide up. */
export const MODAL_ANIMATION =
  Platform.OS === 'android' ? ('slide_from_bottom' as const) : undefined;
