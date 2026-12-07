import { create } from 'zustand';
import type { DisplayItem, Song } from '@moodify/shared/types';

interface PageData {
  title: string;
  items?: DisplayItem[];
  songs?: Song[];
}

/** Data handed to a screen: route params carry only the key (the web uses router state). */
export const usePageDataStore = create<{ pages: Record<string, PageData> }>(() => ({ pages: {} }));

let next = 0;

export function putPageData(data: PageData): string {
  const key = String(++next);
  usePageDataStore.setState((s) => ({ pages: { ...s.pages, [key]: data } }));
  return key;
}
