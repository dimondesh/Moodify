import { router } from 'expo-router';
import { create } from 'zustand';
import type { Song } from '@moodify/shared/types';

/** The song the /song-options and /add-to-playlist sheets act on. */
export const useSongSheetStore = create<{ song: Song | null }>(() => ({ song: null }));

export function openSongOptions(song: Song) {
  useSongSheetStore.setState({ song });
  router.push('/song-options');
}
