import { create } from 'zustand';

/**
 * Playing, but no sound yet: the track is opening or waiting for the network.
 * Set by the controller; the play buttons show a spinner.
 */
export const usePlaybackStatus = create<{ waiting: boolean }>(() => ({ waiting: false }));
