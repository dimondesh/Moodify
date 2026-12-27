import { useEffect, useRef, useCallback } from "react";
import { usePlayerStore } from "../stores/usePlayerStore";
import {
  allowRemotePlayback,
  jam,
  stopBlockedPlayback,
  takeResumePosition,
  useConnectStore,
} from "../stores/useConnectStore";
import { isInJam } from "@moodify/shared/player/jam";
import { useJamStore } from "../stores/useJamStore";
import {
  webAudioService,
  useAudioSettingsStore,
  resolvePlaybackRate,
} from "../lib/webAudio";
import { isIosDevice, webAudioFxSupported } from "@/lib/platform";
import { registerAudioBridge } from "@/lib/audioBridge";
import { useAuthStore } from "@/stores/useAuthStore";
import { axiosInstance } from "@/lib/axios";
import { invalidateListenHistory } from "@/lib/invalidateQueries";
import {
  createListenTracker,
  createPlayTracker,
  type PlayEvent,
} from "@moodify/shared/lib/listenTracker";
import { sendPlayEvent } from "@moodify/shared/api/music";
import { useOfflineStore } from "@/stores/useOfflineStore";
import { notifyNetworkFailure } from "@/lib/connectivity";
import { OFFLINE_MEDIA_CACHE } from "@/lib/offlineCacheNames";
import toast from "react-hot-toast";
import i18n from "@/lib/i18n";

interface CustomWindow extends Window {
  webkitAudioContext?: typeof AudioContext;
}

const iosNativePlayback = isIosDevice();

const END_TOLERANCE_SEC = 0.25;
const STALL_NEAR_END_SEC = 2;
const STALL_TIMEOUT_MS = 1500;

function getEffectiveDuration(
  audio: HTMLAudioElement,
  songDuration?: number,
): number | null {
  const mediaDuration = Number.isFinite(audio.duration) ? audio.duration : 0;
  const metadataDuration = songDuration && songDuration > 0 ? songDuration : 0;

  if (mediaDuration > 0 && metadataDuration > 0) {
    return Math.min(mediaDuration, metadataDuration + 1);
  }
  if (mediaDuration > 0) return mediaDuration;
  if (metadataDuration > 0) return metadataDuration;
  return null;
}

function isAtEndOfTrack(
  audio: HTMLAudioElement,
  songDuration?: number,
): boolean {
  if (audio.ended) return true;

  // Only media/metadata duration — never bufferedEnd: after seek, currentTime
  // often sits at the edge of the downloaded range and is not the track end.
  const effectiveDuration = getEffectiveDuration(audio, songDuration);
  if (
    effectiveDuration &&
    audio.currentTime >= effectiveDuration - END_TOLERANCE_SEC
  ) {
    return true;
  }

  return false;
}

type BlobSource = { url: string; src: string };

function revokeBlobSource(ref: { current: BlobSource | null }) {
  if (!ref.current) return;
  URL.revokeObjectURL(ref.current.src);
  ref.current = null;
}

/** Downloaded .m4a from the offline cache, typed so Safari accepts the blob. */
async function readOfflineAudioBlob(url: string): Promise<Blob | null> {
  try {
    if (!("caches" in window) || !(await caches.has(OFFLINE_MEDIA_CACHE))) {
      return null;
    }
    const cache = await caches.open(OFFLINE_MEDIA_CACHE);
    const hit = await cache.match(url, { ignoreVary: true });
    if (!hit || !hit.ok) return null;
    const blob = await hit.blob();
    return blob.slice(0, blob.size, "audio/mp4");
  } catch (error) {
    console.warn("[m4a] offline blob read failed", error);
    return null;
  }
}

/** Source reload (src swap) resets HTMLMediaElement.playbackRate to 1. */
function applyPlaybackRate(audio: HTMLAudioElement) {
  const { playbackRateEnabled, playbackRatePreset, playbackRate } =
    useAudioSettingsStore.getState();
  // Together everybody plays at normal speed.
  const rate = isInJam(useJamStore.getState())
    ? 1
    : resolvePlaybackRate(playbackRateEnabled, playbackRatePreset, playbackRate);
  audio.preservesPitch = false;
  audio.defaultPlaybackRate = rate;
  audio.playbackRate = rate;
}

const AudioPlayer = () => {
  const audioRef = useRef<HTMLAudioElement>(null);
  /** Object URL of a downloaded .m4a currently on the element (offline). */
  const blobSourceRef = useRef<BlobSource | null>(null);
  /**
   * i18n key of why the current m4a can't play (missing file, outdated
   * download). Play then re-shows it instead of "playing" in silence.
   * Cleared when a new source is loaded.
   */
  const m4aStopReasonRef = useRef<string | null>(null);
  /**
   * Set by the m4a retry effect: a fresh load attempt of the failed network
   * m4a (counters reset). Returns false when there is nothing to retry.
   */
  const m4aRetryNowRef = useRef<(() => boolean) | null>(null);
  /** loadedmetadata handler of the current plain-src load, until it fires. */
  const pendingReadyRef = useRef<(() => void) | null>(null);
  const audioContextRef = useRef<AudioContext | null>(null);
  const mediaElementSourceRef = useRef<MediaElementAudioSourceNode | null>(
    null,
  );
  const masterGainNodeRef = useRef<GainNode | null>(null);
  const graphInputRef = useRef<GainNode | null>(null);

  const loadGenRef = useRef(0);
  const listenTrackerRef = useRef(createListenTracker());
  const playTrackerRef = useRef(createPlayTracker());
  const fallbackTriggeredRef = useRef(false);
  const lastPlaybackTimeRef = useRef(0);
  const lastPlaybackProgressAtRef = useRef(Date.now());
  /** Suppress element→store sync while we drive play/pause from the store. */
  const appDrivenRef = useRef(false);
  /** True while a new src load is in flight — ignore spurious pause events. */
  const sourceLoadingRef = useRef(false);
  /** A load that starts mid-track: until then the element's 0:00 is not news. */
  const resumingRef = useRef(false);

  /** Another device plays: the store shows its song, no sound from here. */
  const remote = useConnectStore((s) => s.remote);
  const storeSongId = usePlayerStore((s) => s.currentSong?._id ?? null);
  const songId = remote ? null : storeSongId;
  const audioUrl = usePlayerStore((s) => s.currentSong?.audioUrl ?? null);
  const instrumentalAudioUrl = usePlayerStore(
    (s) => s.currentSong?.instrumentalAudioUrl ?? null,
  );
  const songDuration = usePlayerStore((s) => s.currentSong?.duration);
  const storeIsPlaying = usePlayerStore((s) => s.isPlaying);
  const isPlaying = storeIsPlaying && !remote;
  const instrumentalMode = usePlayerStore((s) => s.instrumentalMode);
  const masterVolume = usePlayerStore((s) => s.masterVolume);
  const seekVersion = usePlayerStore((s) => s.seekVersion);
  const currentTime = usePlayerStore((s) => s.currentTime);
  const setCurrentTime = usePlayerStore((s) => s.setCurrentTime);
  const setDuration = usePlayerStore((s) => s.setDuration);
  const setInstrumentalMode = usePlayerStore((s) => s.setInstrumentalMode);
  const currentPlaybackContext = usePlayerStore((s) => s.currentPlaybackContext);

  const { playbackRateEnabled, playbackRatePreset, playbackRate } =
    useAudioSettingsStore();
  const inJam = useJamStore(isInJam);
  const { isOffline } = useOfflineStore();
  const { user } = useAuthStore();

  const reportPlay = useCallback((event: PlayEvent | null) => {
    const user = useAuthStore.getState().user;
    if (!event || !user || user.isAnonymous) return;
    if (useOfflineStore.getState().isOffline) return;
    sendPlayEvent(event);
  }, []);

  const handleTrackEnd = useCallback((audio: HTMLAudioElement) => {
    if (fallbackTriggeredRef.current) return;
    fallbackTriggeredRef.current = true;

    const state = usePlayerStore.getState();
    const songIdBefore = state.currentSong?._id;
    reportPlay(playTrackerRef.current.end());

    const play = () => {
      appDrivenRef.current = true;
      void audio.play().finally(() => {
        appDrivenRef.current = false;
      });
    };

    // Repeat all on a queue of one restarts right here too, like repeat one.
    // By id, not currentSongFromUserQueue: that flag is lost on a reload.
    const order = state.playbackOrderIds ?? state.queue.map((s) => s._id);
    const onlyTrack =
      state.repeatMode === "all" &&
      state.userQueue.length === 0 &&
      order.length === 1 &&
      order[0] === songIdBefore;

    if (state.repeatMode === "one" || onlyTrack) {
      fallbackTriggeredRef.current = false;
      audio.currentTime = 0;
      play();
      return;
    }

    // A guest of a Jam: the host's device goes on to the next one.
    if (jam.holdEnd()) return;

    const seekVersionBefore = state.seekVersion;
    void state.playNext().finally(() => {
      const after = usePlayerStore.getState();
      if (after.currentSong?._id !== songIdBefore) return;
      fallbackTriggeredRef.current = false;
      // playNext picked the same song again. The seek reconciler rewinds it
      // (a second rewind here doubled the start), so only play.
      if (after.seekVersion !== seekVersionBefore && after.isPlaying) play();
    });
  }, [reportPlay]);

  // Gesture unlock bridge — call unlockAudioElement() sync in store before awaits
  useEffect(() => {
    registerAudioBridge({
      unlock: () => {
        // A suspended graph plays silence while <audio> "plays". Only a click
        // used to resume it, so Space after a reload toggled state but stayed
        // silent. Resume here: every play path calls this inside the gesture.
        const context = audioContextRef.current;
        if (context?.state === "suspended") void context.resume();
        const audio = audioRef.current;
        if (!audio) return;
        appDrivenRef.current = true;
        void audio.play().finally(() => {
          // If store says paused, re-pause after unlock attempt
          if (!usePlayerStore.getState().isPlaying) {
            audio.pause();
          }
          appDrivenRef.current = false;
        });
      },
    });
    return () => registerAudioBridge(null);
  }, []);

  // Safari starts sound only on an element that was played from a click. Any
  // click on the page does it, so Play from another device works afterwards.
  useEffect(() => {
    const events = ["click", "keydown"] as const;
    const stop = () =>
      events.forEach((type) => document.removeEventListener(type, unlock, true));
    const done = () => {
      stop();
      allowRemotePlayback();
    };
    function unlock() {
      const audio = audioRef.current;
      if (!audio) return;
      if (!audio.paused) return done();
      audio.play().then(done, (e: unknown) => {
        // Not a real gesture (a modifier key): wait for the next one.
        if (!(e instanceof DOMException && e.name === "NotAllowedError")) done();
      });
      // At once: nothing is heard, the permission stays.
      audio.pause();
    }
    events.forEach((type) => document.addEventListener(type, unlock, true));
    return stop;
  }, []);

  // Web Audio graph (not on iOS/iPadOS or Safari — they stay on the plain <audio>)
  useEffect(() => {
    if (!webAudioFxSupported) return;

    const AudioContextClass =
      window.AudioContext || (window as CustomWindow).webkitAudioContext;
    if (!AudioContextClass) return;

    if (!audioContextRef.current) {
      const context = new AudioContextClass();
      audioContextRef.current = context;
      // The volume comes after the effects, as in the desktop app: the wave
      // analyzer and normalization get the track at full level.
      graphInputRef.current = context.createGain();
      masterGainNodeRef.current = context.createGain();
      masterGainNodeRef.current.connect(context.destination);
      webAudioService.init(
        context,
        graphInputRef.current,
        masterGainNodeRef.current,
      );
      webAudioService.applySettingsToGraph();
    }

    const audioEl = audioRef.current;
    if (audioEl && audioContextRef.current && !mediaElementSourceRef.current) {
      mediaElementSourceRef.current =
        audioContextRef.current.createMediaElementSource(audioEl);
      if (graphInputRef.current) {
        mediaElementSourceRef.current.connect(graphInputRef.current);
      }
    }

    // Any first gesture (not only clicks: keyboard shortcuts too).
    const gestureEvents = ["pointerdown", "keydown", "click"] as const;
    const removeListeners = () =>
      gestureEvents.forEach((type) =>
        document.removeEventListener(type, resumeContext, true),
      );
    function resumeContext() {
      const context = audioContextRef.current;
      if (!context) return;
      if (context.state === "suspended") {
        void context.resume().then(() => {
          if (context.state === "running") removeListeners();
        });
      } else {
        removeListeners();
      }
    }
    gestureEvents.forEach((type) =>
      document.addEventListener(type, resumeContext, true),
    );
    return removeListeners;
  }, []);

  // --- Source reconciler: only song id / playback URL ---
  useEffect(() => {
    const audioEl = audioRef.current;
    if (!audioEl) return;

    const songChanged = audioEl.dataset.moodifySongId !== (songId ?? "");
    if (songChanged) {
      // Chain break: sticky instrumental ends when the new track has no stem.
      if (instrumentalMode && !instrumentalAudioUrl) {
        setInstrumentalMode(false);
      }
      fallbackTriggeredRef.current = false;
      lastPlaybackTimeRef.current = 0;
      lastPlaybackProgressAtRef.current = Date.now();
    }

    // Prefer instrumental whenever mode is on and URL exists (including track skips).
    // Offline only a downloaded instrumental can play, else the original.
    const stemDownloaded = Boolean(
      instrumentalAudioUrl &&
        useOfflineStore.getState().downloadedStemUrls.has(instrumentalAudioUrl),
    );
    const useInstrumental =
      instrumentalMode &&
      Boolean(instrumentalAudioUrl) &&
      (!isOffline || stemDownloaded);
    const m4aUrl = useInstrumental ? instrumentalAudioUrl : audioUrl;

    if (!songId || !m4aUrl) {
      loadGenRef.current += 1;
      sourceLoadingRef.current = false;
      resumingRef.current = false;
      m4aStopReasonRef.current = null;
      revokeBlobSource(blobSourceRef);
      audioEl.removeAttribute("src");
      audioEl.removeAttribute("data-moodify-url");
      audioEl.removeAttribute("data-moodify-song-id");
      audioEl.removeAttribute("data-moodify-kind");
      audioEl.load();
      return;
    }

    // Same track, same URL: keep whatever is playing (a downloaded blob or the
    // network stream). Cache vs network is decided once, when a source starts;
    // never switched mid-track (e.g. when isOffline flips).
    const prevUrl = audioEl.dataset.moodifyUrl ?? "";
    if (!songChanged && prevUrl === m4aUrl) {
      return;
    }

    const loadGen = ++loadGenRef.current;
    // A track taken over from another device goes on from its position.
    const resumeAt = songChanged
      ? takeResumePosition(songId)
      : prevUrl
        ? audioEl.currentTime || 0
        : 0;
    resumingRef.current = songChanged && resumeAt > 0;
    m4aStopReasonRef.current = null;

    audioEl.dataset.moodifySongId = songId;
    audioEl.dataset.moodifyUrl = m4aUrl;
    sourceLoadingRef.current = true;

    const afterReady = () => {
      if (pendingReadyRef.current === afterReady) pendingReadyRef.current = null;
      if (loadGen !== loadGenRef.current) return;
      sourceLoadingRef.current = false;
      resumingRef.current = false;
      // Re-apply after load: instrumental toggle swaps URL without songId change,
      // so the rate effect would not re-run and slowed/reverb feel "reset".
      applyPlaybackRate(audioEl);
      if (resumeAt > 0 && Number.isFinite(resumeAt)) {
        try {
          audioEl.currentTime = resumeAt;
        } catch {
          /* ignore seek-before-ready races */
        }
      }
      if (usePlayerStore.getState().isPlaying) {
        appDrivenRef.current = true;
        void audioEl
          .play()
          .catch((e: unknown) => {
            // Moved here from another device to a page nobody clicked yet:
            // paused, or every device would show it playing in silence.
            if (e instanceof DOMException && e.name === "NotAllowedError") {
              stopBlockedPlayback();
            }
          })
          .finally(() => {
            appDrivenRef.current = false;
          });
      }
    };

    const loadPlainSrc = (src: string) => {
      if ("disableRemotePlayback" in audioEl) {
        (audioEl as HTMLAudioElement & { disableRemotePlayback: boolean })
          .disableRemotePlayback = false;
      }
      audioEl.src = src;
      audioEl.load();
      if (pendingReadyRef.current) {
        audioEl.removeEventListener("loadedmetadata", pendingReadyRef.current);
      }
      pendingReadyRef.current = afterReady;
      audioEl.addEventListener("loadedmetadata", afterReady, { once: true });
    };

    const loadNetworkM4a = () => {
      revokeBlobSource(blobSourceRef);
      audioEl.dataset.moodifyKind = "m4a";
      loadPlainSrc(m4aUrl);
    };

    // An instrumental that was not downloaded: straight to the network.
    if (useInstrumental && !stemDownloaded) {
      loadNetworkM4a();
      return;
    }

    // Downloaded = the .m4a is in the downloads cache. Then the track starts
    // from a blob of that file, online too: no traffic, and no dependency on the downloads
    // list being loaded yet. Works without the SW (Chrome, Firefox, Safari/iOS).
    //
    // New track: drop the previous source now, before the async cache read,
    // like every other branch replaces it synchronously. Otherwise the old
    // file stays on the element (and plays on Play) until a new src is set.
    if (songChanged) {
      revokeBlobSource(blobSourceRef);
      audioEl.removeAttribute("src");
      delete audioEl.dataset.moodifyKind;
      audioEl.load();
    }

    void readOfflineAudioBlob(m4aUrl).then((blob) => {
      if (loadGen !== loadGenRef.current) return;
      if (blob) {
        revokeBlobSource(blobSourceRef);
        blobSourceRef.current = { url: m4aUrl, src: URL.createObjectURL(blob) };
        audioEl.dataset.moodifyKind = "m4a";
        loadPlainSrc(blobSourceRef.current.src);
        return;
      }
      // No m4a in the cache (not downloaded, or a pre-m4a HLS download).
      // Online: stream it. Old HLS downloads are not played: they need a
      // re-download (Settings → Clear All Downloads, then download again).
      if (!isOffline) {
        loadNetworkM4a();
        return;
      }
      // Offline and nothing to play: drop the previous source, or Play would
      // resume it under this track's title.
      sourceLoadingRef.current = false;
      revokeBlobSource(blobSourceRef);
      audioEl.removeAttribute("src");
      delete audioEl.dataset.moodifyKind;
      audioEl.load();
      // Listed as downloaded but no m4a: a pre-m4a HLS download.
      m4aStopReasonRef.current = useOfflineStore
        .getState()
        .actions.isSongDownloaded(songId)
        ? "player.offlineDownloadOutdated"
        : "player.trackUnavailable";
      usePlayerStore.setState({ isPlaying: false });
      toast.error(i18n.t(m4aStopReasonRef.current), {
        id: m4aStopReasonRef.current,
      });
    });
  }, [
    songId,
    audioUrl,
    instrumentalAudioUrl,
    instrumentalMode,
    isOffline,
    handleTrackEnd,
    setInstrumentalMode,
  ]);

  // m4a over the network: Chrome rides out short drops by itself, but a long
  // one ends in an error. Reload the same URL and
  // seek back. A drop before metadata is reported as MEDIA_ERR_SRC_NOT_SUPPORTED,
  // so for that code probe the URL first to tell "offline" from a bad file.
  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;
    let attempts = 0;
    /** Source that already got its one reload after a 2xx probe; reset on playing. */
    let reachableRetrySrc: string | null = null;
    /** Source the counters above belong to: another track starts from zero. */
    let countedSrc: string | null = null;
    let timer: ReturnType<typeof setTimeout> | null = null;
    /** 5xx/429 retries before giving up (~1+2+4+8+10 s). */
    const MAX_SERVER_RETRIES = 5;

    const isNetworkM4a = () =>
      audio.dataset.moodifyKind === "m4a" &&
      Boolean(audio.currentSrc) &&
      !audio.currentSrc.startsWith("blob:");

    // At most one pending "resume after reload" handler: a failed attempt's
    // handler never fires, so it is replaced by the next one instead of piling
    // up (they would all run on success: several seeks + play()).
    let pendingResume: (() => void) | null = null;
    const clearPendingResume = () => {
      if (pendingResume) audio.removeEventListener("loadedmetadata", pendingResume);
      pendingResume = null;
    };

    const reload = () => {
      timer = null;
      if (!isNetworkM4a() || !audio.error) return;
      const loadGen = loadGenRef.current;
      clearPendingResume();
      // The original load's handler never fired (that load failed): this
      // reload's handler replaces it, only the latest one runs.
      if (pendingReadyRef.current) {
        audio.removeEventListener("loadedmetadata", pendingReadyRef.current);
        pendingReadyRef.current = null;
      }
      const resume = () => {
        pendingResume = null;
        if (loadGen !== loadGenRef.current) return;
        sourceLoadingRef.current = false;
        // Loaded after all (e.g. recovered on "online"): playable again.
        m4aStopReasonRef.current = null;
        applyPlaybackRate(audio);
        // Store position = the user's last seek (any made during the failed
        // loads wins) or the last played second (synced every ~0.5 s).
        const state = usePlayerStore.getState();
        const at = Number.isFinite(state.currentTime)
          ? state.currentTime
          : lastPlaybackTimeRef.current;
        try {
          audio.currentTime = at;
        } catch {
          /* ignore */
        }
        if (state.isPlaying) {
          appDrivenRef.current = true;
          void audio.play().finally(() => {
            appDrivenRef.current = false;
          });
        }
      };
      pendingResume = resume;
      sourceLoadingRef.current = true;
      audio.load();
      audio.addEventListener("loadedmetadata", resume, { once: true });
    };

    const schedule = () => {
      if (timer) return;
      // Offline: wait for the "online" event instead of polling.
      if (!navigator.onLine) return;
      const delay = Math.min(1000 * 2 ** attempts, 10000);
      attempts += 1;
      timer = setTimeout(reload, delay);
    };

    const resetCounters = () => {
      attempts = 0;
      reachableRetrySrc = null;
      if (timer) clearTimeout(timer);
      timer = null;
    };

    const onError = () => {
      if (!isNetworkM4a()) return;
      // First error of another source (track changed): its own budget.
      if (audio.currentSrc !== countedSrc) {
        countedSrc = audio.currentSrc;
        resetCounters();
      }
      const code = audio.error?.code;
      if (code === MediaError.MEDIA_ERR_NETWORK) {
        console.warn("[m4a] network error, retrying", audio.error?.message);
        notifyNetworkFailure();
        schedule();
        return;
      }
      if (code !== MediaError.MEDIA_ERR_SRC_NOT_SUPPORTED) return;
      const src = audio.currentSrc;
      void fetch(src, {
        headers: { Range: "bytes=0-1" },
        cache: "no-store",
        credentials: "omit",
      }).then(
        (resp) => {
          if (audio.currentSrc !== src) return;
          // A temporary CDN/server failure: retry with backoff, a few times.
          const transient = resp.status >= 500 || resp.status === 429;
          if (transient && attempts < MAX_SERVER_RETRIES) {
            console.warn(`[m4a] HTTP ${resp.status}, retrying`);
            schedule();
            return;
          }
          // The file is reachable now. The failure may have been a network
          // drop that already recovered: reload once. Reachable again after
          // that reload failed too → a real format problem.
          if (resp.ok && reachableRetrySrc !== src) {
            reachableRetrySrc = src;
            console.warn("[m4a] reachable again, reloading once");
            schedule();
            return;
          }
          // Missing file (404/403), a real format problem, or the server
          // keeps failing: retrying won't help, stop.
          console.error(
            `[m4a] source unavailable (HTTP ${resp.status})`,
            audio.error?.message,
          );
          if (timer) clearTimeout(timer);
          timer = null;
          m4aStopReasonRef.current = "player.trackUnavailable";
          usePlayerStore.setState({ isPlaying: false });
          toast.error(i18n.t(m4aStopReasonRef.current), {
            id: m4aStopReasonRef.current,
          });
        },
        () => {
          if (audio.currentSrc !== src) return;
          console.warn("[m4a] unreachable before metadata, retrying");
          notifyNetworkFailure();
          schedule();
        },
      );
    };
    const onPlaying = () => {
      attempts = 0;
      reachableRetrySrc = null;
    };
    const onOnline = () => {
      if (audio.error && isNetworkM4a()) {
        if (timer) clearTimeout(timer);
        timer = null;
        reload();
      }
    };

    // Play after "track unavailable": try loading again from scratch (the CDN
    // may be back), instead of only repeating the error.
    m4aRetryNowRef.current = () => {
      if (!isNetworkM4a() || !audio.error) return false;
      resetCounters();
      reload();
      return true;
    };

    audio.addEventListener("error", onError);
    audio.addEventListener("playing", onPlaying);
    window.addEventListener("online", onOnline);
    return () => {
      if (timer) clearTimeout(timer);
      m4aRetryNowRef.current = null;
      clearPendingResume();
      audio.removeEventListener("error", onError);
      audio.removeEventListener("playing", onPlaying);
      window.removeEventListener("online", onOnline);
    };
  }, []);

  // Playback waiting for data (buffer ran out): maybe the network is gone.
  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;
    const onStall = () => {
      if (!audio.paused && !audio.seeking) notifyNetworkFailure();
    };
    audio.addEventListener("waiting", onStall);
    audio.addEventListener("stalled", onStall);
    return () => {
      audio.removeEventListener("waiting", onStall);
      audio.removeEventListener("stalled", onStall);
    };
  }, []);

  useEffect(() => {
    return () => {
      loadGenRef.current += 1;
      revokeBlobSource(blobSourceRef);
    };
  }, []);

  // --- Play / pause reconciler ---
  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;

    if (isPlaying) {
      // This m4a can't play (missing file / outdated download): say so again
      // instead of "playing" in silence. play() on an empty or failed element
      // hangs or is swallowed above, so the state would stay "playing".
      const stopReason = m4aStopReasonRef.current;
      if (
        stopReason === "player.trackUnavailable" &&
        m4aRetryNowRef.current?.()
      ) {
        // Reloading; it plays once loaded (isPlaying stays true), or stops
        // again with the error if the file is still unavailable.
        m4aStopReasonRef.current = null;
        return;
      }
      if (stopReason) {
        audio.pause();
        usePlayerStore.setState({ isPlaying: false });
        toast.error(i18n.t(stopReason), { id: stopReason });
        return;
      }
      appDrivenRef.current = true;
      void audio
        .play()
        .catch((e: unknown) => {
          const name =
            e && typeof e === "object" && "name" in e
              ? String((e as { name: string }).name)
              : "";
          console.error("Play command failed", e);
          // Network m4a that failed to load: the retry effect decides
          // (reload when reachable again, or stop on a real format error).
          const m4aRetrying =
            name === "NotSupportedError" &&
            audio.dataset.moodifyKind === "m4a" &&
            Boolean(audio.currentSrc) &&
            !audio.currentSrc.startsWith("blob:");
          if (m4aRetrying) return;
          if (name === "NotAllowedError") stopBlockedPlayback();
          else if (name === "NotSupportedError") {
            usePlayerStore.setState({ isPlaying: false });
          }
        })
        .finally(() => {
          appDrivenRef.current = false;
        });
    } else {
      appDrivenRef.current = true;
      audio.pause();
      appDrivenRef.current = false;
    }
  }, [isPlaying]);

  // --- Seek reconciler: only seekVersion (ignore timeupdate echoes) ---
  useEffect(() => {
    const audio = audioRef.current;
    if (!audio || useConnectStore.getState().remote) return;
    const target = usePlayerStore.getState().currentTime;
    if (!Number.isFinite(target)) return;
    if (Math.abs(audio.currentTime - target) < 0.25) return;
    try {
      audio.currentTime = target;
    } catch {
      /* not ready */
    }
  }, [seekVersion]);

  // Volume / rate
  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;

    applyPlaybackRate(audio);

    if (iosNativePlayback) {
      audio.volume = 1;
      return;
    }
    if (!webAudioFxSupported) {
      // Desktop Safari: no Web Audio graph, so volume goes on the element.
      audio.volume = Math.min(1, Math.max(0, masterVolume / 100));
      return;
    }
    if (masterGainNodeRef.current) {
      masterGainNodeRef.current.gain.value = masterVolume / 100;
    }
  }, [
    masterVolume,
    playbackRate,
    playbackRatePreset,
    playbackRateEnabled,
    songId,
    inJam,
  ]);

  // A Jam keeps the sound of its members together.
  useEffect(() => {
    jam.setProbe({
      position: () => {
        const audio = audioRef.current;
        const song = usePlayerStore.getState().currentSong;
        return audio &&
          audio.dataset.moodifySongId === song?._id &&
          !sourceLoadingRef.current &&
          !audio.paused &&
          !audio.seeking &&
          audio.readyState >= HTMLMediaElement.HAVE_FUTURE_DATA
          ? audio.currentTime
          : null;
      },
      seek: (position) => {
        if (audioRef.current) audioRef.current.currentTime = position;
      },
      restart: (position) => {
        const audio = audioRef.current;
        if (!audio) return;
        fallbackTriggeredRef.current = false;
        audio.currentTime = position;
        appDrivenRef.current = true;
        void audio
          .play()
          .catch(() => {})
          .finally(() => {
            appDrivenRef.current = false;
          });
      },
    });
    return () => jam.setProbe(null);
  }, []);

  // Element → store sync + end-of-track
  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;

    let lastUpdateTime = 0;
    const UPDATE_INTERVAL = 500;

    const syncPlayingFromElement = (playing: boolean) => {
      if (appDrivenRef.current || useConnectStore.getState().remote) return;
      // An event of the unlock above: the element has moved on since.
      if (playing === audio.paused) return;
      if (usePlayerStore.getState().isPlaying === playing) return;
      usePlayerStore.setState({ isPlaying: playing });
    };

    const onPlay = () => syncPlayingFromElement(true);
    const onPlaying = () => syncPlayingFromElement(true);
    const onPause = () => {
      // Ignore pause that is part of ended / source reload
      if (audio.ended || sourceLoadingRef.current) return;
      syncPlayingFromElement(false);
    };
    const onError = () => {
      if (useConnectStore.getState().remote) return;
      console.error("Audio element error", audio.error);
      // m4a network drop: the retry effect reloads it (or stops on a real
      // format error), keep "playing" meanwhile.
      if (
        audio.dataset.moodifyKind === "m4a" &&
        !audio.currentSrc.startsWith("blob:") &&
        (audio.error?.code === MediaError.MEDIA_ERR_NETWORK ||
          audio.error?.code === MediaError.MEDIA_ERR_SRC_NOT_SUPPORTED)
      ) {
        return;
      }
      if (!appDrivenRef.current) {
        usePlayerStore.setState({ isPlaying: false });
      }
    };

    const handleTimeUpdate = () => {
      if (resumingRef.current || useConnectStore.getState().remote) return;
      const now = Date.now();
      const playbackTime = audio.currentTime;
      const { currentSong: song, isPlaying: playing } =
        usePlayerStore.getState();

      if (
        !fallbackTriggeredRef.current &&
        isAtEndOfTrack(audio, song?.duration)
      ) {
        handleTrackEnd(audio);
        return;
      }

      if (
        !fallbackTriggeredRef.current &&
        playing &&
        !audio.paused &&
        song?.duration &&
        playbackTime >= song.duration - STALL_NEAR_END_SEC &&
        playbackTime === lastPlaybackTimeRef.current &&
        now - lastPlaybackProgressAtRef.current >= STALL_TIMEOUT_MS
      ) {
        handleTrackEnd(audio);
        return;
      }

      if (playbackTime !== lastPlaybackTimeRef.current) {
        lastPlaybackTimeRef.current = playbackTime;
        lastPlaybackProgressAtRef.current = now;
      }

      if (now - lastUpdateTime < UPDATE_INTERVAL) return;
      lastUpdateTime = now;
      setCurrentTime(playbackTime, true);
    };

    const handleDurationChange = () => {
      const d = audio.duration;
      if (Number.isFinite(d) && d > 0) {
        setDuration(d, d);
      } else if (songDuration && songDuration > 0) {
        setDuration(songDuration, songDuration);
      }
    };

    const handleEnded = () => {
      if (!useConnectStore.getState().remote) handleTrackEnd(audio);
    };

    audio.addEventListener("play", onPlay);
    audio.addEventListener("playing", onPlaying);
    audio.addEventListener("pause", onPause);
    audio.addEventListener("error", onError);
    audio.addEventListener("timeupdate", handleTimeUpdate);
    audio.addEventListener("durationchange", handleDurationChange);
    audio.addEventListener("ended", handleEnded);

    return () => {
      audio.removeEventListener("play", onPlay);
      audio.removeEventListener("playing", onPlaying);
      audio.removeEventListener("pause", onPause);
      audio.removeEventListener("error", onError);
      audio.removeEventListener("timeupdate", handleTimeUpdate);
      audio.removeEventListener("durationchange", handleDurationChange);
      audio.removeEventListener("ended", handleEnded);
    };
  }, [setCurrentTime, setDuration, handleTrackEnd, songDuration]);

  // Listen recording
  useEffect(() => {
    if (!songId) return;
    reportPlay(
      playTrackerRef.current.update({
        songId,
        position: currentTime,
        isPlaying,
        seekVersion,
        context: currentPlaybackContext,
      }),
    );
    const tracker = listenTrackerRef.current;
    const record = tracker.update({
      songId,
      position: currentTime,
      duration: songDuration || 0,
      isPlaying,
      seekVersion,
      canRecord: Boolean(user && !user.isAnonymous && !isOffline),
    });
    if (!record) return;

    const playbackContext = currentPlaybackContext;
    const validContextTypes = ["album", "playlist", "artist"];
    const isValidContext =
      playbackContext?.type &&
      validContextTypes.includes(playbackContext.type);
    const requestData = isValidContext ? { playbackContext } : {};

    axiosInstance
      .post(`/songs/${songId}/listen`, requestData)
      .then(() => {
        void invalidateListenHistory();
      })
      .catch((e) => {
        tracker.failed(songId);
        console.error("Failed to record listen", e);
      });
  }, [
    currentTime,
    isPlaying,
    seekVersion,
    songId,
    songDuration,
    user,
    isOffline,
    currentPlaybackContext,
    reportPlay,
  ]);

  return (
    <audio
      ref={audioRef}
      data-moodify-player
      playsInline
      style={{ display: "none" }}
      {...(!iosNativePlayback && { crossOrigin: "anonymous" })}
    />
  );
};

export default AudioPlayer;
