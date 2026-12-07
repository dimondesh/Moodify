import type { ImageVariant } from '@moodify/shared/types';
import { CDN_HOSTNAME } from './config';

const cdnAsset = (path: string) => `https://${CDN_HOSTNAME}/${path}`;
const single = (url: string): ImageVariant[] => [{ size: 640, url }];

export const DEFAULT_ARTIST_IMAGES = single(cdnAsset('artist.jpeg'));
/** The cover the server gives a playlist without one. */
export const DEFAULT_PLAYLIST_IMAGES = single(cdnAsset('default-song-cover.png'));
export const DEFAULT_USER_IMAGES = single(cdnAsset('user.png'));
/** Keep the sizes in sync with the web's buildSystemCoverImages. */
export const LIKED_PLAYLIST_IMAGES: ImageVariant[] = [64, 300, 640].map((size) => ({
  size,
  url: cdnAsset(`liked_${size}.webp`),
}));
