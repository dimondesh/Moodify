import { router } from 'expo-router';
import { create } from 'zustand';
import type { Song } from '@moodify/shared/types';

/** The song the /song-options and /add-to-playlist sheets act on. */
export const useSongSheetStore = create<{
  song: Song | null;
  /** Set when opened from a playlist the user may edit: offers "remove from it". */
  playlistId?: string;
}>(() => ({ song: null }));

export function openSongOptions(song: Song, playlistId?: string) {
  useSongSheetStore.setState({ song, playlistId });
  router.push('/song-options');
}
