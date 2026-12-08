import * as Haptics from 'expo-haptics';

/** A light tick under save and follow. */
export const tap = () => void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
