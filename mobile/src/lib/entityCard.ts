/** How a feed item (song, album, artist, playlist, user) shows and opens as a card. */
import type { DisplayItem } from '@moodify/shared/types';
import { DEFAULT_ARTIST_IMAGES, DEFAULT_USER_IMAGES } from '@/lib/cdn';
import i18n from '@/lib/i18n';
import { openAlbum, openArtist, openPlaylist } from '@/lib/navigation';
import { toast } from '@/stores/useToastStore';

export function openEntity(item: DisplayItem) {
  switch (item.itemType) {
    case 'song':
      if (item.albumId) openAlbum(item.albumId);
      break;
    case 'album':
      openAlbum(item._id);
      break;
    case 'artist':
      openArtist(item._id);
      break;
    case 'playlist':
      openPlaylist(item._id);
      break;
    case 'user':
      // ProfilePage is phase 3c.
      toast.show(i18n.t('mobile.comingSoon'));
      break;
  }
}

export function entityImages(item: DisplayItem) {
  if (item.images?.length) return item.images;
  if (item.itemType === 'artist') return DEFAULT_ARTIST_IMAGES;
  if (item.itemType === 'user') return DEFAULT_USER_IMAGES;
  return item.images;
}

export const isRoundEntity = (item: DisplayItem) =>
  item.itemType === 'artist' || item.itemType === 'user';
