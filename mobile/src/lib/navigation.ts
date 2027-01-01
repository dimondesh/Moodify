/**
 * Navigation to catalog entities. Their screens live inside the tab stacks
 * (mini player stays); screens presented over the tabs (player, queue, sheets)
 * are dismissed first.
 */
import { Platform, Share } from 'react-native';
import { router, type Href } from 'expo-router';
import type { RadioKind } from '@moodify/shared/api/playlists';
import { SITE_URL } from '@moodify/shared/lib/entityDisplay';
import { sharePath, type ShareType } from '@moodify/shared/lib/share';
import type { DisplayItem, Song } from '@moodify/shared/types';
import { putPageData } from '@/stores/usePageDataStore';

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

export function openPlaylist(playlistId: string, { fromModal = false } = {}) {
  open({ pathname: '/playlist/[id]', params: { id: playlistId } }, fromModal);
}

/** Opens the playlist once the server has it (web: RadioPage). */
export function openRadio(kind: RadioKind, id: string, { fromModal = false } = {}) {
  open({ pathname: '/radio/[kind]/[id]', params: { kind, id } }, fromModal);
}

export function openUser(userId: string, { fromModal = false } = {}) {
  open({ pathname: '/users/[userId]', params: { userId } }, fromModal);
}

export type UserListKind = 'followers' | 'following' | 'playlists';

export function openUserList(userId: string, kind: UserListKind) {
  router.push({ pathname: '/users/[userId]/list', params: { userId, kind } });
}

export function openHub(hubId: string) {
  router.push({ pathname: '/hub/[id]', params: { id: hubId } });
}

/** "Show all" grid (web: DisplayListPage, which gets its items in the router state). */
export function openList(title: string, items: DisplayItem[]) {
  router.push({ pathname: '/list', params: { key: putPageData({ title, items }) } });
}

/** All songs of a section (web: AllSongsPage). */
export function openAllSongs(title: string, songs: Song[]) {
  router.push({ pathname: '/all-songs', params: { key: putPageData({ title, songs }) } });
}

export type { ShareType };

/** Send to a friend in chat, or hand the web link to the system (web: ShareDialog). */
export function shareEntity(
  type: ShareType,
  id: string,
  { replace = false, card }: { replace?: boolean; /** Opens at the lyrics card. */ card?: 'lyrics' } = {},
) {
  const href = { pathname: '/share', params: { type, id, card } } as const;
  if (replace) router.replace(href);
  else router.push(href);
}

export const shareUrl = (type: ShareType, id: string) =>
  new URL(sharePath(type, id), SITE_URL).href;

export function shareLink(type: ShareType, id: string) {
  const url = shareUrl(type, id);
  // Android has no `url`, and iOS would share both as two links.
  void Share.share(Platform.OS === 'ios' ? { url } : { message: url }).catch(() => {});
}
