import { create } from 'zustand';
import type { ImageVariant } from '@moodify/shared/types';
import type { IconName } from '@/components/Icon';

export interface MenuItem {
  icon: IconName;
  label: string;
  /** Runs after the sheet closes. */
  run: () => void;
  destructive?: boolean;
}

/** What the `menu` sheet shows. */
export const useMenuSheetStore = create<{
  images?: ImageVariant[] | null;
  title: string;
  subtitle?: string;
  items: MenuItem[];
}>(() => ({ title: '', items: [] }));
