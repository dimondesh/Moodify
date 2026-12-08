/**
 * Pure rules of the downloads (no React Native imports, so rules.selfcheck.mjs
 * can run them under plain node).
 */
import type { ImageVariant, Song } from '@moodify/shared/types';

/** FNV-1a with a seed: two of them make a collision-safe name for a CDN URL. */
function hash(text: string, seed: number): string {
  let h = seed >>> 0;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, '0');
}

/** File name of a downloaded URL. The extension matters: decoders look at it. */
export function fileNameFor(url: string): string {
  const path = url.split(/[?#]/)[0];
  const ext = /\.([a-z0-9]{1,5})$/i.exec(path)?.[1]?.toLowerCase() ?? 'bin';
  return `${hash(url, 0x811c9dc5)}${hash(url, 0x050c5d1f)}.${ext}`;
}

const isHttp = (url: unknown): url is string =>
  typeof url === 'string' && /^https?:\/\//.test(url);

/** Every size of an entity's cover: any of them may be asked for offline. */
export function imageUrls(entity: { images?: ImageVariant[] | null } | null | undefined): string[] {
  return (entity?.images ?? []).map((image) => image?.url).filter(isHttp);
}

/**
 * What one download consists of. Audio must arrive; instrumentals (those
 * `wantStem` accepts) and covers are best effort.
 */
export function planAssets(
  item: { images?: ImageVariant[] | null },
  songs: Song[],
  wantStem: (url: string) => boolean,
): { required: string[]; optional: string[] } {
  const required = new Set<string>();
  const optional = new Set<string>(imageUrls(item));
  for (const song of songs) {
    if (isHttp(song.audioUrl)) required.add(song.audioUrl);
    if (isHttp(song.instrumentalAudioUrl) && wantStem(song.instrumentalAudioUrl)) {
      optional.add(song.instrumentalAudioUrl);
    }
    imageUrls(song).forEach((url) => optional.add(url));
  }
  required.forEach((url) => optional.delete(url));
  return { required: [...required], optional: [...optional] };
}

export interface Conditions {
  offline: boolean;
  /** Cellular or a metered hotspot. */
  expensive: boolean;
  wifiOnly: boolean;
}

/** Why downloads can't run right now, or null when they can. */
export function blockedBy({ offline, expensive, wifiOnly }: Conditions): 'network' | 'wifi' | null {
  if (offline) return 'network';
  if (wifiOnly && expensive) return 'wifi';
  return null;
}

type PlaylistLike = { updatedAt?: string; songs?: { _id: string }[] };

/** A downloaded playlist no longer matches the server's. */
export function playlistChanged(stored: PlaylistLike, server: PlaylistLike): boolean {
  const ids = (p: PlaylistLike) => (p.songs ?? []).map((s) => s._id).join();
  if (ids(stored) !== ids(server)) return true;
  return Date.parse(server.updatedAt ?? '') > Date.parse(stored.updatedAt ?? '');
}
