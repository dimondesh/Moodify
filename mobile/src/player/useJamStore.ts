import { create } from 'zustand';
import { initialJamState, type JamState } from '@moodify/shared/player/jam';

/** Listening together with friends (web: stores/useJamStore.ts). Filled by `jam` in ./connect. */
export const useJamStore = create<JamState>(() => initialJamState);
