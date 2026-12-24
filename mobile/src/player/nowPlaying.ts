import { Platform } from 'react-native';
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

function enableControls() {
  // The library enables ±15 s skip by default (podcast-style buttons instead
  // of next/previous on iOS); a music player wants next/previous.
  void PlaybackNotificationManager.enableControl('skipForward', false);
  void PlaybackNotificationManager.enableControl('skipBackward', false);
  // Always there on iOS; Android has no play/pause button (and ignores the
  // headphones' one) until they are enabled.
  void PlaybackNotificationManager.enableControl('play', true);
  void PlaybackNotificationManager.enableControl('pause', true);
  void PlaybackNotificationManager.enableControl('nextTrack', true);
  void PlaybackNotificationManager.enableControl('previousTrack', true);
  void PlaybackNotificationManager.enableControl('seekTo', true);
}

/**
 * Once at startup. On Android enabling a control already posts the notification,
 * and hiding it forgets the controls: there they are set on every first show.
 */
export function setUpRemoteControls() {
  if (Platform.OS !== 'android') enableControls();
}

/**
 * Lock screen / Control Center / notification. iOS extrapolates the elapsed
 * time from `speed`, so this is called on changes only (track, play/pause,
 * seek, rate), not every tick.
 */
export function showNowPlaying(info: NowPlayingInfo) {
  const { song } = info;
  // Before the info: only that publishes them.
  if (Platform.OS === 'android' && !visible) enableControls();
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
