/**
 * The shared player controller (@moodify/shared/player/playerController)
 * wired to the mobile app: the engine, downloads, Now Playing + remote
 * commands, audio interruptions and "headphones unplugged → pause".
 */
import { Platform } from 'react-native';
import { AudioManager, PlaybackNotificationManager } from 'react-native-audio-api';
import {
  startPlayerController as startSharedController,
  type PlayerControls,
} from '@moodify/shared/player/playerController';
import { queryKeys } from '@moodify/shared/queryKeys';
import { getAudioEngine } from '@/audio/RNAudioEngine';
import { http } from '@/lib/api';
import i18n from '@/lib/i18n';
import { queryClient } from '@/lib/queryClient';
import { forgetFile, localPath } from '@/offline/db';
import { isOffline } from '@/offline/network';
import { useAuthStore } from '@/stores/useAuthStore';
import { toast } from '@/stores/useToastStore';
import { jam } from './connect';
import { getSongMix } from './mixCache';
import { hideNowPlaying, showNowPlaying, setUpRemoteControls } from './nowPlaying';
import { selectEffects, selectPlaybackRate, useAudioSettingsStore } from './useAudioSettingsStore';
import { usePlaybackStatus } from './usePlaybackStatus';
import { useConnectStore } from './useConnectStore';
import { useJamStore } from './useJamStore';
import { usePlayerStore } from './usePlayerStore';
import { setBackgroundTimers } from '../../modules/background-timers';

/** Android: JS timers go on this long after a pause (or a change while paused). */
const TIMERS_LINGER_MS = 10_000;

function attachSystem(controls: PlayerControls) {
  const { get, log } = controls;
  const engine = getAudioEngine();
  let resumeAfterInterruption = false;

  const unsubConnect = useConnectStore.subscribe((s, prev) => {
    if (s.remote !== prev.remote) resumeAfterInterruption = false;
  });

  // Signing out stops playback (the next account must not inherit it).
  const unsubAuth = useAuthStore.subscribe((s, prev) => {
    if (s.status === 'signedOut' && prev.status === 'signedIn') get().clearQueue();
  });

  // --- Audio session: interruptions (calls, Siri, other apps) and routes ---
  AudioManager.setSystemOptions({ ios: { category: 'playback', mode: 'default', options: [] } });
  // On Android this takes the audio focus, which pauses other apps: only on play.
  if (Platform.OS !== 'android') AudioManager.observeAudioInterruptions(true);
  const systemSubs = [
    AudioManager.addSystemEventListener('interruption', (e) => {
      log(`interruption ${e.type} shouldResume=${e.shouldResume}`);
      if (e.type === 'began') {
        resumeAfterInterruption = get().isPlaying;
        if (resumeAfterInterruption) usePlayerStore.setState({ isPlaying: false });
      } else {
        if (e.shouldResume && resumeAfterInterruption) usePlayerStore.setState({ isPlaying: true });
        resumeAfterInterruption = false;
        if (e.shouldResume && controls.keepAlive) engine.setKeepAlive(true);
      }
    }),
    AudioManager.addSystemEventListener('routeChange', (e) => {
      log(`routeChange ${e.reason}`);
      // Headphones / Bluetooth gone: pause instead of playing out loud.
      if (e.reason === 'OldDeviceUnavailable' && get().isPlaying) {
        usePlayerStore.setState({ isPlaying: false });
      }
    }),
  ];

  // --- Remote commands: lock screen, Control Center, headphones ---
  const remoteSubs = [
    PlaybackNotificationManager.addEventListener('playbackNotificationPlay', () => {
      const s = usePlayerStore.getState();
      if (!s.isPlaying) s.togglePlay();
    }),
    PlaybackNotificationManager.addEventListener('playbackNotificationPause', () => {
      const s = usePlayerStore.getState();
      if (s.isPlaying) s.togglePlay();
    }),
    PlaybackNotificationManager.addEventListener('playbackNotificationNextTrack', () => {
      void get().playNext();
    }),
    PlaybackNotificationManager.addEventListener('playbackNotificationPreviousTrack', () => {
      // playPrevious restarts the track itself after 3 s.
      void get().playPrevious();
    }),
    PlaybackNotificationManager.addEventListener('playbackNotificationSeekTo', (e) => {
      get().seekToTime(e.value);
    }),
  ];
  setUpRemoteControls();

  return () => {
    unsubConnect();
    unsubAuth();
    systemSubs.forEach((sub) => sub?.remove());
    remoteSubs.forEach((sub) => sub?.remove());
  };
}

export function startPlayerController(): () => void {
  const engine = getAudioEngine();

  // Android stops JS timers in the background: opening a track, the preload, the
  // blends and the state for the other devices all need them.
  let timersOff: ReturnType<typeof setTimeout> | null = null;
  const keepTimers = (isPlaying: boolean) => {
    if (Platform.OS !== 'android') return;
    if (timersOff) clearTimeout(timersOff);
    timersOff = null;
    setBackgroundTimers(true);
    if (isPlaying) return;
    timersOff = setTimeout(() => {
      timersOff = null;
      setBackgroundTimers(false);
    }, TIMERS_LINGER_MS);
  };

  const stop = startSharedController({
    engine,
    playerStore: usePlayerStore,
    connectStore: useConnectStore,
    settingsStore: useAudioSettingsStore,
    selectPlaybackRate,
    applyEffects: (s, prev) => {
      const fx = selectEffects(s);
      const prevFx = prev && selectEffects(prev);
      if (!prevFx || (Object.keys(fx) as (keyof typeof fx)[]).some((k) => fx[k] !== prevFx[k])) {
        engine.effects.apply(fx);
      }
    },
    getSongMix,
    isOffline,
    localPath,
    forgetFile,
    getUser: () => useAuthStore.getState().user,
    postListen: (songId, body) =>
      http.post(`/songs/${songId}/listen`, body).then(() => {
        void queryClient.invalidateQueries({ queryKey: queryKeys.listenHistory });
      }),
    t: (key) => i18n.t(key),
    toastError: (message) => toast.error(message),
    setWaiting: (waiting) => usePlaybackStatus.setState({ waiting }),
    showNowPlaying,
    hideNowPlaying,
    // Android shows the notification of a silent app as well.
    keepAliveWhileRemote: Platform.OS === 'ios',
    onPlay: () => {
      // Every time: another app may have taken the focus for good since.
      if (Platform.OS === 'android') AudioManager.observeAudioInterruptions(true);
    },
    onActivity: keepTimers,
    jam: { store: useJamStore, holdEnd: jam.holdEnd, setProbe: jam.setProbe },
    takeResume: jam.takeResume,
    attachSystem,
    dev: __DEV__,
  });

  return () => {
    stop();
    if (timersOff) clearTimeout(timersOff);
    setBackgroundTimers(false);
  };
}
