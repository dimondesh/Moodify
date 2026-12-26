import { router } from 'expo-router';
import { create } from 'zustand';
import type { Song } from '@moodify/shared/types';

/** The song the /song-options and /add-to-playlist sheets act on. */
export const useSongSheetStore = create<{
  song: Song | null;
  /** Set when opened from a playlist the user may edit: offers "remove from it". */
  playlistId?: string;
  /** Set when opened from a system playlist: offers "not interested" and "hide from this mix". */
  mixId?: string;
  /** Set when opened from the player's menu: offers the Jam. */
  fromPlayer?: boolean;
}>(() => ({ song: null }));

export function openSongOptions(song: Song, playlistId?: string, mixId?: string) {
  useSongSheetStore.setState({ song, playlistId, mixId, fromPlayer: false });
  router.push('/song-options');
}

/** The menu of the full-screen player. */
export function openPlayerOptions(song: Song) {
  useSongSheetStore.setState({ song, playlistId: undefined, mixId: undefined, fromPlayer: true });
  router.push('/song-options');
}
