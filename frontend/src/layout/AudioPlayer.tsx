import { useEffect, useRef, useCallback } from "react";
import Hls from "hls.js";
import { usePlayerStore } from "../stores/usePlayerStore";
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
import { useOfflineStore } from "@/stores/useOfflineStore";
import { notifyNetworkFailure } from "@/lib/connectivity";
import { pickM4aUrl } from "@/lib/audioFormat";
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

function canPlayNativeHls(audio: HTMLAudioElement): boolean {
  return Boolean(audio.canPlayType("application/vnd.apple.mpegurl"));
}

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

function destroyHls(hlsRef: { current: Hls | null }) {
  if (!hlsRef.current) return;
  hlsRef.current.destroy();
  hlsRef.current = null;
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

/** Source reload (HLS/src swap) resets HTMLMediaElement.playbackRate to 1. */
function applyPlaybackRate(audio: HTMLAudioElement) {
  const { playbackRateEnabled, playbackRatePreset, playbackRate } =
    useAudioSettingsStore.getState();
  const rate = resolvePlaybackRate(
    playbackRateEnabled,
    playbackRatePreset,
    playbackRate,
  );
  audio.preservesPitch = false;
  audio.defaultPlaybackRate = rate;
  audio.playbackRate = rate;
}

const AudioPlayer = () => {
  const audioRef = useRef<HTMLAudioElement>(null);
  const hlsRef = useRef<Hls | null>(null);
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

  const loadGenRef = useRef(0);
  const listenRecordedRef = useRef(false);
  const fallbackTriggeredRef = useRef(false);
  const lastRecordedTimeRef = useRef<number>(0);
  const lastPlaybackTimeRef = useRef(0);
  const lastPlaybackProgressAtRef = useRef(Date.now());
  /** Suppress element→store sync while we drive play/pause from the store. */
  const appDrivenRef = useRef(false);
  /** True while a new HLS/src load is in flight — ignore spurious pause events. */
  const sourceLoadingRef = useRef(false);

  const songId = usePlayerStore((s) => s.currentSong?._id ?? null);
  const hlsUrl = usePlayerStore((s) => s.currentSong?.hlsUrl ?? null);
  const instrumentalUrl = usePlayerStore(
    (s) => s.currentSong?.instrumentalUrl ?? null,
  );
  const audioUrl = usePlayerStore((s) => s.currentSong?.audioUrl ?? null);
  const instrumentalAudioUrl = usePlayerStore(
    (s) => s.currentSong?.instrumentalAudioUrl ?? null,
  );
  const songDuration = usePlayerStore((s) => s.currentSong?.duration);
  const isPlaying = usePlayerStore((s) => s.isPlaying);
  const instrumentalMode = usePlayerStore((s) => s.instrumentalMode);
  const repeatMode = usePlayerStore((s) => s.repeatMode);
  const masterVolume = usePlayerStore((s) => s.masterVolume);
  const seekVersion = usePlayerStore((s) => s.seekVersion);
  const currentTime = usePlayerStore((s) => s.currentTime);
  const setCurrentTime = usePlayerStore((s) => s.setCurrentTime);
  const setDuration = usePlayerStore((s) => s.setDuration);
  const setInstrumentalMode = usePlayerStore((s) => s.setInstrumentalMode);
  const currentPlaybackContext = usePlayerStore((s) => s.currentPlaybackContext);

  const { playbackRateEnabled, playbackRatePreset, playbackRate } =
    useAudioSettingsStore();
  const { isOffline } = useOfflineStore();
  const { user } = useAuthStore();

  const handleTrackEnd = useCallback((audio: HTMLAudioElement) => {
    if (fallbackTriggeredRef.current) return;
    fallbackTriggeredRef.current = true;

    const state = usePlayerStore.getState();
    const songIdBefore = state.currentSong?._id;

    if (state.repeatMode === "one") {
      fallbackTriggeredRef.current = false;
      audio.currentTime = 0;
      appDrivenRef.current = true;
      void audio.play().finally(() => {
        appDrivenRef.current = false;
      });
      return;
    }

    void state.playNext().finally(() => {
      if (usePlayerStore.getState().currentSong?._id === songIdBefore) {
        fallbackTriggeredRef.current = false;
      }
    });
  }, []);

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

  // Web Audio graph (not on iOS/iPadOS or Safari — they stay on the plain <audio>)
  useEffect(() => {
    if (!webAudioFxSupported) return;

    const AudioContextClass =
      window.AudioContext || (window as CustomWindow).webkitAudioContext;
    if (!AudioContextClass) return;

    if (!audioContextRef.current) {
      const context = new AudioContextClass();
      audioContextRef.current = context;
      masterGainNodeRef.current = context.createGain();
      webAudioService.init(
        context,
        masterGainNodeRef.current,
        context.destination,
      );
      webAudioService.applySettingsToGraph();
    }

    const audioEl = audioRef.current;
    if (audioEl && audioContextRef.current && !mediaElementSourceRef.current) {
      mediaElementSourceRef.current =
        audioContextRef.current.createMediaElementSource(audioEl);
      if (masterGainNodeRef.current) {
        mediaElementSourceRef.current.connect(masterGainNodeRef.current);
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
      if (instrumentalMode && !instrumentalUrl) {
        setInstrumentalMode(false);
      }
      listenRecordedRef.current = false;
      fallbackTriggeredRef.current = false;
      lastRecordedTimeRef.current = 0;
      lastPlaybackTimeRef.current = 0;
      lastPlaybackProgressAtRef.current = Date.now();
    }

    // Prefer instrumental whenever mode is on and URL exists (including track skips).
    // Offline: instrumentals aren't downloaded, always play the original.
    const useInstrumental =
      !isOffline && instrumentalMode && Boolean(instrumentalUrl);
    const hlsEffectiveUrl = useInstrumental ? instrumentalUrl : hlsUrl;
    // Spike: single-file .m4a behind a flag (lib/audioFormat.ts).
    const m4aUrl = pickM4aUrl({ audioUrl, instrumentalAudioUrl }, useInstrumental);
    const effectiveUrl = m4aUrl ?? hlsEffectiveUrl;

    if (!songId || !effectiveUrl) {
      loadGenRef.current += 1;
      sourceLoadingRef.current = false;
      destroyHls(hlsRef);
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
    if (!songChanged && prevUrl === effectiveUrl) {
      return;
    }

    const loadGen = ++loadGenRef.current;
    const resumeAt = !songChanged && prevUrl ? audioEl.currentTime || 0 : 0;
    m4aStopReasonRef.current = null;

    audioEl.dataset.moodifySongId = songId;
    audioEl.dataset.moodifyUrl = effectiveUrl;
    sourceLoadingRef.current = true;

    destroyHls(hlsRef);

    const afterReady = () => {
      if (pendingReadyRef.current === afterReady) pendingReadyRef.current = null;
      if (loadGen !== loadGenRef.current) return;
      sourceLoadingRef.current = false;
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
        void audioEl.play().finally(() => {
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

    const loadHls = (url: string) => {
      revokeBlobSource(blobSourceRef);
      audioEl.dataset.moodifyKind = "hls";
      // iOS native HLS (AVFoundation) can bypass the service worker, so
      // downloaded tracks would not play offline. Offline we use hls.js
      // (ManagedMediaSource, iOS 17.1+), whose XHRs the SW serves from cache.
      const offlineMse = isOffline && Hls.isSupported();
      const preferNative =
        (iosNativePlayback || !Hls.isSupported()) &&
        !offlineMse &&
        canPlayNativeHls(audioEl);

      if (preferNative || !Hls.isSupported()) {
        loadPlainSrc(url);
        return;
      }

      // ManagedMediaSource on iOS 17+ requires this for stable MSE + AirPlay picker
      if ("disableRemotePlayback" in audioEl) {
        (audioEl as HTMLAudioElement & { disableRemotePlayback: boolean })
          .disableRemotePlayback = true;
      }
      const hls = new Hls(
        offlineMse
          ? {
              // Local cache: buffer the whole track at once so playback keeps
              // going with the screen locked / app in background.
              maxBufferLength: 600,
              maxMaxBufferLength: 600,
              backBufferLength: 30,
            }
          : undefined,
      );
      hlsRef.current = hls;
      hls.loadSource(url);
      hls.attachMedia(audioEl);

      hls.on(Hls.Events.MANIFEST_PARSED, afterReady);
      hls.on(Hls.Events.MEDIA_ENDED, () => {
        if (loadGen !== loadGenRef.current) return;
        handleTrackEnd(audioEl);
      });
      hls.on(Hls.Events.ERROR, (_event, data) => {
        if (loadGen !== loadGenRef.current) return;
        // Non-fatal load errors/timeouts (hls.js still retrying) or a buffer
        // stall: check connectivity now instead of after all retries (~20 s).
        if (
          data.type === Hls.ErrorTypes.NETWORK_ERROR ||
          data.details === Hls.ErrorDetails.BUFFER_STALLED_ERROR
        ) {
          notifyNetworkFailure();
        }
        if (!data.fatal) return;
        console.error("HLS Fatal Error:", data.details);
        if (data.type === Hls.ErrorTypes.NETWORK_ERROR) {
          // Lost connection mid-stream: confirm and switch to offline mode now.
          notifyNetworkFailure();
          hls.startLoad();
        } else if (data.type === Hls.ErrorTypes.MEDIA_ERROR) {
          hls.recoverMediaError();
        } else {
          usePlayerStore.setState({ isPlaying: false });
        }
      });
    };

    if (!m4aUrl) {
      loadHls(effectiveUrl);
      return;
    }

    const loadNetworkM4a = () => {
      revokeBlobSource(blobSourceRef);
      audioEl.dataset.moodifyKind = "m4a";
      loadPlainSrc(m4aUrl);
    };

    // Instrumentals are never downloaded: straight to the network.
    if (useInstrumental) {
      loadNetworkM4a();
      return;
    }

    // Downloaded = the .m4a is in the downloads cache. Then the track starts
    // from a blob of that file, online too (HLS gets the same from the service
    // worker, cache first): no traffic, and no dependency on the downloads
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
      // No m4a in the cache (not downloaded, or an older HLS download).
      // Online: stream it. No HLS fallback: old downloads are re-downloaded
      // after Settings → Clear All Downloads.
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
      // Listed as downloaded but no m4a: an older HLS download.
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
    hlsUrl,
    instrumentalUrl,
    audioUrl,
    instrumentalAudioUrl,
    instrumentalMode,
    isOffline,
    handleTrackEnd,
    setInstrumentalMode,
  ]);

  // m4a over the network: Chrome rides out short drops by itself, but a long
  // one ends in an error (HLS has hls.js retries). Reload the same URL and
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
  // Covers native HLS (iOS) where hls.js events don't exist.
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

  // Cleanup hls on unmount
  useEffect(() => {
    return () => {
      loadGenRef.current += 1;
      destroyHls(hlsRef);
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
          if (name === "NotAllowedError" || name === "NotSupportedError") {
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
    if (!audio) return;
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
  ]);

  // Element → store sync + end-of-track
  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;

    let lastUpdateTime = 0;
    const UPDATE_INTERVAL = 500;

    const syncPlayingFromElement = (playing: boolean) => {
      if (appDrivenRef.current) return;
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

    const handleEnded = () => handleTrackEnd(audio);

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
    if (
      isPlaying &&
      user &&
      !user.isAnonymous &&
      songId &&
      currentTime >= (songDuration || 0) / 3 &&
      !isOffline
    ) {
      const shouldRecordListen =
        !listenRecordedRef.current ||
        (repeatMode === "one" && currentTime < lastRecordedTimeRef.current);

      if (shouldRecordListen) {
        listenRecordedRef.current = true;
        lastRecordedTimeRef.current = currentTime;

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
            listenRecordedRef.current = false;
            console.error("Failed to record listen", e);
          });
      }
    }

    if (
      songId &&
      currentTime < (songDuration || 0) / 3 &&
      listenRecordedRef.current
    ) {
      listenRecordedRef.current = false;
      lastRecordedTimeRef.current = 0;
    }
  }, [
    currentTime,
    isPlaying,
    songId,
    songDuration,
    user,
    isOffline,
    currentPlaybackContext,
    repeatMode,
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
