import { create } from "zustand";
import { initialJamState, type JamState } from "@moodify/shared/player/jam";

/** Listening together with friends. Filled by `jam` in ./useConnectStore. */
export const useJamStore = create<JamState>(() => initialJamState);
