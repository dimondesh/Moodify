import type { Song } from '@moodify/shared/types';

/** m:ss, like the web player's formatTime. */
export function formatTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00';
  const m = Math.floor(seconds / 60);
  const s = Math.floor(seconds % 60);
  return `${m}:${s.toString().padStart(2, '0')}`;
}

export function artistNames(song: Song | null | undefined): string {
  return Array.isArray(song?.artist) ? song.artist.map((a) => a.name).join(', ') : '';
}
