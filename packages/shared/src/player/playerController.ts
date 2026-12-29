/**
 * Drives the AudioEngine from the player store, on mobile
 * (mobile/src/player/controller.ts) and in the desktop app
 * (frontend/src/audio/desktopPlayer.ts): the counterpart of the browser's
 * frontend/src/layout/AudioPlayer.tsx. Same rules, see its git log for why:
 * - source reconciler keyed on song id + playback URL only; the instrumental
 *   toggle swaps the URL and keeps the position; a sticky instrumental ends on
 *   a track without a stem;
 * - play/pause, seek (seekVersion only, never position echoes), rate, volume;
 * - one end-of-track path (engine 'ended' + stall near the end), repeat one
 *   restarts, otherwise playNext (single-flight in the store);
 * - listen recorded by the shared listenTracker, same endpoint/context as the web;
 * - a missing file stops with "track unavailable", Play retries it.
 * A skip never waits: the store switches first (its platform flag
 * `switchBeforeData`), the old track goes silent at once and the new one opens
 * in the background; no fade on a manual skip, with the crossfade on either.
 * Not in the browser: the next track is fetched and opened on the standby deck soon
 * after the current one starts (gapless start, instant skip), crossfade (phase 7a, transitions.ts), Now
 * Playing + remote commands, audio interruptions and "headphones unplugged →
 * pause".
 *
 * Gapless: ~2 s before the end the preloaded next track is scheduled on the
 * audio clock to start exactly where the current one ends (engine.armGapless);
 * the usual end path (ended → playNext → reconciler) then only switches decks.
 * Without it the JS round trip left ~30 ms of silence between album tracks.
 *
 * Crossfade: N s before the end the controller calls playNext() itself with a
 * pending transition; the source reconciler then loads the new song with a
 * crossfade instead of a cut, so the store, Now Playing and the listen counter
 * switch to the new song as it fades in. The old song's tail still counts
 * toward its listen.
 *
 * AutoMix (phase 7b, automix.ts): once the next track is preloaded, both
 * tracks' analyses are fetched and a plan made. With one, the track is
 * "shortened" to its exit point (store duration, Now Playing, seeking stops
 * AUTOMIX_SEEK_MARGIN_SEC before it); AUTOMIX_ARM_SEC before it the engine
 * schedules the whole blend on the audio clock (engine.armAutoMix), and at the
 * exit point playNext() runs with a pending `automix` transition, so the store
 * and Now Playing switch as the blend starts. No plan (no analysis, tempos too
 * far apart, album context, speed ≠ 1, repeat one…) → the crossfade setting.
 */
import type { AudioEngine, Transition } from '../audio/types';
import { sendPlayEvent } from '../api/music';
import type { SongMixAnalysis } from '../api/music';
import { createListenTracker, createPlayTracker, type PlayEvent } from '../lib/listenTracker';
import type { Song } from '../types';
import { pairSeed, planAutoMix, wallTime, type AutoMixPlan } from './automix';
import { blendEnd, getBlend, setBlend, type Blend } from './blend';
import type { ConnectState } from './connect';
import { isInJam, type AudioProbe, type JamState } from './jam';
import { peekNextSong, peekPreviousSong, peekUpcoming } from './peekNextSong';
import type { PlaybackContext, PlayerStore } from './playerStore';
import { crossfadeStart, planTrackTransition, STEM_FADE_SEC } from './transitions';

const POSITION_SYNC_MS = 500;
/**
 * Prepare the next song this long after the current one starts: its data (an
 * API request) and its file opened on the standby deck, so a skip doesn't wait
 * on the network (measured: ~220 ms on a fast network otherwise, ~70 ms with
 * it). Not at once: rapid skipping would open files nobody hears.
 */
const PRELOAD_AFTER_START_SEC = 2;
/**
 * On a slow network the current track's download goes first: the next one
 * opens once this much of it is ahead, or near the end at the latest.
 */
const PRELOAD_BUFFER_SEC = 20;
const PRELOAD_LATEST_SEC = 30;
/** A preload that failed is tried again after this. */
const PRELOAD_RETRY_MS = 5000;
/** Song data (file URLs) fetched ahead for this many next songs: fast skipping needs no request. */
const PREPARE_AHEAD = 3;
/** Loading shorter than this shows no glow. */
const WAITING_AFTER_MS = 350;
const STALL_NEAR_END_SEC = 2;
const STALL_TIMEOUT_MS = 1500;
/** Schedule the fade's start with a timer once it is this close (the tick is 500 ms). */
const CROSSFADE_SCHEDULE_AHEAD_SEC = 0.6;
/** Arm the gapless start this close to the end (wall seconds; the tick is 500 ms). */
const GAPLESS_ARM_SEC = 2;
/** Schedule an AutoMix blend this close to its exit point (the next track's seek must land). */
const AUTOMIX_ARM_SEC = 3;
/** With an AutoMix plan, seeking stops this far before the exit point. */
const AUTOMIX_SEEK_MARGIN_SEC = 2.5;
/** Too close to the exit point to arm the blend any more: drop it (crossfade setting). */
const AUTOMIX_LATE_SEC = 0.6;
/** The outgoing track glides half way to the next one's tempo over this long... */
const AUTOMIX_GLIDE_SEC = 10;
/** ...done this long (wall seconds) before the exit point, before arming. */
const AUTOMIX_GLIDE_END_SEC = 4.5;
/**
 * Instrumental on/off waits this close to an AutoMix exit (wall seconds), and
 * from the glide's start when there is one: the swap takes the standby deck
 * (the preloaded next track) and the next track's file changes too, so the
 * blend could not be armed in time.
 */
const AUTOMIX_SWAP_LOCK_SEC = 10;
/** 5xx / 429 retries before giving up (~1+2+4+8+10 s), as on the web. */
const MAX_SERVER_RETRIES = 5;
/** No network: keep retrying this long, then stop with "unavailable". */
const NETWORK_RETRY_WINDOW_MS = 60_000;
const UNAVAILABLE = 'player.trackUnavailable';

interface Store<T> {
  getState(): T;
  subscribe(listener: (state: T, prev: T) => void): () => void;
}

export interface PlayerSettings {
  crossfadeSeconds: number;
  automixEnabled: boolean;
}

export interface NowPlaying {
  song: Song;
  instrumental: boolean;
  isPlaying: boolean;
  position: number;
  duration: number;
  rate: number;
  instrumentalLabel: string;
}

/** What the system tells the player: interruptions, lost headphones, remote buttons. */
export interface PlayerControls {
  /** This device's player: empty while another device plays. */
  get(): PlayerStore;
  readonly keepAlive: boolean;
  log(message: string): void;
}

/** The app around the controller. */
export interface PlayerPlatform<Settings extends PlayerSettings> {
  engine: AudioEngine;
  playerStore: Store<PlayerStore> & { setState(patch: Partial<PlayerStore>): void };
  connectStore: Store<ConnectState>;
  settingsStore: Store<Settings>;
  selectPlaybackRate(settings: Settings): number;
  /** The settings changed (or the start): EQ, reverb, normalization, if the engine doesn't follow them itself. */
  applyEffects?(settings: Settings, prev: Settings | null): void;
  getSongMix(songId: string): Promise<SongMixAnalysis | null>;
  isOffline(): boolean;
  /** The downloaded file for a URL, null when there is none. */
  localPath(url: string): string | null;
  /** A download that can't be opened. */
  forgetFile(url: string): void;
  /** The signed-in user; null: nothing is counted. */
  getUser(): { isAnonymous?: boolean } | null;
  postListen(songId: string, body: object): Promise<unknown>;
  t(key: string): string;
  toastError(message: string): void;
  setWaiting(waiting: boolean): void;
  showNowPlaying(info: NowPlaying): void;
  hideNowPlaying(): void;
  /** Keep the app awake with silence while another device plays (iOS). */
  keepAliveWhileRemote?: boolean;
  /** Playback starts, or comes back from another device. */
  onPlay?(): void;
  /** The player changed (not only the position). */
  onActivity?(isPlaying: boolean): void;
  /** Where a song taken over from another device goes on from, once; else 0. */
  takeResume?(songId: string): number;
  /**
   * Listening together (./jam): normal speed, plain cuts between tracks, and a
   * guest's track end waits for the host's.
   */
  jam?: {
    store: Pick<Store<JamState>, 'getState' | 'subscribe'>;
    holdEnd(): boolean;
    setProbe(probe: AudioProbe | null): void;
  };
  /** System events; returns how to stop. */
  attachSystem?(controls: PlayerControls): () => void;
  dev: boolean;
}

type LogSink = (line: string) => void;
let dev = false;
const log = (msg: string) => {
  if (!dev) return;
  console.log(`[player] ${msg}`);
  // src/dev/playerAutotest.ts collects these while it runs.
  (globalThis as { __moodifyPlayerLog?: LogSink }).__moodifyPlayerLog?.(`[player] ${msg}`);
};

const coverOf = (song: Song | null) => song?.images?.[0]?.url;

let started = false;

export function startPlayerController<Settings extends PlayerSettings>(
  platform: PlayerPlatform<Settings>,
): () => void {
  if (started) return () => {};
  started = true;
  dev = platform.dev;
  const {
    engine,
    playerStore: usePlayerStore,
    connectStore: useConnectStore,
    settingsStore: useAudioSettingsStore,
    selectPlaybackRate,
    getSongMix,
    isOffline,
    localPath,
    forgetFile,
    getUser,
    t,
    toastError,
    setWaiting,
    showNowPlaying,
    hideNowPlaying,
  } = platform;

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

  /**
   * The player as this device's audio sees it: empty while another device
   * plays (./connect), when the store only shows that device.
   */
  const get = (): PlayerStore => {
    const s = usePlayerStore.getState();
    return useConnectStore.getState().remote ? { ...s, currentSong: null, isPlaying: false } : s;
  };

  /** What the engine has (or is about to have) open. */
  let loaded: { songId: string | null; url: string | null } = { songId: null, url: null };
  /** Bumped on every new source: stale async work (opens, probes, retries) checks it. */
  let loadGen = 0;
  let loadPending = false;
  /** The load (loadGen) whose source has opened / whose failure was handled. */
  let openedGen = -1;
  let failedGen = -1;
  let openStartedAt = 0;
  /** A seek made while the new source was still opening: applied by the open. */
  let pendingSeek: number | null = null;
  /** i18n key of why the current track can't play; Play re-shows it or retries. */
  let stopReason: string | null = null;
  let retry = { attempts: 0, firstFailAt: 0, reachableRetried: false };
  let retryTimer: ReturnType<typeof setTimeout> | null = null;

  let endHandled = false;
  let lastPos = 0;
  let lastProgressAt = Date.now();
  let listenTracker = createListenTracker();
  const playTracker = createPlayTracker();
  /** Song id whose successor was already prepared/preloaded. */
  let preparedFor: string | null = null;
  /** Song id whose "previous" song data was already requested. */
  let previousPreparedFor: string | null = null;
  /** Song id whose crossfade was already scheduled or started. */
  let crossfadeFor: string | null = null;
  let crossfadeTimer: ReturnType<typeof setTimeout> | null = null;
  type ListenFrom = { song: Song; ctx: PlaybackContext | null; seekVersion: number };
  /** Set by beginCrossfade / beginAutoMix, taken by the source reconciler on the song change. */
  let pendingTransition: {
    songId: string;
    fadeSec: number;
    kind?: 'automix';
    /** Where the next song comes in, seconds. */
    inFrom?: number;
    /** What the full-screen player shows meanwhile. */
    blend?: Blend;
    from: ListenFrom;
  } | null = null;
  /** The AutoMix plan for the current song into the next one (its preloaded source). */
  let automix: { songId: string; nextId: string; source: string; plan: AutoMixPlan } | null = null;
  /** `<songId>><next source>` already planned (or being planned): asked once. */
  let automixKey: string | null = null;
  let automixTimer: ReturnType<typeof setTimeout> | null = null;
  /** The plan whose tempo glide the current track took (its key), if any. */
  let glidedFor: string | null = null;
  /** The song that came in through an AutoMix blend, while the blend may still run. */
  let blendSongId: string | null = null;
  /** An instrumental on/off held back by swapLocked(): the tick applies it after. */
  let swapDeferred = false;
  /** The song fading out: its tail still counts toward its listen. */
  let outgoingListen: (ListenFrom & { tracker: ReturnType<typeof createListenTracker> }) | null =
    null;

  const inJam = () => Boolean(platform.jam && isInJam(platform.jam.store.getState()));
  const rate = () => (inJam() ? 1 : selectPlaybackRate(useAudioSettingsStore.getState()));
  const crossfadeSec = () =>
    inJam() ? 0 : useAudioSettingsStore.getState().crossfadeSeconds;

  const cancelCrossfadeTimer = () => {
    if (crossfadeTimer) clearTimeout(crossfadeTimer);
    crossfadeTimer = null;
  };

  const cancelAutomixTimer = () => {
    if (automixTimer) clearTimeout(automixTimer);
    automixTimer = null;
  };

  /** The AutoMix plan, if it is for this song. */
  const automixFor = (songId: string | null | undefined) =>
    automix && songId && automix.songId === songId ? automix : null;

  /** Near an AutoMix exit, armed, or blending: a source swap would undo the blend. */
  const swapLocked = (): boolean => {
    if (engine.automixArmed || automixTimer) return true;
    const songId = get().currentSong?._id;
    if (blendSongId && blendSongId === songId) {
      if (engine.transitioning || engine.currentRate.gliding) return true;
      blendSongId = null;
    }
    const mix = automixFor(songId);
    if (!mix) return false;
    const r = mix.plan.outRate || 1;
    const lock =
      Math.abs(r - 1) < 1e-4 ? AUTOMIX_SWAP_LOCK_SEC : AUTOMIX_GLIDE_SEC + AUTOMIX_GLIDE_END_SEC + 1;
    return (mix.plan.exitAt - engine.snapshot().position) / r < lock;
  };

  /** Position last given to the system while another device plays. */
  let remoteShown = { position: 0, at: 0, speed: 0 };

  /** Another device plays: the system shows it and its buttons control it. */
  const showRemoteNowPlaying = () => {
    const s = usePlayerStore.getState();
    if (!s.currentSong) {
      hideNowPlaying();
      return;
    }
    remoteShown = {
      position: s.currentTime,
      at: Date.now(),
      speed: s.isPlaying ? rate() : 0,
    };
    showNowPlaying({
      song: s.currentSong,
      instrumental: s.instrumentalMode && Boolean(s.currentSong.instrumentalAudioUrl),
      isPlaying: s.isPlaying,
      position: s.currentTime,
      duration: s.duration,
      rate: rate(),
      instrumentalLabel: t('player.instrumental'),
    });
  };

  let keepAlive = false;
  /** iOS only: Android shows the notification of a silent app as well. */
  const syncKeepAlive = () => {
    const on =
      Boolean(platform.keepAliveWhileRemote) &&
      useConnectStore.getState().remote &&
      usePlayerStore.getState().isPlaying;
    if (on === keepAlive) return;
    keepAlive = on;
    engine.setKeepAlive(on);
  };

  const refreshNowPlaying = () => {
    if (useConnectStore.getState().remote) {
      showRemoteNowPlaying();
      return;
    }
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
      // AutoMix: the track ends (for the listener) where the blend starts.
      duration: automixFor(s.currentSong._id)?.plan.exitAt ?? (snap.duration || s.duration),
      // The elapsed time runs only once there is sound.
      rate: snap.state === 'loading' || !snap.source ? 0 : rate(),
      instrumentalLabel: t('player.instrumental'),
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
    toastError(t(reason));
  };

  const openSource = (
    url: string,
    startAt: number,
    gen: number,
    transition: Transition = { kind: 'cut' },
    follow = false,
  ) => {
    if (gen !== loadGen) return;
    loadPending = false;
    if (pendingSeek !== null) {
      startAt = pendingSeek;
      pendingSeek = null;
      follow = false;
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
    openedGen = -1;
    failedGen = -1;
    openStartedAt = Date.now();
    log(
      `open preloaded=${wasPreloaded} local=${local} at=${startAt.toFixed(1)}` +
        (transition.kind === 'crossfade' ? ` crossfade=${transition.duration.toFixed(2)}s` : ''),
    );
    // Returns at once; onEngineChange() sees it opened or failed.
    engine.load(source, { startAt, autoplay: get().isPlaying, transition, follow });
    onEngineChange();
    refreshNowPlaying();
  };

  /** The engine's state changed: the current load opened, failed, or the stream was lost. */
  const onEngineChange = () => {
    updateWaiting();
    if (!loaded.url || loadPending) return;
    const snap = engine.snapshot();
    if (snap.state === 'error') {
      if (failedGen === loadGen) return;
      failedGen = loadGen;
      const { url } = loaded;
      log(`open FAILED ${Date.now() - openStartedAt}ms ${snap.error}`);
      // A broken download: drop the file, the retry streams the URL.
      if (localPath(url)) forgetFile(url);
      handleOpenFailure(url, loadGen);
      return;
    }
    if (openedGen === loadGen || snap.source !== sourceFor(loaded.url)) return;
    if (snap.state !== 'ready' && snap.state !== 'playing' && snap.state !== 'paused') return;
    openedGen = loadGen;
    log(`open ok ${Date.now() - openStartedAt}ms`);
    retry = { attempts: 0, firstFailAt: 0, reachableRetried: false };
    applyDuration();
    // The next pair's plan now, not on the next tick: the duration settles at once.
    maybePlanAutoMix();
  };

  // --- "Waiting for the network" for the progress bars ---
  let waitingTimer: ReturnType<typeof setTimeout> | null = null;
  let waitingShown = false;
  const updateWaiting = () => {
    const s = get();
    const snap = engine.snapshot();
    const waiting =
      Boolean(s.currentSong) &&
      s.isPlaying &&
      !stopReason &&
      (!loaded.url || loadPending || snap.state === 'loading' || snap.state === 'error' ||
        (snap.state === 'playing' && snap.buffering));
    if (!waiting) {
      if (waitingTimer) clearTimeout(waitingTimer);
      waitingTimer = null;
      if (waitingShown) setWaiting(false);
      waitingShown = false;
      return;
    }
    if (waitingTimer || waitingShown) return;
    waitingTimer = setTimeout(() => {
      waitingTimer = null;
      waitingShown = true;
      setWaiting(true);
    }, WAITING_AFTER_MS);
  };

  /** Store duration: the file's, or up to the exit point with an AutoMix plan. */
  const applyDuration = () => {
    const s = get();
    const full = engine.snapshot().duration || s.currentSong?.duration || 0;
    if (full > 0) {
      const plan = automixFor(s.currentSong?._id)?.plan;
      s.setDuration(plan ? plan.exitAt : full, full);
    }
    refreshNowPlaying();
  };

  /**
   * Forget the AutoMix plan (and an armed blend). `replan`: ask again on the
   * next tick (the next track or a setting changed); otherwise this pair stays
   * on the crossfade path.
   */
  /** The current track took the next one's tempo for a plan that's gone: back to its own. */
  const glideBack = () => {
    if (!glidedFor) return;
    glidedFor = null;
    engine.glideRate(1, 2);
  };

  const dropAutoMix = (reason: string, replan = true) => {
    const had = automix;
    cancelAutomixTimer();
    automix = null;
    if (replan) automixKey = null;
    if (engine.automixArmed) engine.disarmGapless(`automix dropped: ${reason}`);
    glideBack();
    if (had) {
      log(`automix dropped: ${reason}`);
      if (had.songId === get().currentSong?._id) applyDuration();
    }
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
    let transition: Transition = { kind: 'cut' };
    swapDeferred = false;
    if (songChanged) {
      blendSongId = null;
      // Chain break: sticky instrumental ends when the new track has no stem.
      if (s.instrumentalMode && !song?.instrumentalAudioUrl) s.setInstrumentalMode(false);
      endHandled = false;
      lastPos = 0;
      lastProgressAt = Date.now();
      preparedFor = null;
      cancelCrossfadeTimer();
      crossfadeFor = null;
      // The blend (if one runs) is the engine's now; the new song plans its own.
      cancelAutomixTimer();
      automix = null;
      automixKey = null;
      glidedFor = null;
      // The seek bar must not keep the old track's length while this one opens.
      if (song?.duration) s.setDuration(song.duration);
      const pending = pendingTransition;
      pendingTransition = null;
      setBlend((pending?.songId === songId && pending?.blend) || null);
      if (songId && pending?.songId === songId) {
        transition =
          pending.kind === 'automix'
            ? { kind: 'automix' }
            : { kind: 'crossfade', duration: pending.fadeSec };
        outgoingListen = { ...pending.from, tracker: listenTracker };
        listenTracker = createListenTracker();
        // At once: the next tick would move the seek bar there from zero.
        if (pending.inFrom) usePlayerStore.setState({ currentTime: pending.inFrom });
      }
    }
    let url = playbackUrl(get());
    if (songChanged && transition.kind === 'automix') {
      blendSongId = songId;
      // The blend plays the file it was armed with; a mode switched meanwhile
      // follows once it is over (the tick).
      const armed = engine.automixArmed?.source;
      const armedUrl = armed
        ? [song?.audioUrl, song?.instrumentalAudioUrl].find((u) => u && sourceFor(u) === armed)
        : undefined;
      if (armedUrl && url && armedUrl !== url) {
        url = armedUrl;
        swapDeferred = true;
      }
    }
    if (!songId || !url) {
      // No playable source yet (hydrating) or no song: drop the old one now,
      // or Play would resume it under the new title.
      if (loaded.url) {
        loadGen++;
        loadPending = false;
        stopReason = null;
        resetRetry();
        engine.stop();
      }
      loaded = { songId, url: null };
      updateWaiting();
      // The lock screen follows the skip right away too.
      refreshNowPlaying();
      return;
    }
    if (!songChanged && loaded.url === url) return;
    if (!songChanged && loaded.url && swapLocked()) {
      swapDeferred = true;
      log('source swap held back: AutoMix');
      return;
    }
    // The swap takes the standby deck (or drops its preload): preload again.
    if (!songChanged) preparedFor = null;

    const resumeAt = songChanged
      ? (platform.takeResume?.(songId) ?? 0)
      : loaded.url
        ? engine.snapshot().position
        : 0;
    // Instrumental on/off: a short in-sync crossfade of the two files instead
    // of a cut (a click), only while it plays (paused, the cut is silent).
    const follow = !songChanged && Boolean(loaded.url) && engine.snapshot().state === 'playing';
    if (follow) transition = { kind: 'crossfade', duration: STEM_FADE_SEC };
    loaded = { songId, url };
    pendingSeek = null;
    stopReason = null;
    resetRetry();
    const gen = ++loadGen;
    loadPending = true;
    // Let the new title render first.
    setTimeout(() => openSource(url, resumeAt, gen, transition, follow), 0);
  };

  // --- Play / pause reconciler ---
  const reconcilePlaying = () => {
    const s = get();
    if (!s.isPlaying) {
      engine.pause();
      // A crossfade scheduled to start is planned again after resuming; the
      // engine undid an armed AutoMix blend (armed again after resuming).
      if (crossfadeTimer) crossfadeFor = null;
      cancelCrossfadeTimer();
      cancelAutomixTimer();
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
    let target = get().currentTime;
    if (!Number.isFinite(target)) return;
    // The engine ends the blend: straight to the new track.
    setBlend(null);
    // Seeking back out of the tail lets the crossfade be planned again.
    cancelCrossfadeTimer();
    crossfadeFor = null;
    // AutoMix: the track ends at its exit point; leave time to arm the blend.
    const mix = automixFor(get().currentSong?._id);
    cancelAutomixTimer();
    // Back before the tempo glide: the track plays at its own tempo again.
    if (mix && target < mix.plan.exitAt - (AUTOMIX_GLIDE_SEC + AUTOMIX_GLIDE_END_SEC) * 1.1 - 1) glideBack();
    if (mix && target > mix.plan.exitAt - AUTOMIX_SEEK_MARGIN_SEC) {
      target = Math.max(0, mix.plan.exitAt - AUTOMIX_SEEK_MARGIN_SEC);
      usePlayerStore.setState({ currentTime: target });
    }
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

  /** Repeat one, or repeat all with no other track: the current one plays again. */
  const loopsCurrent = (s: PlayerStore) => {
    if (s.repeatMode === 'one') return true;
    if (s.repeatMode !== 'all' || s.userQueue.length > 0) return false;
    // By id, not currentSongFromUserQueue: that flag is lost on a restart.
    const order = s.playbackOrderIds ?? s.queue.map((x) => x._id);
    return order.length === 1 && order[0] === s.currentSong?._id;
  };

  const handleTrackEnd = () => {
    if (endHandled) return;
    endHandled = true;
    const s = get();
    const songIdBefore = s.currentSong?._id;
    log(`track end (repeat=${s.repeatMode})`);
    reportPlay(playTracker.end());
    if (loopsCurrent(s)) {
      endHandled = false;
      // The song stays the same: prepare the next loop's copy again.
      preparedFor = null;
      // Armed: the second copy already started where this one ended (gapless loop).
      const looped = engine.gaplessArmed && loaded.url
        ? engine.load(sourceFor(loaded.url), { autoplay: true })
        : false;
      if (!looped) {
        engine.seek(0);
        engine.play();
      }
      s.setCurrentTime(0, true);
      refreshNowPlaying();
      return;
    }
    if (platform.jam?.holdEnd()) return;
    const seekVersionBefore = s.seekVersion;
    void s.playNext().finally(() => {
      const after = get();
      if (after.currentSong?._id !== songIdBefore) return;
      endHandled = false;
      // playNext picked the same song again. reconcileSeek has rewound it
      // (a second seek here doubled the start), so only play.
      if (after.seekVersion !== seekVersionBefore && after.isPlaying) {
        preparedFor = null;
        engine.play();
        refreshNowPlaying();
      }
    });
  };

  // --- Listen recording (same rules and request as the web) ---
  const recordListen = (
    tracker: ReturnType<typeof createListenTracker>,
    from: ListenFrom,
    position: number,
    isPlaying: boolean,
  ) => {
    const { song, ctx } = from;
    const user = getUser();
    const record = tracker.update({
      songId: song._id,
      position,
      duration: song.duration || 0,
      isPlaying,
      seekVersion: from.seekVersion,
      // Offline the POST fails and would be retried on every tick; the
      // tracker keeps counting and records once back online (as on the web).
      canRecord: Boolean(user && !user.isAnonymous && !isOffline()),
    });
    if (!record) return;
    const valid = ctx?.type === 'album' || ctx?.type === 'playlist' || ctx?.type === 'artist';
    platform
      .postListen(song._id, valid ? { playbackContext: ctx } : {})
      .then(() => log(`listen recorded ${song._id}`))
      .catch((e) => {
        tracker.failed(song._id);
        console.warn('[player] failed to record listen', e);
      });
  };

  const reportPlay = (event: PlayEvent | null) => {
    const user = getUser();
    if (!event || !user || user.isAnonymous || isOffline()) return;
    sendPlayEvent(event);
  };

  const maybeRecordListen = () => {
    const s = get();
    if (!s.currentSong) return;
    reportPlay(
      playTracker.update({
        songId: s.currentSong._id,
        position: s.currentTime,
        isPlaying: s.isPlaying,
        seekVersion: s.seekVersion,
        context: s.currentPlaybackContext,
      }),
    );
    recordListen(
      listenTracker,
      { song: s.currentSong, ctx: s.currentPlaybackContext, seekVersion: s.seekVersion },
      s.currentTime,
      s.isPlaying,
    );
  };

  /** The fading-out song keeps counting until its deck is gone. */
  const feedOutgoingListen = () => {
    if (!outgoingListen) return;
    const out = engine.outgoing();
    if (!out) {
      outgoingListen = null;
      return;
    }
    recordListen(outgoingListen.tracker, outgoingListen, out.position, get().isPlaying);
  };

  // --- Crossfade: plan once the next song is known, start N s before the end ---
  const beginCrossfade = (songId: string, nextId: string, fadeSec: number) => {
    const s = get();
    if (s.currentSong?._id !== songId || !s.isPlaying || engine.snapshot().state !== 'playing') {
      crossfadeFor = null;
      return;
    }
    const next = peekNextSong(s);
    if (next?._id !== nextId || engine.preloadedSource !== nextSource(s)) {
      // The queue changed meanwhile: plan again on the next tick.
      crossfadeFor = null;
      return;
    }
    log(`crossfade ${songId} → ${nextId} over ${fadeSec.toFixed(2)}s`);
    pendingTransition = {
      songId: nextId,
      fadeSec,
      from: { song: s.currentSong, ctx: s.currentPlaybackContext, seekVersion: s.seekVersion },
    };
    playTracker.auto(songId);
    // The reconciler takes the pending transition on the song change; if
    // playNext lands elsewhere (or nowhere), it is dropped.
    void s.playNext().finally(() => {
      if (pendingTransition?.songId === nextId) pendingTransition = null;
    });
  };

  /** Where a crossfade into the next song would start, null when it won't (off, album, too late). */
  const plannedCrossfade = (s: PlayerStore, song: Song, position: number, duration: number) => {
    const seconds = crossfadeSec();
    if (seconds <= 0 || automixFor(song._id)) return null;
    const next = peekNextSong(s);
    const plan = planTrackTransition({
      crossfadeSec: seconds,
      current: { ...song, duration },
      next,
      contextType: s.currentPlaybackContext?.type,
      shuffle: s.shuffleMode !== 'off',
    });
    const start = crossfadeStart(plan, position, rate());
    return start && next ? { ...start, next } : null;
  };

  const maybeCrossfade = (position: number, duration: number) => {
    const s = get();
    const song = s.currentSong;
    if (!song || !s.isPlaying || crossfadeFor === song._id || engine.transitioning) return;
    // Only into a track that is open: on a slow network this one plays on meanwhile.
    if (!engine.preloadedSource || engine.preloadedSource !== nextSource(s)) return;
    const start = plannedCrossfade(s, song, position, duration);
    if (!start || start.inSec > CROSSFADE_SCHEDULE_AHEAD_SEC) return;
    const { next } = start;
    crossfadeFor = song._id;
    cancelCrossfadeTimer();
    crossfadeTimer = setTimeout(() => {
      crossfadeTimer = null;
      beginCrossfade(song._id, next._id, start.fadeSec);
    }, start.inSec * 1000);
  };

  const automixApplies = (s: PlayerStore) =>
    useAudioSettingsStore.getState().automixEnabled &&
    !inJam() &&
    rate() === 1 &&
    s.currentPlaybackContext?.type !== 'album' &&
    s.repeatMode !== 'one';

  /** Song id whose upcoming songs' data was already requested. */
  let upcomingPreparedFor: string | null = null;
  /** Songs whose AutoMix data (song data + mix analysis) was already asked for. */
  const mixWarmed = new Set<string>();

  /**
   * AutoMix: the plan (and the shortened duration) needs the next song's file
   * URL and both mix analyses. Asked for while the previous track still plays,
   * for the songs after the next one too, so at the switch the next pair is
   * planned from memory at once instead of after two requests. Not behind the
   * preload's buffer gate: these are small. The autoplay recommendation (and
   * the one after it) is asked for now too, not ~30 s before the end.
   */
  const warmAutoMix = (s: PlayerStore) => {
    if (!automixApplies(s) || isOffline() || !s.currentSong) return;
    const songs = [s.currentSong, ...peekUpcoming(s, PREPARE_AHEAD)];
    const next = peekNextSong(s);
    if (!next) s.prefetchAutoplay();
    if (next && !songs.some((x) => x._id === next._id)) songs.push(next);
    const following = s.autoplayNext?.forSongId === s.currentSong._id ? s.autoplayNext.following : undefined;
    if (following) songs.push(following);
    for (const song of songs) {
      if (mixWarmed.has(song._id)) continue;
      mixWarmed.add(song._id);
      // Ready: maybePlanAutoMix picks it up at once, not on a later tick.
      const data = song.audioUrl ? Promise.resolve() : get().prepareSong(song._id);
      void Promise.all([data, getSongMix(song._id)]).then(
        () => maybePlanAutoMix(),
        () => mixWarmed.delete(song._id),
      );
    }
  };

  // --- Preload: fetch the next song's data and open it on the standby deck ---
  const maybePreload = (position: number, duration: number) => {
    const s = get();
    const song = s.currentSong;
    if (!song || preparedFor === song._id) return;
    if (position < Math.min(PRELOAD_AFTER_START_SEC, duration / 2)) return;
    // The standby deck is still fading out the previous song.
    if (engine.transitioning) return;
    // A loop: a second copy of the same file, so it is gapless.
    if (loopsCurrent(s)) {
      preparedFor = song._id;
      if (loaded.url && loaded.songId === song._id && !engine.preload(sourceFor(loaded.url))) {
        preparedFor = null;
        return;
      }
      log('preload: loop');
      return;
    }
    // Small requests, so fast skipping finds the file URLs ready.
    if (upcomingPreparedFor !== song._id) {
      upcomingPreparedFor = song._id;
      for (const ahead of peekUpcoming(s, PREPARE_AHEAD)) {
        if (!ahead.audioUrl) void get().prepareSong(ahead._id);
      }
    }
    const left = duration - position;
    if (left > PRELOAD_LATEST_SEC && engine.bufferedAhead < Math.min(PRELOAD_BUFFER_SEC, left)) return;
    // "Previous" needs data only (it opens on the active deck).
    if (previousPreparedFor !== song._id) {
      previousPreparedFor = song._id;
      const previous = peekPreviousSong(s);
      if (previous && !previous.audioUrl) void get().prepareSong(previous._id);
    }
    const next = peekNextSong(s);
    // Not known yet (the autoplay recommendation): try again on the next tick.
    if (!next) return;
    preparedFor = song._id;
    log(`preload: next=${next._id}`);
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
      if (!engine.preload(sourceFor(url))) preparedFor = null;
    })();
  };

  // --- Gapless: the preloaded next track starts on the audio clock at the end ---
  /**
   * The source that plays after this one, if known now (same rule as
   * maybePreload): the next song's, or this song's again when it loops.
   */
  const nextSource = (s: PlayerStore): string | null => {
    if (loopsCurrent(s)) return loaded.url ? sourceFor(loaded.url) : null;
    const next = peekNextSong(s);
    if (!next) return null;
    const stem = s.instrumentalMode ? usableStem(next.instrumentalAudioUrl) : null;
    const url = stem ?? next.audioUrl;
    if (!url || (isOffline() && !localPath(url))) return null;
    return sourceFor(url);
  };

  const maybeArmGapless = (position: number, duration: number) => {
    const s = get();
    const song = s.currentSong;
    if (!song || !s.isPlaying || engine.gaplessArmed || engine.transitioning) return;
    // The host's device says when a guest's goes on.
    if (platform.jam?.store.getState().following) return;
    if (crossfadeFor === song._id || crossfadeTimer || automixFor(song._id)) return;
    if ((duration - position) / rate() > GAPLESS_ARM_SEC) return;
    // A crossfade will take this end.
    if (plannedCrossfade(s, song, position, duration)) return;
    const source = nextSource(s);
    if (!source || engine.preloadedSource !== source) return;
    if (engine.armGapless(source)) log(`gapless armed ${(duration - position).toFixed(2)}s before the end`);
  };

  // --- AutoMix: plan once the next track is preloaded, arm 3 s before the exit ---
  const maybePlanAutoMix = () => {
    const s = get();
    const song = s.currentSong;
    if (!song) return;
    if (!automixApplies(s)) {
      if (automix || automixKey) dropAutoMix('not applicable');
      return;
    }
    // Instrumental switched this close to the blend: it keeps the files it has.
    if (automixFor(song._id) && swapLocked()) return;
    const next = peekNextSong(s);
    const source = nextSource(s);
    // Planned as soon as the next track is known, so the shortened duration is
    // there from the start (not seconds in, when the preload lands); arming
    // waits for the preload of this source.
    if (!next || !source) return;
    const key = `${song._id}>${source}`;
    if (automixKey === key) return;
    if (automix) dropAutoMix('next track changed');
    automixKey = key;
    void Promise.all([getSongMix(song._id), getSongMix(next._id)]).then(([a, b]) => {
      if (automixKey !== key || get().currentSong?._id !== song._id) return;
      const plan = planAutoMix(a, b, pairSeed(song._id, next._id));
      if (plan.kind !== 'automix') {
        log(`automix ${song._id} → ${next._id}: no (${plan.reason})`);
        return;
      }
      if (engine.snapshot().position > plan.exitAt - AUTOMIX_ARM_SEC) {
        log(`automix ${song._id} → ${next._id}: past the exit point`);
        return;
      }
      automix = { songId: song._id, nextId: next._id, source, plan };
      log(
        `automix ${song._id} → ${next._id}: exit ${plan.exitAt.toFixed(2)}s, ${plan.bars} bars ` +
          `(${plan.key}, out ${plan.fadeOut} / in ${plan.fadeIn}, bass ${plan.bassSwap}, ${plan.dropKind}), next from ${plan.inFrom.toFixed(2)}s, drop ${plan.dropAt.toFixed(2)}s, ` +
          `tempo A ×${plan.outRate.toFixed(4)} B ×${plan.rate.toFixed(4)}` +
          (plan.beatmatch ? '' : ` — no beatmatch (${plan.why ?? 'cut'})`),
      );
      applyDuration();
    });
  };

  const beginAutoMix = (mix: NonNullable<typeof automix>) => {
    const s = get();
    if (s.currentSong?._id !== mix.songId || !engine.automixArmed) return;
    if (peekNextSong(s)?._id !== mix.nextId) {
      dropAutoMix('queue changed');
      return;
    }
    log(`automix ${mix.songId} → ${mix.nextId}`);
    const { when } = engine.automixArmed;
    let fromPosition = mix.plan.exitAt;
    pendingTransition = {
      songId: mix.nextId,
      fadeSec: 0,
      kind: 'automix',
      inFrom: mix.plan.inFrom,
      // A cut is a cut on the screen too.
      blend: mix.plan.cut
        ? undefined
        : {
            from: s.currentSong,
            before: s,
            toId: mix.nextId,
            quick: mix.plan.fadeOut === 'quick',
            sameCover: Boolean(coverOf(s.currentSong)) && coverOf(s.currentSong) === coverOf(peekNextSong(s)),
            drop: wallTime(mix.plan, mix.plan.swapAt),
            duration: mix.plan.exitAt,
            elapsed: () => Math.max(0, engine.clock - when),
            fromPosition: () => (fromPosition = engine.outgoing()?.position ?? fromPosition),
          },
      from: { song: s.currentSong, ctx: s.currentPlaybackContext, seekVersion: s.seekVersion },
    };
    playTracker.auto(mix.songId);
    void s.playNext().finally(() => {
      if (pendingTransition?.songId === mix.nextId) pendingTransition = null;
    });
  };

  /**
   * Before the blend the outgoing track glides half way to the next one's
   * tempo (pitch kept, it's still alone); the next one plays the blend at the
   * other half and glides back to its own after it (engine). Done before
   * arming: the blend needs a steady rate.
   */
  const maybeGlide = (position: number) => {
    const mix = automixFor(get().currentSong?._id);
    if (!mix || Math.abs(mix.plan.outRate - 1) < 1e-4 || !get().isPlaying || engine.transitioning) return;
    const key = `${mix.songId}>${mix.source}`;
    if (glidedFor === key) return;
    const r = mix.plan.outRate;
    // Wall seconds left until the glide must be done (at the rate it ends on).
    const left = (mix.plan.exitAt - position) / r - AUTOMIX_GLIDE_END_SEC;
    if (left > AUTOMIX_GLIDE_SEC) return;
    glidedFor = key;
    engine.glideRate(r, Math.max(0.3, left));
    log(`automix glide ×${r.toFixed(4)} over ${Math.max(0.3, left).toFixed(1)}s`);
  };

  const maybeArmAutoMix = (position: number) => {
    const s = get();
    const mix = automixFor(s.currentSong?._id);
    if (!mix || !s.isPlaying || automixTimer || engine.automixArmed || engine.transitioning) return;
    const lead = (mix.plan.exitAt - position) / (mix.plan.outRate || 1);
    if (lead > AUTOMIX_ARM_SEC) return;
    // A seek landed in the tempo glide: finish it now, the blend needs a steady rate.
    if (engine.currentRate.gliding) engine.glideRate(mix.plan.outRate, 0);
    const when =
      engine.preloadedSource === mix.source
        ? engine.armAutoMix(mix.source, {
            exitAt: mix.plan.exitAt,
            inFrom: mix.plan.inFrom,
            inLevel: mix.plan.inLevel,
            rate: mix.plan.rate,
            tailRate: mix.plan.tailRate,
            meetRate: mix.plan.meetRate,
            returnSec: mix.plan.returnSec,
            rampFrom: mix.plan.rampFrom,
            sync: mix.plan.sync,
            length: mix.plan.length,
            swapAt: mix.plan.swapAt,
            bassAt: mix.plan.bassAt,
            outBassAt: mix.plan.outBassAt,
            tailLevel: mix.plan.tailLevel,
            fadeOut: mix.plan.fadeOut,
            fadeIn: mix.plan.fadeIn,
            beatmatch: mix.plan.beatmatch,
            clash: mix.plan.key === 'clash',
            reverbFrom: mix.plan.reverbFrom,
            reverbLevel: mix.plan.reverbLevel,
          })
        : null;
    if (when === null) {
      // Not now (the preload is being reopened after a pause): next tick, unless too late.
      if (lead < AUTOMIX_LATE_SEC) dropAutoMix('too late to arm', false);
      return;
    }
    automixTimer = setTimeout(() => {
      automixTimer = null;
      beginAutoMix(mix);
    }, Math.max(0, (when - engine.clock) * 1000));
  };

  // --- Engine → store: position every 500 ms, end of track, errors ---
  const tick = setInterval(() => {
    const s = get();
    const song = s.currentSong;
    if (!song || loadPending) return;
    const snap = engine.snapshot();
    if (snap.state !== 'playing') return;
    feedOutgoingListen();
    const blend = getBlend();
    if (blend && blend.elapsed() > blendEnd(blend.quick, blend.drop) + 0.2) setBlend(null);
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
    // Not on rapid skipping (as the preload); a track that came in through a blend at once.
    if (pos >= PRELOAD_AFTER_START_SEC || blendSongId === song._id) warmAutoMix(s);
    maybePreload(pos, duration);
    maybePlanAutoMix();
    maybeGlide(pos);
    maybeArmAutoMix(pos);
    maybeCrossfade(pos, duration);
    maybeArmGapless(pos, duration);
    if (swapDeferred && !swapLocked()) reconcileSource();
  }, POSITION_SYNC_MS);

  const offEnded = engine.on('ended', handleTrackEnd);
  const offChange = engine.on('change', onEngineChange);
  let preloadRetryTimer: ReturnType<typeof setTimeout> | null = null;
  const offPreloadFailed = engine.on('preloadFailed', () => {
    if (preloadRetryTimer) clearTimeout(preloadRetryTimer);
    preloadRetryTimer = setTimeout(() => {
      preparedFor = null;
    }, PRELOAD_RETRY_MS);
  });
  // The old file plays on; the probe decides whether to retry the new one.
  const offFollowFailed = engine.on('followFailed', () => {
    if (loaded.url) handleOpenFailure(loaded.url, loadGen);
  });

  // Playback moved to another device (silence here) or came back.
  const unsubConnect = useConnectStore.subscribe((s, prev) => {
    if (s.remote === prev.remote) return;
    if (!s.remote && get().isPlaying) platform.onPlay?.();
    reconcileSource();
    // Goes on from the other device's position.
    if (!s.remote) reconcileSeek();
    updateWaiting();
    // After the local track, if any, has started: no gap in the background.
    syncKeepAlive();
    // The stop above leaves the audio output open: close it, unless kept on.
    if (s.remote && !keepAlive) engine.setKeepAlive(false);
    refreshNowPlaying();
  });

  const onRemotePlayerChange = (s: PlayerStore, prev: PlayerStore) => {
    if (s.isPlaying !== prev.isPlaying) syncKeepAlive();
    const { position, at, speed } = remoteShown;
    const expected = position + ((Date.now() - at) / 1000) * speed;
    if (
      s.currentSong !== prev.currentSong ||
      s.isPlaying !== prev.isPlaying ||
      s.instrumentalMode !== prev.instrumentalMode ||
      s.duration !== prev.duration ||
      Math.abs(s.currentTime - expected) > 1.5
    ) {
      showRemoteNowPlaying();
    }
  };

  const unsubPlayer = usePlayerStore.subscribe((s, prev) => {
    // Any change but the position, which only moves while timers run.
    if (s.currentTime === prev.currentTime || s.isPlaying !== prev.isPlaying) {
      platform.onActivity?.(s.isPlaying);
    }
    if (useConnectStore.getState().remote) {
      onRemotePlayerChange(s, prev);
      return;
    }
    const songChanged = s.currentSong?._id !== prev.currentSong?._id;
    if (
      songChanged ||
      s.currentSong?.audioUrl !== prev.currentSong?.audioUrl ||
      s.currentSong?.instrumentalAudioUrl !== prev.currentSong?.instrumentalAudioUrl ||
      s.instrumentalMode !== prev.instrumentalMode
    ) {
      reconcileSource();
    }
    if (s.isPlaying !== prev.isPlaying) {
      if (s.isPlaying) platform.onPlay?.();
      reconcilePlaying();
      updateWaiting();
    }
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
      s.repeatMode !== prev.repeatMode ||
      s.shuffleMode !== prev.shuffleMode ||
      // Held back near a blend: the planned next file stays (swapLocked).
      (s.instrumentalMode !== prev.instrumentalMode && (songChanged || !swapLocked()))
    ) {
      preparedFor = null;
      // The planned next song may no longer be next: plan again (the preload
      // of another song also undoes an armed blend).
      const nextSrc = nextSource(s);
      const queueSame =
        s.userQueue === prev.userQueue &&
        s.queue === prev.queue &&
        s.shuffleHistory === prev.shuffleHistory &&
        s.repeatMode === prev.repeatMode &&
        s.shuffleMode === prev.shuffleMode;
      if (!songChanged && automixKey && automix?.source !== nextSrc) {
        if (queueSame && automix && nextSrc && peekNextSong(s)?._id === automix.nextId) {
          // Instrumental on/off: same pair, same beat grid. Keep the plan (and
          // the shortened duration), only the next file changes; the blend
          // arms once that file is preloaded.
          automix = { ...automix, source: nextSrc };
          automixKey = `${automix.songId}>${nextSrc}`;
          log(`automix keeps its plan, next file ${nextSrc}`);
        } else {
          dropAutoMix('queue changed');
        }
      }
      // The armed next song may no longer be next. playNext() itself changes
      // the queue in the same update as the song: that is the armed switch.
      if (!songChanged && engine.gaplessArmed && nextSource(s) !== engine.preloadedSource) {
        engine.disarmGapless('queue changed');
      }
      // A crossfade about to start toward the old next song is planned again.
      if (crossfadeTimer) {
        cancelCrossfadeTimer();
        crossfadeFor = null;
      }
    }
  });

  let appliedRate = rate();
  const syncRate = () => {
    const next = rate();
    if (next === appliedRate) return;
    appliedRate = next;
    engine.setRate(next);
    if (next !== 1) dropAutoMix('speed setting');
    refreshNowPlaying();
  };

  const unsubJam = platform.jam?.store.subscribe((s, prev) => {
    if (isInJam(s) === isInJam(prev)) return;
    syncRate();
    cancelCrossfadeTimer();
    crossfadeFor = null;
    if (inJam()) dropAutoMix('jam');
  });
  platform.jam?.setProbe({
    position: () => {
      const snap = engine.snapshot();
      const song = get().currentSong;
      return song && loaded.songId === song._id && !loadPending && snap.state === 'playing' && !snap.buffering
        ? snap.position
        : null;
    },
    seek: (position) => {
      engine.seek(position);
      lastPos = position;
      lastProgressAt = Date.now();
    },
    restart: (position) => {
      endHandled = false;
      engine.seek(position);
      engine.play();
    },
  });

  const unsubSettings = useAudioSettingsStore.subscribe((s, prev) => {
    syncRate();
    if (s.automixEnabled !== prev.automixEnabled && !s.automixEnabled) dropAutoMix('turned off');
    platform.applyEffects?.(s, prev);
  });

  const detachSystem = platform.attachSystem?.({
    get,
    get keepAlive() {
      return keepAlive;
    },
    log,
  });

  engine.setRate(appliedRate);
  engine.setVolume(get().masterVolume / 100);
  platform.applyEffects?.(useAudioSettingsStore.getState(), null);
  reconcileSource();

  return () => {
    started = false;
    clearInterval(tick);
    cancelRetry();
    cancelCrossfadeTimer();
    cancelAutomixTimer();
    if (waitingTimer) clearTimeout(waitingTimer);
    if (preloadRetryTimer) clearTimeout(preloadRetryTimer);
    offEnded();
    offChange();
    offPreloadFailed();
    offFollowFailed();
    unsubPlayer();
    unsubConnect();
    unsubSettings();
    unsubJam?.();
    platform.jam?.setProbe(null);
    detachSystem?.();
    engine.stop();
    setBlend(null);
    hideNowPlaying();
  };
}
