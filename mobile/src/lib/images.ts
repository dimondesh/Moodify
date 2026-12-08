import type { ImageVariant } from '@moodify/shared/types';
import { localUri } from '@/offline/db';

/** Same choice as the web's getImageUrl: exact size, else the next larger, else the largest. */
export function pickImageUrl(
  images: ImageVariant[] | undefined | null,
  targetSize: number,
): string | undefined {
  if (!images?.length) return undefined;
  const sorted = [...images].sort((a, b) => a.size - b.size);
  const url =
    sorted.find((img) => img.size === targetSize)?.url ??
    sorted.find((img) => img.size >= targetSize)?.url ??
    sorted[sorted.length - 1]?.url;
  // A downloaded cover comes from disk.
  return url ? (localUri(url) ?? url) : url;
}

export const IMAGE_SIZES = { thumb: 64, card: 300, large: 640 } as const;
