import { PlaybackNotificationManager } from 'react-native-audio-api';
import type { Song } from '@moodify/shared/types';
import { IMAGE_SIZES, pickImageUrl } from '@/lib/images';

export interface NowPlayingInfo {
  song: Song;
  instrumental: boolean;
  isPlaying: boolean;
  position: number;
  duration: number;
  rate: number;
  instrumentalLabel: string;
}

let visible = false;

/**
 * Lock screen / Control Center / notification. iOS extrapolates the elapsed
 * time from `speed`, so this is called on changes only (track, play/pause,
 * seek, rate), not every tick.
 */
export function showNowPlaying(info: NowPlayingInfo) {
  const { song } = info;
  visible = true;
  PlaybackNotificationManager.show({
    title: info.instrumental ? `${song.title} (${info.instrumentalLabel})` : song.title,
    artist: song.artist?.map((a) => a.name).join(', ') ?? '',
    album: song.albumTitle ?? '',
    isExplicit: Boolean(song.explicit),
    artwork: pickImageUrl(song.images, IMAGE_SIZES.large),
    duration: info.duration || song.duration,
    elapsedTime: info.position,
    speed: info.isPlaying ? info.rate : 0,
    state: info.isPlaying ? 'playing' : 'paused',
  }).catch((e) => console.warn('[player] now playing failed', e));
}

export function hideNowPlaying() {
  if (!visible) return;
  visible = false;
  PlaybackNotificationManager.hide().catch(() => {});
}
