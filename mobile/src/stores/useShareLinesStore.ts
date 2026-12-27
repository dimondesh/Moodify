import { create } from 'zustand';
import type { LyricLine } from '@moodify/shared/lib/lyrics';
import type { LineRange } from '@moodify/shared/lib/shareCard';

/** The lyrics whose lines /share-lyrics picks for the card in /share. */
export const useShareLinesStore = create<{
  lines: LyricLine[];
  range: LineRange;
  /** The cover's colour, behind the lines. */
  accent?: string | null;
  /** The user has chosen the lines: they replace the ones being sung. */
  picked: boolean;
}>(() => ({ lines: [], range: { start: 0, end: 0 }, picked: false }));
