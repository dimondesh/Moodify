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
}>(() => ({ song: null }));

export function openSongOptions(song: Song, playlistId?: string, mixId?: string) {
  useSongSheetStore.setState({ song, playlistId, mixId });
  router.push('/song-options');
}
