import { create } from 'zustand';
import { initialConnectState, type ConnectState } from '@moodify/shared/player/connect';

/** The account's devices and which one plays (web: stores/useConnectStore.ts). Filled by ./connect. */
export const useConnectStore = create<ConnectState>(() => initialConnectState);
