/**
 * Navigation to catalog entities. Album and artist live inside the tab stacks
 * (mini player stays); screens presented over the tabs (player, queue, sheets)
 * are dismissed first.
 */
import { Share } from 'react-native';
import { router, type Href } from 'expo-router';
import { SITE_URL } from '@moodify/shared/lib/entityDisplay';

function open(href: Href, fromModal: boolean) {
  if (fromModal && router.canDismiss()) router.dismissAll();
  router.push(href);
}

export function openAlbum(albumId: string, { fromModal = false } = {}) {
  open({ pathname: '/album/[id]', params: { id: albumId } }, fromModal);
}

export function openArtist(artistId: string, { fromModal = false } = {}) {
  open({ pathname: '/artist/[id]', params: { id: artistId } }, fromModal);
}

const SHARE_PATHS = { song: 'track', album: 'albums', playlist: 'playlists' } as const;

/** Native share sheet with the web link (sending to chat comes with ChatPage). */
export function shareEntity(type: keyof typeof SHARE_PATHS, id: string) {
  const url = `${SITE_URL}${SHARE_PATHS[type]}/${id}`;
  void Share.share({ url, message: url }).catch(() => {});
}
