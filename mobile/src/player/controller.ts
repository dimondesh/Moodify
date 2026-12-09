/**
 * Drives the AudioEngine from the player store: the mobile counterpart of
 * frontend/src/layout/AudioPlayer.tsx (+ the Media Session part of
 * PlaybackControls.tsx). Same rules as the web, see its git log for why:
 * - source reconciler keyed on song id + playback URL only; the instrumental
 *   toggle swaps the URL and keeps the position; a sticky instrumental ends on
 *   a track without a stem;
 * - play/pause, seek (seekVersion only, never position echoes), rate, volume;
 * - one end-of-track path (engine 'ended' + stall near the end), repeat one
 *   restarts, otherwise playNext (single-flight in the store);
 * - listen recorded by the shared listenTracker, same endpoint/context as the web;
 * - a missing file stops with "track unavailable", Play retries it.
 * Mobile only: the next track is fetched and opened on the standby deck 30 s
 * before the end (gapless start), Now Playing + remote commands, audio
 * interruptions and "headphones unplugged → pause".
 */
import { AudioManager, PlaybackNotificationManager } from 'react-native-audio-api';
import { createListenTracker } from '@moodify/shared/lib/listenTracker';
import { peekNextSong } from '@moodify/shared/player/peekNextSong';
import type { PlayerStore } from '@moodify/shared/player/playerStore';
import { queryKeys } from '@moodify/shared/queryKeys';
import { getAudioEngine } from '@/audio/RNAudioEngine';
import { http } from '@/lib/api';
import i18n from '@/lib/i18n';
import { queryClient } from '@/lib/queryClient';
import { forgetFile, localPath } from '@/offline/db';
import { isOffline } from '@/offline/network';
import { useAuthStore } from '@/stores/useAuthStore';
import { toast } from '@/stores/useToastStore';
import { hideNowPlaying, showNowPlaying } from './nowPlaying';
import { selectEffects, selectPlaybackRate, useAudioSettingsStore } from './useAudioSettingsStore';
import { usePlayerStore } from './usePlayerStore';

const POSITION_SYNC_MS = 500;
const PRELOAD_BEFORE_END_SEC = 30;
const STALL_NEAR_END_SEC = 2;
const STALL_TIMEOUT_MS = 1500;
/** 5xx / 429 retries before giving up (~1+2+4+8+10 s), as on the web. */
const MAX_SERVER_RETRIES = 5;
/** No network: keep retrying this long, then stop with "unavailable". */
const NETWORK_RETRY_WINDOW_MS = 60_000;
const UNAVAILABLE = 'player.trackUnavailable';

type LogSink = (line: string) => void;
const log = (msg: string) => {
  if (!__DEV__) return;
  console.log(`[player] ${msg}`);
  // src/dev/playerAutotest.ts collects these while it runs.
  (globalThis as { __moodifyPlayerLog?: LogSink }).__moodifyPlayerLog?.(`[player] ${msg}`);
};

/** A stem can play when there is a network, or it was downloaded. */
const usableStem = (url: string | null | undefined) =>
  url && (!isOffline() || localPath(url)) ? url : null;

const playbackUrl = (s: PlayerStore): string | null => {
  const song = s.currentSong;
  if (!song) return null;
  const stem = s.instrumentalMode ? usableStem(song.instrumentalAudioUrl) : null;
  return stem ?? song.audioUrl ?? null;
};

/** What the engine opens: the downloaded file when there is one, else the URL. */
const sourceFor = (url: string) => localPath(url) ?? url;

let started = false;

export function startPlayerController(): () => void {
  if (started) return () => {};
  started = true;
  const engine = getAudioEngine();
  const get = usePlayerStore.getState;

  /** What the engine has (or is about to have) open. */
  let loaded: { songId: string | null; url: string | null } = { songId: null, url: null };
  /** Bumped on every new source: stale async work (opens, probes, retries) checks it. */
  let loadGen = 0;
  let loadPending = false;
  /** A seek made while the new source was still opening: applied by the open. */
  let pendingSeek: number | null = null;
  /** i18n key of why the current track can't play; Play re-shows it or retries. */
  let stopReason: string | null = null;
  let retry = { attempts: 0, firstFailAt: 0, reachableRetried: false };
  let retryTimer: ReturnType<typeof setTimeout> | null = null;

  let endHandled = false;
  let lastPos = 0;
  let lastProgressAt = Date.now();
  const listenTracker = createListenTracker();
  /** Song id whose successor was already prepared/preloaded. */
  let preparedFor: string | null = null;
  let resumeAfterInterruption = false;

  const rate = () => selectPlaybackRate(useAudioSettingsStore.getState());

  const refreshNowPlaying = () => {
    const s = get();
    if (!s.currentSong) {
      hideNowPlaying();
      return;
    }
    const snap = engine.snapshot();
    showNowPlaying({
      song: s.currentSong,
      instrumental: Boolean(
        loaded.url && loaded.url === s.currentSong.instrumentalAudioUrl,
      ),
      isPlaying: s.isPlaying,
      position: snap.source ? snap.position : s.currentTime,
      duration: snap.duration || s.duration,
      rate: rate(),
      instrumentalLabel: i18n.t('player.instrumental'),
    });
  };

  const cancelRetry = () => {
    if (retryTimer) clearTimeout(retryTimer);
    retryTimer = null;
  };

  const resetRetry = () => {
    cancelRetry();
    retry = { attempts: 0, firstFailAt: 0, reachableRetried: false };
  };

  const stopWith = (reason: string) => {
    cancelRetry();
    stopReason = reason;
    usePlayerStore.setState({ isPlaying: false });
    toast.error(i18n.t(reason));
  };

  const openSource = (url: string, startAt: number, gen: number) => {
    if (gen !== loadGen) return;
    loadPending = false;
    if (pendingSeek !== null) {
      startAt = pendingSeek;
      pendingSeek = null;
    }
    const source = sourceFor(url);
    const local = source !== url;
    const wasPreloaded = engine.preloadedSource === source;
    // Offline and not downloaded: stop, as the web does. The old source goes,
    // or Play would resume it under this title.
    if (!local && !wasPreloaded && isOffline()) {
      engine.stop();
      stopWith(UNAVAILABLE);
      return;
    }
    const t0 = Date.now();
    const ok = engine.load(source, { startAt, autoplay: get().isPlaying });
    log(`open ${ok ? 'ok' : 'FAILED'} ${Date.now() - t0}ms preloaded=${wasPreloaded} local=${local} at=${startAt.toFixed(1)}`);
    if (!ok) {
      // A broken download: drop the file, the retry streams the URL.
      if (local) forgetFile(url);
      handleOpenFailure(url, gen);
      return;
    }
    retry = { attempts: 0, firstFailAt: 0, reachableRetried: false };
    const s = get();
    const d = engine.snapshot().duration;
    if (d > 0) s.setDuration(d, d);
    else if (s.currentSong?.duration) s.setDuration(s.currentSong.duration, s.currentSong.duration);
    refreshNowPlaying();
  };

  const scheduleRetry = (url: string, gen: number) => {
    if (retryTimer) return;
    const delay = Math.min(1000 * 2 ** retry.attempts, 10_000);
    retry.attempts += 1;
    log(`retry in ${delay}ms (attempt ${retry.attempts})`);
    retryTimer = setTimeout(() => {
      retryTimer = null;
      // Resume from the user's last seek or the last played second.
      openSource(url, get().currentTime, gen);
    }, delay);
  };

  /**
   * The engine could not open the URL (or lost it for good). Like the web's
   * probe: a missing file stops, a server hiccup or no network retries.
   */
  const handleOpenFailure = (url: string, gen: number) => {
    // Offline there is nothing to probe or wait for (not downloaded).
    if (isOffline()) {
      stopWith(UNAVAILABLE);
      return;
    }
    if (!retry.firstFailAt) retry.firstFailAt = Date.now();
    fetch(url, { headers: { Range: 'bytes=0-1' } }).then(
      (resp) => {
        if (gen !== loadGen) return;
        const transient = resp.status >= 500 || resp.status === 429;
        if (transient && retry.attempts < MAX_SERVER_RETRIES) {
          scheduleRetry(url, gen);
          return;
        }
        // Reachable now: the failure may have been a drop that recovered. Once.
        if (resp.ok && !retry.reachableRetried) {
          retry.reachableRetried = true;
          scheduleRetry(url, gen);
          return;
        }
        log(`source unavailable (HTTP ${resp.status})`);
        stopWith(UNAVAILABLE);
      },
      () => {
        if (gen !== loadGen) return;
        if (Date.now() - retry.firstFailAt < NETWORK_RETRY_WINDOW_MS) scheduleRetry(url, gen);
        else stopWith(UNAVAILABLE);
      },
    );
  };

  // --- Source reconciler: song id / playback URL only ---
  const reconcileSource = () => {
    const s = get();
    const song = s.currentSong;
    const songId = song?._id ?? null;
    const songChanged = loaded.songId !== songId;
    if (songChanged) {
      // Chain break: sticky instrumental ends when the new track has no stem.
      if (s.instrumentalMode && !song?.instrumentalAudioUrl) s.setInstrumentalMode(false);
      endHandled = false;
      lastPos = 0;
      lastProgressAt = Date.now();
      preparedFor = null;
    }
    const url = playbackUrl(get());
    if (!songId || !url) {
      // No playable source yet (hydrating) or no song: drop the old one now,
      // or Play would resume it under the new title.
      if (loaded.url) {
        loadGen++;
        loadPending = false;
        resetRetry();
        engine.stop();
      }
      loaded = { songId, url: null };
      if (!songId) hideNowPlaying();
      return;
    }
    if (!songChanged && loaded.url === url) return;

    const resumeAt = !songChanged && loaded.url ? engine.snapshot().position : 0;
    loaded = { songId, url };
    pendingSeek = null;
    stopReason = null;
    resetRetry();
    const gen = ++loadGen;
    loadPending = true;
    // Opening blocks the JS thread: let the new title render first.
    setTimeout(() => openSource(url, resumeAt, gen), 0);
  };

  // --- Play / pause reconciler ---
  const reconcilePlaying = () => {
    const s = get();
    if (!s.isPlaying) {
      engine.pause();
      refreshNowPlaying();
      return;
    }
    if (stopReason === UNAVAILABLE && loaded.url) {
      // The CDN may be back: try again from scratch instead of only repeating the error.
      stopReason = null;
      resetRetry();
      const gen = ++loadGen;
      openSource(loaded.url, s.currentTime, gen);
      return;
    }
    if (stopReason) {
      stopWith(stopReason);
      return;
    }
    // A pending open autoplays by itself; playing now would resume the old deck.
    if (loadPending) return;
    if (engine.snapshot().state === 'error' && loaded.url) {
      resetRetry();
      openSource(loaded.url, s.currentTime, ++loadGen);
      return;
    }
    engine.play();
    refreshNowPlaying();
  };

  // --- Seek reconciler: seekVersion only ---
  const reconcileSeek = () => {
    const target = get().currentTime;
    if (!Number.isFinite(target)) return;
    if (loadPending) {
      pendingSeek = target;
      return;
    }
    const snap = engine.snapshot();
    if (!snap.source) return;
    if (Math.abs(snap.position - target) < 0.25) return;
    engine.seek(target);
    lastPos = target;
    lastProgressAt = Date.now();
    if (target < snap.duration - 1) endHandled = false;
    refreshNowPlaying();
  };

  const handleTrackEnd = () => {
    if (endHandled) return;
    endHandled = true;
    const s = get();
    const songIdBefore = s.currentSong?._id;
    log(`track end (repeat=${s.repeatMode})`);
    if (s.repeatMode === 'one') {
      endHandled = false;
      engine.seek(0);
      engine.play();
      s.setCurrentTime(0, true);
      refreshNowPlaying();
      return;
    }
    void s.playNext().finally(() => {
      if (get().currentSong?._id === songIdBefore) endHandled = false;
    });
  };

  // --- Listen recording (same rules and request as the web) ---
  const maybeRecordListen = () => {
    const s = get();
    const song = s.currentSong;
    if (!song) return;
    const user = useAuthStore.getState().user;
    const record = listenTracker.update({
      songId: song._id,
      position: s.currentTime,
      duration: song.duration || 0,
      isPlaying: s.isPlaying,
      seekVersion: s.seekVersion,
      canRecord: Boolean(user && !user.isAnonymous),
    });
    if (!record) return;
    const ctx = s.currentPlaybackContext;
    const valid = ctx?.type === 'album' || ctx?.type === 'playlist' || ctx?.type === 'artist';
    http
      .post(`/songs/${song._id}/listen`, valid ? { playbackContext: ctx } : {})
      .then(() => {
        log(`listen recorded ${song._id}`);
        void queryClient.invalidateQueries({ queryKey: queryKeys.listenHistory });
      })
      .catch((e) => {
        listenTracker.failed(song._id);
        console.warn('[player] failed to record listen', e);
      });
  };

  // --- Preload: fetch the next song's data and open it on the standby deck ---
  const maybePreload = (position: number, duration: number) => {
    const s = get();
    const song = s.currentSong;
    if (!song || preparedFor === song._id) return;
    if (duration - position > PRELOAD_BEFORE_END_SEC) return;
    preparedFor = song._id;
    const next = peekNextSong(s);
    log(`preload: next=${next?._id ?? 'none'}`);
    if (!next) return;
    void (async () => {
      let candidate = next;
      if (!candidate.audioUrl || candidate.lyrics === undefined) {
        await get().prepareSong(candidate._id);
        const now = get();
        if (now.currentSong?._id !== song._id) return;
        const again = peekNextSong(now);
        if (!again || again._id !== next._id) return;
        candidate = again;
      }
      const now = get();
      if (now.currentSong?._id !== song._id) return;
      // The store's sticky rule: instrumental continues if the next song has a stem.
      const stem = now.instrumentalMode ? usableStem(candidate.instrumentalAudioUrl) : null;
      const url = stem ?? candidate.audioUrl;
      if (!url || (isOffline() && !localPath(url))) return;
      const t0 = Date.now();
      engine.preload(sourceFor(url));
      log(`preloaded ${candidate._id} in ${Date.now() - t0}ms`);
    })();
  };

  // --- Engine → store: position every 500 ms, end of track, errors ---
  const tick = setInterval(() => {
    const s = get();
    const song = s.currentSong;
    if (!song) return;
    const snap = engine.snapshot();
    if (snap.state !== 'playing') return;
    const now = Date.now();
    const pos = snap.position;
    const duration = snap.duration || song.duration;
    if (
      !endHandled &&
      s.isPlaying &&
      duration > 0 &&
      pos >= duration - STALL_NEAR_END_SEC &&
      pos === lastPos &&
      now - lastProgressAt >= STALL_TIMEOUT_MS
    ) {
      handleTrackEnd();
      return;
    }
    if (pos !== lastPos) {
      lastPos = pos;
      lastProgressAt = now;
    }
    s.setCurrentTime(pos, true);
    maybePreload(pos, duration);
  }, POSITION_SYNC_MS);

  const offEnded = engine.on('ended', handleTrackEnd);
  let lostHandledGen = -1;
  const offChange = engine.on('change', () => {
    const snap = engine.snapshot();
    // The deck gave up reconnecting mid-track: same path as a failed open.
    if (snap.state === 'error' && loaded.url && !loadPending && lostHandledGen !== loadGen) {
      lostHandledGen = loadGen;
      handleOpenFailure(loaded.url, loadGen);
    }
  });

  const unsubPlayer = usePlayerStore.subscribe((s, prev) => {
    const songChanged = s.currentSong?._id !== prev.currentSong?._id;
    if (
      songChanged ||
      s.currentSong?.audioUrl !== prev.currentSong?.audioUrl ||
      s.currentSong?.instrumentalAudioUrl !== prev.currentSong?.instrumentalAudioUrl ||
      s.instrumentalMode !== prev.instrumentalMode
    ) {
      reconcileSource();
    }
    if (s.isPlaying !== prev.isPlaying) reconcilePlaying();
    if (s.seekVersion !== prev.seekVersion) reconcileSeek();
    if (s.masterVolume !== prev.masterVolume) engine.setVolume(s.masterVolume / 100);
    if (s.currentTime !== prev.currentTime || s.isPlaying !== prev.isPlaying) maybeRecordListen();
    // Title/album/artwork arrived (album title enrichment, hydrate).
    if (
      !songChanged &&
      s.currentSong &&
      (s.currentSong.albumTitle !== prev.currentSong?.albumTitle ||
        s.currentSong.images !== prev.currentSong?.images)
    ) {
      refreshNowPlaying();
    }
    // The queue changed under a preloaded next track: let it be chosen again.
    if (
      s.userQueue !== prev.userQueue ||
      s.queue !== prev.queue ||
      s.shuffleHistory !== prev.shuffleHistory ||
      s.repeatMode !== prev.repeatMode
    ) {
      preparedFor = null;
    }
  });

  const unsubSettings = useAudioSettingsStore.subscribe((s, prev) => {
    const next = selectPlaybackRate(s);
    if (next !== selectPlaybackRate(prev)) {
      engine.setRate(next);
      refreshNowPlaying();
    }
    const fx = selectEffects(s);
    const prevFx = selectEffects(prev);
    if ((Object.keys(fx) as (keyof typeof fx)[]).some((k) => fx[k] !== prevFx[k])) {
      engine.effects.apply(fx);
    }
  });

  // Signing out stops playback (the next account must not inherit it).
  const unsubAuth = useAuthStore.subscribe((s, prev) => {
    if (s.status === 'signedOut' && prev.status === 'signedIn') get().clearQueue();
  });

  // --- Audio session: interruptions (calls, Siri, other apps) and routes ---
  AudioManager.setSystemOptions({ ios: { category: 'playback', mode: 'default', options: [] } });
  AudioManager.observeAudioInterruptions(true);
  const systemSubs = [
    AudioManager.addSystemEventListener('interruption', (e) => {
      log(`interruption ${e.type} shouldResume=${e.shouldResume}`);
      if (e.type === 'began') {
        resumeAfterInterruption = get().isPlaying;
        if (resumeAfterInterruption) usePlayerStore.setState({ isPlaying: false });
      } else {
        if (e.shouldResume && resumeAfterInterruption) usePlayerStore.setState({ isPlaying: true });
        resumeAfterInterruption = false;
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
      if (!get().isPlaying) get().togglePlay();
    }),
    PlaybackNotificationManager.addEventListener('playbackNotificationPause', () => {
      if (get().isPlaying) get().togglePlay();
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
  // The library enables ±15 s skip by default (podcast-style buttons instead
  // of next/previous on iOS); a music player wants next/previous.
  void PlaybackNotificationManager.enableControl('skipForward', false);
  void PlaybackNotificationManager.enableControl('skipBackward', false);
  void PlaybackNotificationManager.enableControl('nextTrack', true);
  void PlaybackNotificationManager.enableControl('previousTrack', true);
  void PlaybackNotificationManager.enableControl('seekTo', true);

  engine.setRate(rate());
  engine.setVolume(get().masterVolume / 100);
  engine.effects.apply(selectEffects(useAudioSettingsStore.getState()));
  reconcileSource();

  return () => {
    started = false;
    clearInterval(tick);
    cancelRetry();
    offEnded();
    offChange();
    unsubPlayer();
    unsubSettings();
    unsubAuth();
    systemSubs.forEach((sub) => sub?.remove());
    remoteSubs.forEach((sub) => sub?.remove());
    engine.stop();
    hideNowPlaying();
  };
}
