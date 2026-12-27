/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * Player queue / shuffle / repeat / autoplay / instrumental logic, shared by
 * the web (frontend/src/stores/usePlayerStore.ts) and mobile
 * (mobile/src/player/usePlayerStore.ts). Moved here verbatim from the web
 * store; only platform calls (toasts, offline, i18n, audio unlock) go through
 * PlayerPlatform. Each app wraps createPlayerSlice in its own zustand
 * create(persist(...)) and drives its audio element / engine from the state.
 * Selfcheck: node packages/shared/src/player/playerStore.selfcheck.mjs
 */
import type { Song } from "../types";
import type {
  InstrumentalResponse,
  FetchAutoplayTracksOptions,
} from "../api/music";
import {
  computeSmartShuffleLimit,
  LARGE_PLAYLIST_THRESHOLD,
  pinIdAtFront,
  shuffleIds,
  type SmartShuffleRepeatMode,
} from "../lib/smartShuffleContext";
import {
  readEntityShufflePref,
  writeEntityShufflePref,
  cycleEntityShufflePrefValue,
  type EntityShuffleMode,
  type EntityType,
} from "../lib/entityShufflePrefs";
import { willHandOverToAutoplay } from "./peekNextSong";

/** Fetch the autoplay recommendations this long before the queue's last song ends. */
const AUTOPLAY_PREFETCH_BEFORE_END_SEC = 30;
/** A failed prefetch may be tried again after this. */
const AUTOPLAY_PREFETCH_RETRY_MS = 5000;

/** API calls the store makes; both apps pass the @moodify/shared/api functions. */
export interface PlayerApi {
  fetchSongById: (songId: string) => Promise<Song>;
  fetchAlbumTitle: (albumId: string) => Promise<string | null>;
  fetchAutoplayTracks: (
    songId: string,
    options: FetchAutoplayTracksOptions,
  ) => Promise<Song[]>;
  requestSongInstrumental: (songId: string) => Promise<InstrumentalResponse>;
  fetchSongInstrumental: (songId: string) => Promise<InstrumentalResponse>;
  fetchPlaylistSmartShuffle: (
    playlistId: string,
    options: { repeatMode: SmartShuffleRepeatMode; limit: number },
  ) => Promise<Song[]>;
}

export interface PlayerPlatform {
  api: PlayerApi;
  /** Neutral toast (web: toast(msg)). */
  notify: (message: string) => void;
  notifyError: (message: string) => void;
  t: (key: string) => string;
  isOffline: () => boolean;
  isSongDownloaded: (songId: string) => boolean;
  /** Downloaded copy of a song for the current user (offline), or null. */
  getOfflineSong: (songId: string) => Promise<Partial<Song> | null>;
  /** Mobile downloads stems too; omitted (web): no instrumentals offline. */
  isInstrumentalDownloaded?: (song: Song) => boolean;
  /** Called synchronously inside the user gesture before any await (web: unlock <audio>). */
  unlockAudio: () => void;
  /** Playback is about to start / stop (web: iOS silent-audio keepalive). */
  onPlaybackIntent: (playing: boolean) => void;
  defaultMasterVolume: number;
  /**
   * Mobile: switch to a track right away, even before its audioUrl/lyrics are
   * here, and fetch them after. The player then waits for audioUrl. Omitted
   * (web): the switch waits for the request, as <audio> needs the source.
   */
  switchBeforeData?: boolean;
  /** Mobile: AutoMix is on, ask for autoplay tracks ordered for good transitions. */
  wantsMixOrder?: () => boolean;
}

/** Lyrics are large; persisting them blocks the main thread on every store write. */
export const stripLyricsForPersistence = (song: Song): Song => {
  const rest = { ...song };
  delete rest.lyrics;
  return rest;
};

export type PlaybackContext = {
  type: "song" | "album" | "playlist" | "artist";
  entityId?: string;
  entityTitle?: string;
  supportsSmartShuffle?: boolean;
};

export interface PlayerStore {
  currentSong: Song | null;
  isPlaying: boolean;
  queue: Song[];
  /** Tracks manually added by the user; played before the regular queue. */
  userQueue: Song[];
  currentIndex: number;
  repeatMode: "off" | "all" | "one";
  isShuffle: boolean;
  shuffleHistory: number[];
  shufflePointer: number;
  isFullScreenPlayerOpen: boolean;
  masterVolume: number;
  currentTime: number;
  duration: number;
  isDesktopLyricsOpen: boolean;
  isFetchingLyrics: boolean;
  isMobileLyricsFullScreen: boolean;
  originalDuration: number;
  seekVersion: number;
  currentPlaybackContext: PlaybackContext | null;
  shuffleMode: "off" | "regular" | "smart";
  smartShuffleRepeatMode: SmartShuffleRepeatMode;
  /** Song IDs from the entity queue at play start (for smart shuffle sparkles). */
  contextSourceSongIds: string[];
  /** IDs of one-shot smart shuffle recommendations mixed into the current queue. */
  smartShuffleTrackIds: string[];
  /** ID playback order for large shuffled playlists (avoids full in-memory queue). */
  playbackOrderIds: string[] | null;
  playbackPointer: number;
  /** Bumped when entity shuffle prefs change in localStorage (for UI reactivity). */
  entityShufflePrefsRevision: number;
  currentSongFromUserQueue: boolean;
  autoplayEnabled: boolean;
  isAutoplayActive: boolean;
  autoplayPlayedIds: string[];
  /** Entity context active when autoplay was triggered (for shuffle UI). */
  autoplaySourceContext: PlayerStore["currentPlaybackContext"];
  /**
   * The recommendation autoplay will switch to after `forSongId` (the last
   * song of the queue), fetched ~30 s before its end by prefetchAutoplay.
   * peekNextSong returns it so players can preload it. Not persisted.
   * `following`: with mix order (mobile AutoMix) also the one after it, with
   * its data, so the next transition can be planned before the switch.
   */
  autoplayNext: { forSongId: string; song: Song; following?: Song } | null;
  instrumentalMode: boolean;
  isInstrumentalLoading: boolean;

  setAutoplayEnabled: (enabled: boolean) => void;
  disableRepeatAndShuffleForAutoplay: () => void;
  startAutoplay: (sourceSong: Song) => Promise<void>;
  handleQueueEnd: () => Promise<void>;
  /**
   * At the last song of the queue with autoplay on: fetch the recommendations
   * now (once per song) so the queue end doesn't wait for the request.
   * setCurrentTime calls it ~30 s before the end; mobile earlier with AutoMix.
   */
  prefetchAutoplay: () => void;
  setRepeatMode: (mode: "off" | "all" | "one") => void;
  setSmartShuffleRepeatMode: (mode: SmartShuffleRepeatMode) => void;
  toggleShuffle: () => void;
  getEntityShufflePref: (
    entityType: EntityType,
    entityId: string,
    supportsSmartShuffle: boolean,
  ) => EntityShuffleMode;
  cycleEntityShufflePref: (
    entityType: EntityType,
    entityId: string,
    supportsSmartShuffle: boolean,
  ) => void;
  applyShuffleMode: (mode: EntityShuffleMode) => void;
  isActiveEntityContext: (type: EntityType, entityId: string) => boolean;
  isCurrentSongFromSmartShuffle: () => boolean;
  initializeQueue: (songs: Song[]) => void;
  /** Fetches missing audioUrl/lyrics for the persisted or queue-seeded current track. */
  hydrateCurrentSong: () => Promise<void>;
  /**
   * Fetches missing audioUrl/lyrics of a queued (not current) song ahead of
   * time, so skipping to it starts without a request (mobile preload).
   */
  prepareSong: (songId: string) => Promise<void>;
  mixSmartShuffleTracksIntoQueue: () => Promise<void>;
  stripSmartShuffleTracksFromQueue: () => void;
  playAlbum: (
    songs: Song[],
    startIndex?: number,
    context?: {
      type: string;
      entityId?: string;
      entityTitle?: string;
      supportsSmartShuffle?: boolean;
    },
  ) => Promise<void>;
  setCurrentSong: (song: Song | null) => Promise<void>;
  setInstrumentalMode: (enabled: boolean) => void;
  /** Toggle instrumental; generates via API on first use. */
  toggleInstrumental: () => Promise<void>;
  togglePlay: () => void;
  playNext: () => Promise<void>;
  playPrevious: () => Promise<void>;
  setIsFullScreenPlayerOpen: (isOpen: boolean) => void;
  setMasterVolume: (volume: number) => void;
  setCurrentTime: (time: number, isPlayerUpdate?: boolean) => void;
  setDuration: (duration: number, originalDuration?: number) => void;
  setIsDesktopLyricsOpen: (isOpen: boolean) => void;
  setIsMobileLyricsFullScreen: (isOpen: boolean) => void;
  seekToTime: (time: number) => void;
  setPlaybackContext: (
    context: {
      type: string;
      entityId?: string;
      entityTitle?: string;
      supportsSmartShuffle?: boolean;
    } | null,
  ) => void;
  removeFromQueue: (songId: string) => void;
  moveSongInQueue: (fromIndex: number, toIndex: number) => void;
  clearQueue: () => void;
  appendAutoplayTracks: () => Promise<void>;
  addToQueue: (song: Song) => void;
  addSongsToQueue: (songs: Song[]) => void;
  /** Inserts a track into the user queue (next after current, before regular upcoming). */
  addToQueueNext: (
    song: Song,
  ) => "added" | "already-playing" | "already-in-queue" | "started";
  moveSongInUserQueue: (fromIndex: number, toIndex: number) => void;
  clearUserQueue: () => void;
  promoteUpcomingToUserQueue: (songId: string, userIndex: number) => void;
  demoteUserQueueToUpcoming: (songId: string, beforeSongId: string) => void;
  getNextSongsInShuffle: (count?: number) => Song[];
}

type StoredPlaybackType = NonNullable<
  PlayerStore["currentPlaybackContext"]
>["type"];

function normalizePlaybackContextType(
  raw?: string,
): StoredPlaybackType | undefined {
  if (!raw) return undefined;
  if (
    raw === "mix" ||
    raw === "generated-playlist" ||
    raw === "personal-mix"
  ) {
    return "playlist";
  }
  if (
    raw === "song" ||
    raw === "album" ||
    raw === "playlist" ||
    raw === "artist"
  ) {
    return raw;
  }
  return undefined;
}

const shuffleQueue = (length: number) => {
  const arr = Array.from({ length }, (_, i) => i);
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
};

const buildShuffleHistoryForIndex = (
  queueLength: number,
  currentIndex: number,
): { shuffleHistory: number[]; shufflePointer: number } => {
  if (queueLength === 0) {
    return { shuffleHistory: [], shufflePointer: -1 };
  }
  const shuffleHistory = shuffleQueue(queueLength);
  if (currentIndex === -1) {
    return { shuffleHistory, shufflePointer: -1 };
  }
  const currentPosInShuffle = shuffleHistory.indexOf(currentIndex);
  if (currentPosInShuffle !== -1) {
    [shuffleHistory[0], shuffleHistory[currentPosInShuffle]] = [
      shuffleHistory[currentPosInShuffle],
      shuffleHistory[0],
    ];
  } else {
    shuffleHistory.unshift(currentIndex);
    shuffleHistory.pop();
  }
  return { shuffleHistory, shufflePointer: 0 };
};

const isEntityPlaybackType = (
  type: StoredPlaybackType | undefined,
): type is EntityType =>
  type === "album" || type === "playlist" || type === "artist";

function mergeSongIntoQueueCache(queue: Song[], song: Song): Song[] {
  if (queue.some((s) => s._id === song._id)) return queue;
  return [...queue, song];
}

/** Stay on across skips; break when the next song has no instrumental (or user toggles off). */
function nextInstrumentalMode(
  wasOn: boolean,
  song: { instrumentalAudioUrl?: string | null } | null | undefined,
): boolean {
  if (!wasOn) return false;
  return Boolean(song?.instrumentalAudioUrl);
}

type SetPlayerState = (
  partial:
    | PlayerStore
    | Partial<PlayerStore>
    | ((state: PlayerStore) => PlayerStore | Partial<PlayerStore>),
) => void;

export function createPlayerSlice(platform: PlayerPlatform) {
  return (set: SetPlayerState, get: () => PlayerStore): PlayerStore => {
      const fetchSmartTracksForPlaylist = async (
        playlistId: string,
        sourceCount: number,
        repeatMode: SmartShuffleRepeatMode,
      ): Promise<Song[]> => {
        if (platform.isOffline()) return [];
        const limit = computeSmartShuffleLimit(sourceCount);
        if (limit <= 0) return [];
        try {
          return await platform.api.fetchPlaylistSmartShuffle(playlistId, {
            repeatMode,
            limit,
          });
        } catch (error) {
          console.error("Smart shuffle fetch error:", error);
          return [];
        }
      };

      // ponytail: single-flight skip — concurrent playNext/playPrevious races on iOS end+tap
      let skipLocked = false;

      const withSkipLock = async (fn: () => Promise<void>) => {
        if (skipLocked) return;
        skipLocked = true;
        try {
          await fn();
        } finally {
          skipLocked = false;
        }
      };

      // Skipping onto the current song (a queue of one with repeat all) changes
      // neither the song nor isPlaying: bumping seekVersion tells the player to
      // start it over.
      const seekVersionFor = (next: Song) =>
        get().seekVersion + (get().currentSong?._id === next._id ? 1 : 0);

      const enrichSongWithAlbumTitleIfNeeded = async (song: Song) => {
        if (song.albumTitle || !song.albumId) return;
        try {
          // Offline the title comes from the downloaded copy.
          const albumTitle = platform.isOffline()
            ? (await platform.getOfflineSong(song._id))?.albumTitle
            : await platform.api.fetchAlbumTitle(song.albumId);
          if (!albumTitle) return;
          // The queue keeps it too: replaying an entry offline can't refetch.
          const withTitle = (s: Song) =>
            s._id === song._id ? { ...s, albumTitle } : s;
          set((state) => ({
            currentSong: state.currentSong && withTitle(state.currentSong),
            queue: state.queue.map(withTitle),
            userQueue: state.userQueue.map(withTitle),
          }));
        } catch (error) {
          console.warn(
            `Could not fetch album title for song ${song._id}`,
            error,
          );
        }
      };

      // One request per song at a time (ahead-of-time data and a skip to it).
      const songRequests = new Map<string, Promise<Song>>();
      const fetchSongData = (songId: string): Promise<Song> => {
        const running = songRequests.get(songId);
        if (running) return running;
        const request = platform.api
          .fetchSongById(songId)
          .finally(() => songRequests.delete(songId));
        songRequests.set(songId, request);
        return request;
      };

      // Умная функция подгрузки недостающих данных трека (audio, Canvas, Lyrics)
      const ensureSongData = async (
        song: Song,
        { silent = false }: { silent?: boolean } = {},
      ): Promise<Song | null> => {
        // Онлайн: догружаем с сервера
        // Оффлайн: пытаемся взять из IndexedDB (songs), иначе возвращаем как есть
        const songId = song?._id;
        if (!songId || songId === "undefined" || typeof songId !== "string") {
          console.error("ensureSongData: invalid song id", song);
          return null;
        }

        if (song.audioUrl && song.lyrics !== undefined) return song;

        if (platform.isOffline()) {
          try {
            const localSong = await platform.getOfflineSong(song._id);
            if (localSong?.audioUrl) return { ...song, ...localSong };
            return song;
          } catch {
            return song;
          }
        }

        if (!silent) set({ isFetchingLyrics: true });
        try {
          const fullData = await fetchSongData(songId);

          const completeSong = {
            ...song,
            // Some lists send songs without these: the backdrop needs the
            // accent, the player the cover and duration.
            images: song.images?.length ? song.images : fullData.images,
            coverAccentHex: song.coverAccentHex ?? fullData.coverAccentHex,
            duration: song.duration || fullData.duration,
            explicit: song.explicit ?? fullData.explicit,
            albumTitle: song.albumTitle || fullData.albumTitle,
            canvasUrl: fullData.canvasUrl,
            lyrics: fullData.lyrics ?? "",
            genres: fullData.genres,
            moods: fullData.moods,
            audioUrl: fullData.audioUrl ?? null,
            instrumentalAudioUrl: fullData.instrumentalAudioUrl ?? null,
            // Если song уже пришёл с populated artist (name), не затираем его
            artist:
              Array.isArray((song as any).artist) &&
              typeof (song as any).artist?.[0] === "object" &&
              (song as any).artist?.[0]?.name
                ? (song as any).artist
                : (fullData.artist ?? song.artist),
          };

          // Обновляем песню в очереди, чтобы данные закэшировались локально
          set((state) => ({
            queue: state.queue.map((s) =>
              s._id === song._id ? completeSong : s,
            ),
            userQueue: state.userQueue.map((s) =>
              s._id === song._id ? completeSong : s,
            ),
            ...(silent ? {} : { isFetchingLyrics: false }),
          }));

          return completeSong;
        } catch (error) {
          console.error(
            `Could not fetch full data for song ${song._id}`,
            error,
          );
          if (!silent) set({ isFetchingLyrics: false });
          return null;
        }
      };

      const isComplete = (song: Song) =>
        Boolean(song.audioUrl) && song.lyrics !== undefined;

      /**
       * switchBeforeData applies to this song. Not while the instrumental is on
       * and it isn't known yet whether the song has one: the switch decides it.
       */
      const canSwitchAtOnce = (song: Song) =>
        Boolean(platform.switchBeforeData) &&
        !platform.isOffline() &&
        !(get().instrumentalMode && song.instrumentalAudioUrl === undefined);

      /** The song to switch to: with its data, or as it is when that can follow. */
      const songForSwitch = async (song: Song): Promise<Song | null> =>
        canSwitchAtOnce(song) ? song : ensureSongData(song);

      const isSwitchable = (song: Song | null): song is Song =>
        Boolean(song && (song.audioUrl || canSwitchAtOnce(song)));

      /** After every switch: the rest of the song's data, then its album title. */
      const completeAfterSwitch = async (song: Song) => {
        if (isComplete(song) || !platform.switchBeforeData) {
          void enrichSongWithAlbumTitleIfNeeded(song);
          return;
        }
        const full = await ensureSongData(song, { silent: true });
        const current = get().currentSong;
        if (current?._id !== song._id) return;
        const audioUrl = current.audioUrl || full?.audioUrl;
        if (!audioUrl) {
          platform.notifyError("Cannot start playback: missing audio file");
          platform.onPlaybackIntent(false);
          set({ isPlaying: false });
          return;
        }
        if (!full) return;
        // The URL that already plays stays: another one would restart the track.
        const merged = { ...full, audioUrl };
        set({ currentSong: merged });
        void enrichSongWithAlbumTitleIfNeeded(merged);
      };

      const resolveSongForPlayback = async (
        songId: string,
        localPool: Song[],
        queue: Song[],
        load: (song: Song) => Promise<Song | null> = ensureSongData,
      ): Promise<Song | null> => {
        const cached =
          queue.find((s) => s._id === songId) ??
          localPool.find((s) => s._id === songId);
        if (cached) {
          return load(cached);
        }
        try {
          const fetched = await platform.api.fetchSongById(songId);
          return ensureSongData(fetched);
        } catch {
          return null;
        }
      };

      const pauseAtEntityFirstTrack = async () => {
        const state = get();
        platform.onPlaybackIntent(false);

        const firstEntityId =
          state.contextSourceSongIds[0] ?? state.queue[0]?._id ?? null;

        if (!firstEntityId) {
          set({
            isPlaying: false,
            currentSong: null,
            currentIndex: -1,
            currentTime: 0,
          });
          return;
        }

        const fullSong = await resolveSongForPlayback(
          firstEntityId,
          state.queue,
          state.queue,
        );

        if (!fullSong) {
          set({
            isPlaying: false,
            currentSong: null,
            currentIndex: -1,
            currentTime: 0,
          });
          return;
        }

        const newQueue = mergeSongIntoQueueCache(state.queue, fullSong);
        const currentIndex = newQueue.findIndex((s) => s._id === fullSong._id);

        let playbackPointer = state.playbackPointer;
        if (state.playbackOrderIds) {
          const ptr = state.playbackOrderIds.indexOf(firstEntityId);
          playbackPointer = ptr >= 0 ? ptr : 0;
        }

        let shufflePointer = state.shufflePointer;
        if (
          state.shuffleMode !== "off" &&
          state.shuffleHistory.length > 0 &&
          currentIndex >= 0
        ) {
          const pos = state.shuffleHistory.indexOf(currentIndex);
          if (pos >= 0) shufflePointer = pos;
        }

        set({
          isPlaying: false,
          currentSong: fullSong,
          queue: newQueue,
          currentIndex: currentIndex >= 0 ? currentIndex : 0,
          playbackPointer: state.playbackOrderIds
            ? playbackPointer
            : state.playbackPointer,
          shufflePointer,
          currentTime: 0,
          currentSongFromUserQueue: false,
        });
      };

      const disableRepeatAndShuffleForAutoplay = () => {
        const state = get();
        set({ repeatMode: "off" });

        const contexts = [
          state.currentPlaybackContext,
          state.autoplaySourceContext,
        ];
        let bumped = false;
        for (const ctx of contexts) {
          if (ctx?.entityId && isEntityPlaybackType(ctx.type)) {
            writeEntityShufflePref(ctx.type, ctx.entityId, "off");
            bumped = true;
          }
        }
        if (bumped) {
          set((s) => ({
            entityShufflePrefsRevision: s.entityShufflePrefsRevision + 1,
          }));
        }

        get().applyShuffleMode("off");
      };

      // --- Autoplay requests: one shape for start, append and the prefetch ---
      type AutoplayRequest = {
        sourceId: string;
        excludeIds: string[];
        repeatMode: SmartShuffleRepeatMode;
        /** Order only: not part of requestKey, a prefetch stays good when AutoMix is toggled. */
        mixAfterId?: string;
      };
      const autoplayRequest = (state: PlayerStore, sourceSong: Song): AutoplayRequest => ({
        sourceId: sourceSong._id,
        excludeIds: [
          ...new Set([
            ...state.contextSourceSongIds,
            ...state.queue.map((s) => s._id),
            ...state.autoplayPlayedIds,
            // Starting fresh excludes the song it starts from; appending doesn't.
            ...(state.isAutoplayActive ? [] : [sourceSong._id]),
          ]),
        ],
        repeatMode: state.smartShuffleRepeatMode,
        // Appended tracks follow the queue's last one, not the current one.
        mixAfterId: platform.wantsMixOrder?.()
          ? ((state.isAutoplayActive && state.queue.at(-1)?._id) || sourceSong._id)
          : undefined,
      });
      const requestKey = (r: AutoplayRequest) =>
        `${r.sourceId}|${r.repeatMode}|${[...r.excludeIds].sort().join(",")}`;
      /** The prefetched request, taken by the next identical one. */
      let autoplayPrefetch: { key: string; promise: Promise<Song[]> } | null = null;
      let autoplayPrefetchedFor: string | null = null;
      let autoplayRetryAt = 0;
      const fetchAutoplay = (r: AutoplayRequest): Promise<Song[]> => {
        const cached = autoplayPrefetch;
        autoplayPrefetch = null;
        const fresh = () =>
          platform.api.fetchAutoplayTracks(r.sourceId, {
            excludeIds: r.excludeIds,
            repeatMode: r.repeatMode,
            mixAfterId: r.mixAfterId,
          });
        if (cached && cached.key === requestKey(r)) return cached.promise.catch(fresh);
        return fresh();
      };

      const prefetchAutoplay = () => {
        const state = get();
        const song = state.currentSong;
        if (
          !song ||
          autoplayPrefetchedFor === song._id ||
          Date.now() < autoplayRetryAt ||
          platform.isOffline() ||
          !willHandOverToAutoplay(state)
        ) {
          return;
        }
        autoplayPrefetchedFor = song._id;
        const request = autoplayRequest(state, song);
        const promise = platform.api.fetchAutoplayTracks(request.sourceId, {
          excludeIds: request.excludeIds,
          repeatMode: request.repeatMode,
          mixAfterId: request.mixAfterId,
        });
        autoplayPrefetch = { key: requestKey(request), promise };
        promise
          .then(async (tracks) => {
            // What playNext will switch to: start takes the first track, append
            // the first one not already queued.
            const queued = new Set(get().queue.map((s) => s._id));
            const first = state.isAutoplayActive
              ? tracks.find((t) => !queued.has(t._id))
              : tracks[0];
            if (!first) return;
            const full = await ensureSongData(first, { silent: true });
            if (!full?.audioUrl || get().currentSong?._id !== song._id) return;
            set({ autoplayNext: { forSongId: song._id, song: full } });
            if (!platform.wantsMixOrder?.()) return;
            const after = tracks
              .slice(tracks.indexOf(first) + 1)
              .find((t) => !queued.has(t._id));
            if (!after) return;
            const following = await ensureSongData(after, { silent: true });
            const now = get().autoplayNext;
            if (!following?.audioUrl || now?.forSongId !== song._id || now.song._id !== full._id) return;
            set({ autoplayNext: { ...now, following } });
          })
          .catch(() => {
            // Tried again in a moment, or at the queue end.
            if (autoplayPrefetch?.promise === promise) autoplayPrefetch = null;
            if (autoplayPrefetchedFor === song._id) autoplayPrefetchedFor = null;
            autoplayRetryAt = Date.now() + AUTOPLAY_PREFETCH_RETRY_MS;
          });
      };

      const handleQueueEnd = async () => {
        const state = get();
        const isOffline = platform.isOffline();

        if (state.autoplayEnabled && !isOffline && state.currentSong) {
          if (state.isAutoplayActive) {
            // Если автоплей уже активен, пытаемся дозагрузить треки
            const oldLength = state.queue.length;
            await appendAutoplayTracks();

            const newState = get();
            // Если треки успешно добавились — переключаем на следующий
            if (newState.queue.length > oldLength) {
              await get().playNext();
            } else {
              // Если больше похожих треков нет — останавливаем
              await pauseAtEntityFirstTrack();
            }
          } else {
            // Если автоплей был выключен — стартуем его с нуля
            await startAutoplay(state.currentSong);
          }
        } else {
          await pauseAtEntityFirstTrack();
        }
      };

      const appendAutoplayTracks = async () => {
        const state = get();
        const isOffline = platform.isOffline();

        // Проверяем, включен ли автоплей и активен ли он прямо сейчас
        if (
          isOffline ||
          !state.autoplayEnabled ||
          !state.currentSong ||
          !state.isAutoplayActive
        ) {
          return;
        }

        // Исключаем все уже проигранные и добавленные в очередь треки
        try {
          const tracks = await fetchAutoplay(autoplayRequest(state, state.currentSong));

          if (tracks.length > 0) {
            set((s) => {
              const newQueue = [...s.queue];
              let added = false;

              for (const track of tracks) {
                if (!newQueue.some((q) => q._id === track._id)) {
                  newQueue.push(track);
                  added = true;
                }
              }

              if (!added) return s;

              return {
                queue: newQueue,
                autoplayPlayedIds: [
                  ...new Set([
                    ...s.autoplayPlayedIds,
                    ...tracks.map((t) => t._id),
                  ]),
                ],
              };
            });
          }
        } catch (error) {
          console.error("Failed to append autoplay tracks:", error);
        }
      };

      // 1. Обновляем startAutoplay, чтобы она умела дописывать треки в конец очереди
      const startAutoplay = async (sourceSong: Song) => {
        const state = get();
        const isOffline = platform.isOffline();

        if (isOffline) {
          await pauseAtEntityFirstTrack();
          return;
        }

        const isAlreadyActive = state.isAutoplayActive;

        const autoplaySourceContext =
          state.isAutoplayActive && state.autoplaySourceContext
            ? state.autoplaySourceContext
            : state.currentPlaybackContext?.entityId &&
                isEntityPlaybackType(state.currentPlaybackContext.type)
              ? {
                  type: state.currentPlaybackContext.type,
                  entityId: state.currentPlaybackContext.entityId,
                  entityTitle: state.currentPlaybackContext.entityTitle,
                  supportsSmartShuffle:
                    state.currentPlaybackContext.supportsSmartShuffle,
                }
              : state.autoplaySourceContext;

        if (autoplaySourceContext) {
          set({ autoplaySourceContext });
        }

        disableRepeatAndShuffleForAutoplay();

        let tracks: Song[];
        try {
          tracks = await fetchAutoplay({
            ...autoplayRequest(state, sourceSong),
            repeatMode: get().smartShuffleRepeatMode,
          });
        } catch {
          if (!isAlreadyActive) await pauseAtEntityFirstTrack();
          return;
        }

        if (tracks.length === 0) {
          if (!isAlreadyActive) await pauseAtEntityFirstTrack();
          return;
        }

        // Если автоплей уже активен — берем текущую очередь, иначе создаем пустую
        let queueCache = isAlreadyActive ? [...state.queue] : [];
        // Prefetched with their data (prefetchAutoplay): kept, not asked again.
        const prefetchedNext = get().autoplayNext;
        const withData = new Map(
          [prefetchedNext?.song, prefetchedNext?.following]
            .filter((t): t is Song => Boolean(t?.audioUrl))
            .map((t) => [t._id, t]),
        );
        for (const track of tracks) {
          queueCache = mergeSongIntoQueueCache(queueCache, withData.get(track._id) ?? track);
        }

        // ЕСЛИ АВТОПЛЕЙ УЖЕ РАБОТАЕТ: просто дописываем треки в хвост
        if (isAlreadyActive) {
          const autoplayPlayedIds = [
            ...new Set([
              ...state.autoplayPlayedIds,
              ...tracks.map((t) => t._id),
            ]),
          ];
          set({
            queue: queueCache,
            autoplayPlayedIds,
          });
          return;
        }

        // Первоначальный запуск автоплея (первый раз перешли из обычной очереди)
        const prefetched = get().autoplayNext?.song;
        const firstTrack =
          prefetched?._id === queueCache[0]._id && prefetched.audioUrl
            ? prefetched
            : await ensureSongData(queueCache[0]);
        if (!firstTrack?.audioUrl) {
          await pauseAtEntityFirstTrack();
          return;
        }

        queueCache[0] = firstTrack;
        const autoplayPlayedIds = [
          ...new Set([
            ...state.autoplayPlayedIds,
            sourceSong._id,
            ...tracks.map((t) => t._id),
          ]),
        ];

        platform.onPlaybackIntent(true);
        set({
          isAutoplayActive: true,
          autoplayPlayedIds,
          playbackOrderIds: null,
          playbackPointer: -1,
          contextSourceSongIds: [],
          smartShuffleTrackIds: [],
          queue: queueCache,
          userQueue: [],
          currentSong: firstTrack,
          currentIndex: 0,
          isPlaying: true,
          currentTime: 0,
          currentSongFromUserQueue: false,
          shuffleHistory: [],
          shufflePointer: -1,
          currentPlaybackContext: {
            type: "song",
            entityTitle: platform.t("player.autoplay"),
          },
        });

        enrichSongWithAlbumTitleIfNeeded(firstTrack);
      };

      return {
        currentSong: null,
        isPlaying: false,
        isFetchingLyrics: false,
        queue: [],
        userQueue: [],
        currentIndex: -1,
        repeatMode: "off",
        isShuffle: false,
        shuffleHistory: [],
        shufflePointer: -1,
        isFullScreenPlayerOpen: false,
        masterVolume: platform.defaultMasterVolume,
        currentPlaybackContext: null,
        currentTime: 0,
        duration: 0,
        originalDuration: 0,
        seekVersion: 0,
        shuffleMode: "off",
        smartShuffleRepeatMode: "default",
        contextSourceSongIds: [],
        smartShuffleTrackIds: [],
        playbackOrderIds: null,
        playbackPointer: -1,
        entityShufflePrefsRevision: 0,
        currentSongFromUserQueue: false,
        autoplayEnabled: true,
        isAutoplayActive: false,
        autoplayPlayedIds: [],
        autoplaySourceContext: null,
        autoplayNext: null,
        instrumentalMode: false,
        isInstrumentalLoading: false,

        isDesktopLyricsOpen: false,
        isMobileLyricsFullScreen: false,

        initializeQueue: (songs: Song[]) => {
          set((state) => {
            const newQueue = songs;
            const currentSong =
              state.currentSong &&
              newQueue.some((s) => s._id === state.currentSong!._id)
                ? state.currentSong
                : newQueue.length > 0
                  ? newQueue[0]
                  : null;

            const currentIndex = currentSong
              ? newQueue.findIndex((s) => s._id === currentSong._id)
              : -1;
            let newShuffleHistory = state.shuffleHistory;
            let newShufflePointer = state.shufflePointer;

            if (state.shuffleMode !== "off" && newQueue.length > 0) {
              newShuffleHistory = shuffleQueue(newQueue.length);
              if (currentSong && currentIndex !== -1) {
                const currentPosInShuffle =
                  newShuffleHistory.indexOf(currentIndex);
                if (currentPosInShuffle !== -1) {
                  [
                    newShuffleHistory[0],
                    newShuffleHistory[currentPosInShuffle],
                  ] = [
                    newShuffleHistory[currentPosInShuffle],
                    newShuffleHistory[0],
                  ];
                } else {
                  newShuffleHistory.unshift(currentIndex);
                  newShuffleHistory.pop();
                }
                newShufflePointer = 0;
              } else {
                newShufflePointer = -1;
              }
            } else {
              newShuffleHistory = [];
              newShufflePointer = -1;
            }

            return {
              queue: newQueue,
              currentSong: currentSong,
              currentIndex: currentIndex,
              shuffleHistory: newShuffleHistory,
              shufflePointer: newShufflePointer,
            };
          });
          queueMicrotask(() => {
            void get().hydrateCurrentSong();
          });
        },

        hydrateCurrentSong: async () => {
          const song = get().currentSong;
          if (!song) return;

          const fullSong = await ensureSongData(song);
          if (!fullSong || get().currentSong?._id !== song._id) return;

          set((state) => ({
            currentSong: fullSong,
            queue: state.queue.map((s) =>
              s._id === fullSong._id ? fullSong : s,
            ),
            userQueue: state.userQueue.map((s) =>
              s._id === fullSong._id ? fullSong : s,
            ),
          }));
          enrichSongWithAlbumTitleIfNeeded(fullSong);
        },

        prepareSong: async (songId: string) => {
          const state = get();
          const song =
            state.userQueue.find((s) => s._id === songId) ??
            state.queue.find((s) => s._id === songId);
          if (!song || song._id === state.currentSong?._id) return;
          await ensureSongData(song, { silent: true });
        },

        playAlbum: async (songs: Song[], startIndex = 0, context) => {
          platform.unlockAudio();
          if (songs.length === 0) {
            platform.onPlaybackIntent(false);
            set({
              currentSong: null,
              isPlaying: false,
              queue: [],
              userQueue: [],
              currentIndex: -1,
              shuffleHistory: [],
              shufflePointer: -1,
              contextSourceSongIds: [],
              smartShuffleTrackIds: [],
              playbackOrderIds: null,
              playbackPointer: -1,
              currentSongFromUserQueue: false,
              isAutoplayActive: false,
              autoplayPlayedIds: [],
              autoplaySourceContext: null,
            });
            return;
          }

          const normalizedType = context
            ? normalizePlaybackContextType(context.type)
            : undefined;
          const contextSourceSongIds = songs.map((s) => s._id);
          let shuffleMode = get().shuffleMode;
          let smartShuffleTrackIds: string[] = [];
          let smartTracks: Song[] = [];

          if (
            context?.entityId &&
            normalizedType &&
            isEntityPlaybackType(normalizedType)
          ) {
            const supportsSmartShuffle = context.supportsSmartShuffle ?? false;
            shuffleMode = readEntityShufflePref(
              normalizedType,
              context.entityId,
              supportsSmartShuffle,
            );
          }

          const shouldFetchSmartMix =
            shuffleMode === "smart" &&
            (context?.supportsSmartShuffle ?? false) &&
            normalizedType === "playlist" &&
            context?.entityId;

          if (shouldFetchSmartMix) {
            smartTracks = await fetchSmartTracksForPlaylist(
              context.entityId!,
              contextSourceSongIds.length,
              get().smartShuffleRepeatMode,
            );
            const existingIds = new Set(contextSourceSongIds);
            const unique = smartTracks.filter((t) => !existingIds.has(t._id));
            smartShuffleTrackIds = unique.map((t) => t._id);
            smartTracks = unique;
          }

          const useIdBasedPlayback =
            shuffleMode !== "off" &&
            contextSourceSongIds.length > LARGE_PLAYLIST_THRESHOLD;

          const normalizedTypeForContext = context
            ? normalizePlaybackContextType(context.type)
            : undefined;

          const playbackContext =
            context && normalizedTypeForContext
              ? {
                  type: normalizedTypeForContext,
                  entityId: context.entityId,
                  entityTitle: context.entityTitle,
                  supportsSmartShuffle: context.supportsSmartShuffle,
                }
              : null;

          if (useIdBasedPlayback) {
            const sourceIds = contextSourceSongIds;
            const smartIds = smartShuffleTrackIds;
            let playbackOrderIds = shuffleIds([...sourceIds, ...smartIds]);
            const startId = sourceIds[startIndex] ?? sourceIds[0];
            playbackOrderIds = pinIdAtFront(playbackOrderIds, startId);

            const fullSong = await resolveSongForPlayback(
              startId,
              songs,
              smartTracks,
              songForSwitch,
            );

            if (!isSwitchable(fullSong)) {
              platform.notifyError("Cannot start playback: missing audio file");
              return;
            }

            platform.onPlaybackIntent(true);

            let queueCache = mergeSongIntoQueueCache([], fullSong);
            for (const track of smartTracks) {
              queueCache = mergeSongIntoQueueCache(queueCache, track);
            }

            set({
              queue: queueCache,
              userQueue: [],
              isPlaying: true,
              currentSong: fullSong,
              currentIndex: queueCache.findIndex((s) => s._id === fullSong._id),
              shuffleHistory: [],
              shufflePointer: -1,
              playbackOrderIds,
              playbackPointer: 0,
              shuffleMode,
              contextSourceSongIds,
              smartShuffleTrackIds,
              currentSongFromUserQueue: false,
              currentTime: 0,
              currentPlaybackContext: playbackContext,
              isAutoplayActive: false,
              autoplayPlayedIds: [],
              autoplaySourceContext: null,
            });

            void completeAfterSwitch(fullSong);
            return;
          }

          const queueSongs = [...songs, ...smartTracks];
          let targetIndexInQueue = startIndex;
          let newShuffleHistory: number[] = [];
          let newShufflePointer: number = -1;

          if (shuffleMode !== "off") {
            newShuffleHistory = shuffleQueue(queueSongs.length);
            const currentPosInShuffle = newShuffleHistory.indexOf(startIndex);
            if (currentPosInShuffle !== -1) {
              [newShuffleHistory[0], newShuffleHistory[currentPosInShuffle]] = [
                newShuffleHistory[currentPosInShuffle],
                newShuffleHistory[0],
              ];
            } else {
              newShuffleHistory.unshift(startIndex);
              newShuffleHistory.pop();
            }
            newShufflePointer = 0;
            targetIndexInQueue = newShuffleHistory[newShufflePointer];
          }

          const songToPlay = queueSongs[targetIndexInQueue];
          const fullSong = await songForSwitch(songToPlay);

          if (!isSwitchable(fullSong)) {
            console.error(
              "Cannot start playback: missing audio file",
              fullSong,
            );
            platform.notifyError("Cannot start playback: missing audio file");
            return;
          }

          platform.onPlaybackIntent(true);

          const updatedQueue = [...queueSongs];
          updatedQueue[targetIndexInQueue] = fullSong;

          set({
            queue: updatedQueue,
            userQueue: [],
            isPlaying: true,
            currentSong: fullSong,
            currentIndex: targetIndexInQueue,
            shuffleHistory: newShuffleHistory,
            shufflePointer: newShufflePointer,
            playbackOrderIds: null,
            playbackPointer: -1,
            shuffleMode,
            contextSourceSongIds,
            smartShuffleTrackIds,
            currentSongFromUserQueue: false,
            currentTime: 0,
            currentPlaybackContext: playbackContext,
            isAutoplayActive: false,
            autoplayPlayedIds: [],
            autoplaySourceContext: null,
          });

          void completeAfterSwitch(fullSong);
        },

        setAutoplayEnabled: (enabled) => set({ autoplayEnabled: enabled }),
        disableRepeatAndShuffleForAutoplay,
        startAutoplay,
        appendAutoplayTracks,
        handleQueueEnd,
        prefetchAutoplay,

        setCurrentSong: async (song: Song | null) => {
          platform.unlockAudio();
          if (!song) {
            platform.onPlaybackIntent(false);
            set({
              currentSong: null,
              isPlaying: false,
              currentIndex: -1,
              currentTime: 0,
              duration: 0,
              instrumentalMode: false,
              isInstrumentalLoading: false,
            });
            return;
          }

          const prevId = get().currentSong?._id;
          const fullSong = await songForSwitch(song);

          if (!isSwitchable(fullSong)) {
            console.error(
              "Song has no audioUrl, cannot start playback:",
              fullSong,
            );
            platform.notifyError("Cannot start playback: missing audio file");
            return;
          }

          platform.onPlaybackIntent(true);

          set((state) => {
            const songChanged = prevId !== fullSong._id;
            const instrumentalPatch = songChanged
              ? {
                  instrumentalMode: nextInstrumentalMode(
                    state.instrumentalMode,
                    fullSong,
                  ),
                  isInstrumentalLoading: false,
                }
              : {};
            const userQueueIndex = state.userQueue.findIndex(
              (s) => s._id === fullSong._id,
            );
            if (userQueueIndex !== -1) {
              return {
                currentSong: fullSong,
                isPlaying: true,
                userQueue: state.userQueue.slice(userQueueIndex + 1),
                currentTime: 0,
                currentSongFromUserQueue: true,
                ...instrumentalPatch,
              };
            }

            const songIndex = state.queue.findIndex(
              (s) => s._id === fullSong._id,
            );
            let newShufflePointer = state.shufflePointer;
            let newShuffleHistory = state.shuffleHistory;

            if (state.shuffleMode !== "off") {
              if (songIndex !== -1) {
                newShuffleHistory = shuffleQueue(state.queue.length);
                const currentPos = newShuffleHistory.indexOf(songIndex);
                if (currentPos !== -1) {
                  [newShuffleHistory[0], newShuffleHistory[currentPos]] = [
                    newShuffleHistory[currentPos],
                    newShuffleHistory[0],
                  ];
                } else {
                  newShuffleHistory.unshift(songIndex);
                  newShuffleHistory.pop();
                }
                newShufflePointer = 0;
              } else {
                newShuffleHistory = [];
                newShufflePointer = -1;
              }
            }

            return {
              currentSong: fullSong,
              isPlaying: true,
              currentIndex: songIndex !== -1 ? songIndex : state.currentIndex,
              shuffleHistory: newShuffleHistory,
              shufflePointer: newShufflePointer,
              currentTime: 0,
              currentSongFromUserQueue: false,
              ...instrumentalPatch,
            };
          });

          void completeAfterSwitch(fullSong);

          const afterState = get();
          if (
            afterState.isAutoplayActive &&
            afterState.currentIndex >= afterState.queue.length - 3
          ) {
            void get().appendAutoplayTracks();
          }
        },

        setInstrumentalMode: (enabled) => {
          const song = get().currentSong;
          if (enabled && !song?.instrumentalAudioUrl) return;
          set({ instrumentalMode: enabled });
        },

        toggleInstrumental: async () => {
          const state = get();
          const song = state.currentSong;
          if (!song?._id) return;

          if (state.instrumentalMode) {
            set({ instrumentalMode: false });
            return;
          }

          // Offline only a downloaded stem can play (none are on the web).
          if (platform.isOffline() && !platform.isInstrumentalDownloaded?.(song)) {
            platform.notify(platform.t("offline.unavailable"));
            return;
          }

          if (song.instrumentalAudioUrl) {
            set({ instrumentalMode: true });
            return;
          }

          if (state.isInstrumentalLoading) return;

          set({ isInstrumentalLoading: true });
          try {
            let result = await platform.api.requestSongInstrumental(song._id);
            const deadline = Date.now() + 12 * 60 * 1000;

            while (result.status === "pending") {
              if (Date.now() > deadline) {
                set({ isInstrumentalLoading: false });
                platform.notifyError(platform.t("player.instrumentalFailed"));
                return;
              }
              await new Promise((r) => setTimeout(r, 2000));
              if (get().currentSong?._id !== song._id) {
                set({ isInstrumentalLoading: false });
                return;
              }
              result = await platform.api.fetchSongInstrumental(song._id);
            }

            if (get().currentSong?._id !== song._id) {
              set({ isInstrumentalLoading: false });
              return;
            }

            if (result.status === "ready" && result.instrumentalAudioUrl) {
              const updated: Song = {
                ...get().currentSong!,
                instrumentalAudioUrl: result.instrumentalAudioUrl,
              };
              set({
                currentSong: updated,
                instrumentalMode: true,
                isInstrumentalLoading: false,
                queue: get().queue.map((s) =>
                  s._id === updated._id ? { ...s, ...updated } : s,
                ),
              });
              return;
            }

            set({ isInstrumentalLoading: false });
            platform.notifyError(
              result.error || platform.t("player.instrumentalFailed"),
            );
          } catch (error: any) {
            console.error("Instrumental request failed", error);
            set({ isInstrumentalLoading: false });
            const msg =
              error?.response?.status === 429
                ? platform.t("player.instrumentalRateLimit")
                : error?.response?.data?.message ||
                  error?.response?.data?.error ||
                  error?.message;
            platform.notifyError(msg || platform.t("player.instrumentalFailed"));
          }
        },

        togglePlay: () => {
          const state = get();
          const willPlay = !state.isPlaying;
          platform.unlockAudio();

          if (willPlay && state.currentSong && !state.currentSong.audioUrl) {
            if (canSwitchAtOnce(state.currentSong)) {
              set({ isPlaying: true });
              void completeAfterSwitch(state.currentSong);
              return;
            }
            void get()
              .hydrateCurrentSong()
              .then(() => {
                const latest = get();
                if (!latest.currentSong?.audioUrl) return;
                platform.onPlaybackIntent(true);
                set({ isPlaying: true });
              });
            return;
          }

          set(() => {
            if (willPlay && state.currentSong) {
              platform.onPlaybackIntent(true);
            } else {
              platform.onPlaybackIntent(false);
            }
            return { isPlaying: willPlay };
          });
        },

        toggleShuffle: () => {
          if (get().isAutoplayActive) return;

          const state = get();
          const ctx = state.currentPlaybackContext;

          if (ctx?.entityId && isEntityPlaybackType(ctx.type)) {
            const supportsSmart = ctx.supportsSmartShuffle ?? false;
            const currentPref = readEntityShufflePref(
              ctx.type,
              ctx.entityId,
              supportsSmart,
            );
            const newPref = cycleEntityShufflePrefValue(
              currentPref,
              supportsSmart,
            );
            writeEntityShufflePref(ctx.type, ctx.entityId, newPref);
            set((s) => ({
              entityShufflePrefsRevision: s.entityShufflePrefsRevision + 1,
            }));
            get().applyShuffleMode(newPref);
            return;
          }

          if (state.shuffleMode === "off") {
            get().applyShuffleMode("regular");
          } else {
            get().applyShuffleMode("off");
          }
        },

        getEntityShufflePref: (entityType, entityId, supportsSmartShuffle) =>
          readEntityShufflePref(entityType, entityId, supportsSmartShuffle),

        cycleEntityShufflePref: (
          entityType,
          entityId,
          supportsSmartShuffle,
        ) => {
          const state = get();
          if (state.isAutoplayActive) {
            const src = state.autoplaySourceContext;
            if (src?.entityId === entityId && src.type === entityType) {
              return;
            }
          }

          const currentPref = readEntityShufflePref(
            entityType,
            entityId,
            supportsSmartShuffle,
          );
          const newPref = cycleEntityShufflePrefValue(
            currentPref,
            supportsSmartShuffle,
          );
          writeEntityShufflePref(entityType, entityId, newPref);
          set((s) => ({
            entityShufflePrefsRevision: s.entityShufflePrefsRevision + 1,
          }));

          const ctx = get().currentPlaybackContext;
          if (ctx?.entityId === entityId && ctx.type === entityType) {
            get().applyShuffleMode(newPref);
          }
        },

        applyShuffleMode: (mode: EntityShuffleMode) => {
          if (get().isAutoplayActive && mode !== "off") return;

          const prevMode = get().shuffleMode;

          if (prevMode === "smart" && mode !== "smart") {
            get().stripSmartShuffleTracksFromQueue();
          }

          set((state) => {
            if (mode === "off") {
              return {
                shuffleMode: "off",
                shuffleHistory: [],
                shufflePointer: -1,
                smartShuffleTrackIds: [],
              };
            }
            if (state.queue.length === 0) {
              return {
                shuffleMode: mode,
                shuffleHistory: [],
                shufflePointer: -1,
                smartShuffleTrackIds: [],
              };
            }
            const { shuffleHistory, shufflePointer } =
              buildShuffleHistoryForIndex(
                state.queue.length,
                state.currentIndex,
              );
            return { shuffleMode: mode, shuffleHistory, shufflePointer };
          });

          if (mode === "smart" && prevMode !== "smart") {
            void get().mixSmartShuffleTracksIntoQueue();
          }
        },

        isActiveEntityContext: (type, entityId) => {
          const ctx = get().currentPlaybackContext;
          return ctx?.type === type && ctx?.entityId === entityId;
        },

        isCurrentSongFromSmartShuffle: () => {
          const state = get();
          if (state.shuffleMode !== "smart" || !state.currentSong?._id) {
            return false;
          }
          if (state.currentSongFromUserQueue) return false;
          return state.smartShuffleTrackIds.includes(state.currentSong._id);
        },

        stripSmartShuffleTracksFromQueue: () => {
          set((state) => {
            const sourceIds = new Set(state.contextSourceSongIds);
            if (sourceIds.size === 0) {
              return {
                smartShuffleTrackIds: [],
                playbackOrderIds: null,
                playbackPointer: -1,
              };
            }

            if (state.playbackOrderIds) {
              const currentId = state.playbackOrderIds[state.playbackPointer];
              const newOrder = state.playbackOrderIds.filter((id) =>
                sourceIds.has(id),
              );
              let newPointer = currentId
                ? newOrder.indexOf(currentId)
                : state.playbackPointer;
              if (newPointer < 0) newPointer = 0;
              const newQueue = state.queue.filter((s) => sourceIds.has(s._id));
              return {
                playbackOrderIds: newOrder.length > 0 ? newOrder : null,
                playbackPointer: newOrder.length > 0 ? newPointer : -1,
                smartShuffleTrackIds: [],
                queue: newQueue,
                currentSong:
                  newQueue.find((s) => s._id === currentId) ??
                  state.currentSong,
                currentIndex: newQueue.findIndex(
                  (s) => s._id === state.currentSong?._id,
                ),
              };
            }

            const newQueue = state.queue.filter((s) => sourceIds.has(s._id));
            if (newQueue.length === state.queue.length) {
              return { smartShuffleTrackIds: [] };
            }
            const currentId = state.currentSong?._id;
            let newCurrentIndex = currentId
              ? newQueue.findIndex((s) => s._id === currentId)
              : state.currentIndex;
            if (newCurrentIndex < 0) newCurrentIndex = 0;
            return {
              queue: newQueue,
              currentIndex: newCurrentIndex,
              currentSong: newQueue[newCurrentIndex] ?? state.currentSong,
              smartShuffleTrackIds: [],
            };
          });
        },

        mixSmartShuffleTracksIntoQueue: async () => {
          const state = get();
          const ctx = state.currentPlaybackContext;
          if (
            state.shuffleMode !== "smart" ||
            !ctx?.entityId ||
            ctx.type !== "playlist" ||
            !ctx.supportsSmartShuffle ||
            state.smartShuffleTrackIds.length > 0
          ) {
            return;
          }

          const sourceCount =
            state.contextSourceSongIds.length > 0
              ? state.contextSourceSongIds.length
              : state.queue.length;

          const smartTracks = await fetchSmartTracksForPlaylist(
            ctx.entityId,
            sourceCount,
            state.smartShuffleRepeatMode,
          );

          const knownIds = new Set([
            ...state.contextSourceSongIds,
            ...state.queue.map((s) => s._id),
          ]);
          const uniqueTracks = smartTracks.filter((t) => !knownIds.has(t._id));
          if (uniqueTracks.length === 0) return;

          const smartShuffleTrackIds = uniqueTracks.map((t) => t._id);

          if (state.playbackOrderIds) {
            const currentId =
              state.playbackOrderIds[state.playbackPointer] ??
              state.currentSong?._id;
            const remaining = state.playbackOrderIds.slice(
              state.playbackPointer + 1,
            );
            const shuffledTail = shuffleIds([
              ...remaining,
              ...smartShuffleTrackIds,
            ]);
            const newOrder = currentId
              ? [currentId, ...shuffledTail]
              : shuffledTail;

            set((currentState) => {
              let queueCache = currentState.queue;
              for (const track of uniqueTracks) {
                queueCache = mergeSongIntoQueueCache(queueCache, track);
              }
              return {
                queue: queueCache,
                playbackOrderIds: newOrder,
                playbackPointer: 0,
                smartShuffleTrackIds,
                shuffleHistory: [],
                shufflePointer: -1,
              };
            });
            return;
          }

          set((currentState) => {
            const newQueue = [...currentState.queue, ...uniqueTracks];
            const { shuffleHistory, shufflePointer } =
              buildShuffleHistoryForIndex(
                newQueue.length,
                currentState.currentIndex,
              );
            return {
              queue: newQueue,
              smartShuffleTrackIds,
              shuffleHistory,
              shufflePointer,
            };
          });
        },

        playNext: () =>
          withSkipLock(async () => {
          platform.unlockAudio();
          // A skip leaves the repeated song: repeat one becomes repeat all.
          if (get().repeatMode === "one") set({ repeatMode: "all" });
          // Repeat all always has something to play: autoplay stays out of it.
          const state = {
            ...get(),
            autoplayEnabled: get().autoplayEnabled && get().repeatMode !== "all",
          };
          const {
            queue,
            userQueue,
            shuffleHistory,
            shufflePointer,
            currentIndex,
            shuffleMode,
            repeatMode,
          } = state;
          const isShuffle = shuffleMode !== "off";
          const isOffline = platform.isOffline();
          const isSongDownloaded = platform.isSongDownloaded;

          if (userQueue.length > 0) {
            const [nextSong, ...remainingUserQueue] = userQueue;
            const fullNextSong = await songForSwitch(nextSong);

            if (!isSwitchable(fullNextSong)) {
              platform.notifyError("Cannot load audio for next song");
              set({ userQueue: remainingUserQueue });
              return;
            }

            platform.onPlaybackIntent(true);
            set({
              currentSong: fullNextSong,
              seekVersion: seekVersionFor(fullNextSong),
              isPlaying: true,
              userQueue: remainingUserQueue,
              currentTime: 0,
              currentSongFromUserQueue: true,
              instrumentalMode: nextInstrumentalMode(
                get().instrumentalMode,
                fullNextSong,
              ),
              isInstrumentalLoading: false,
            });
            void completeAfterSwitch(fullNextSong);
            return;
          }

          if (state.playbackOrderIds && state.playbackPointer >= 0) {
            const order = state.playbackOrderIds;
            let nextPtr = state.playbackPointer + 1;
            if (nextPtr >= order.length) {
              if (state.autoplayEnabled && !isOffline && state.currentSong) {
                await handleQueueEnd();
                return;
              }
              if (repeatMode === "all") nextPtr = 0;
              else {
                await handleQueueEnd();
                return;
              }
            }

            let checked = 0;
            let resolvedPtr = -1;
            let fullNextSong: Song | null = null;
            let ptr = nextPtr;

            while (checked < order.length) {
              const nextId = order[ptr];
              if (
                !isOffline ||
                platform.isSongDownloaded(nextId)
              ) {
                fullNextSong = await resolveSongForPlayback(
                  nextId,
                  state.queue,
                  state.queue,
                  songForSwitch,
                );
                if (isSwitchable(fullNextSong)) {
                  resolvedPtr = ptr;
                  break;
                }
              }
              ptr++;
              if (ptr >= order.length) {
                if (state.autoplayEnabled && !isOffline && state.currentSong) {
                  break;
                }
                if (repeatMode === "all") ptr = 0;
                else break;
              }
              checked++;
            }

            if (resolvedPtr === -1 || !fullNextSong) {
              if (
                repeatMode === "all" &&
                !(state.autoplayEnabled && !isOffline && state.currentSong)
              ) {
                platform.notify(
                  isOffline ? "No other downloaded songs." : "End of queue.",
                );
                platform.onPlaybackIntent(false);
                set({ isPlaying: false, currentTime: 0 });
              } else {
                await handleQueueEnd();
              }
              return;
            }

            const newQueue = mergeSongIntoQueueCache(state.queue, fullNextSong);
            platform.onPlaybackIntent(true);
            set({
              currentSong: fullNextSong,
              seekVersion: seekVersionFor(fullNextSong),
              isPlaying: true,
              playbackPointer: resolvedPtr,
              queue: newQueue,
              currentIndex: newQueue.findIndex(
                (s) => s._id === fullNextSong._id,
              ),
              currentTime: 0,
              currentSongFromUserQueue: false,
              instrumentalMode: nextInstrumentalMode(
                get().instrumentalMode,
                fullNextSong,
              ),
              isInstrumentalLoading: false,
            });
            void completeAfterSwitch(fullNextSong);
            return;
          }

          if (queue.length === 0) {
            platform.onPlaybackIntent(false);
            set({ isPlaying: false });
            return;
          }

          let tempShufflePointer = shufflePointer;
          let tempShuffleHistory = [...shuffleHistory];
          let nextIndex = -1;

          if (isShuffle) {
            if (tempShuffleHistory.length === 0 && queue.length > 0) {
              tempShuffleHistory = shuffleQueue(queue.length);
              const currentPos = tempShuffleHistory.indexOf(currentIndex);
              if (currentPos !== -1) {
                [tempShuffleHistory[0], tempShuffleHistory[currentPos]] = [
                  tempShuffleHistory[currentPos],
                  tempShuffleHistory[0],
                ];
              }
              tempShufflePointer = 0;
            }
            let checkedCount = 0;
            let potentialPointer = tempShufflePointer;
            while (checkedCount < tempShuffleHistory.length) {
              potentialPointer++;
              if (potentialPointer >= tempShuffleHistory.length) {
                if (state.autoplayEnabled && !isOffline && state.currentSong) {
                  break;
                }
                if (repeatMode === "all") potentialPointer = 0;
                else break;
              }
              const potentialIndex = tempShuffleHistory[potentialPointer];
              if (!isOffline || isSongDownloaded(queue[potentialIndex]._id)) {
                nextIndex = potentialIndex;
                tempShufflePointer = potentialPointer;
                break;
              }
              checkedCount++;
            }
          } else {
            let potentialIndex = currentIndex;
            for (let i = 0; i < queue.length; i++) {
              potentialIndex = (potentialIndex + 1) % queue.length;
              if (!isOffline || isSongDownloaded(queue[potentialIndex]._id)) {
                nextIndex = potentialIndex;
                break;
              }
              if (potentialIndex === currentIndex) break;
            }
            if (nextIndex <= currentIndex && repeatMode !== "all")
              nextIndex = -1;
          }

          if (
            nextIndex >= 0 &&
            repeatMode === "all" &&
            state.autoplayEnabled &&
            !isOffline &&
            state.currentSong &&
            nextIndex <= currentIndex
          ) {
            await handleQueueEnd();
            return;
          }

          if (nextIndex === -1) {
            if (
              repeatMode === "all" &&
              !(state.autoplayEnabled && !isOffline && state.currentSong)
            ) {
              platform.notify(isOffline ? "No other downloaded songs." : "End of queue.");
              platform.onPlaybackIntent(false);
              set({
                isPlaying: false,
                currentSong: null,
                currentIndex: -1,
                currentTime: 0,
              });
            } else {
              await handleQueueEnd();
            }
            return;
          }

          const nextSong = queue[nextIndex];
          const fullNextSong = await songForSwitch(nextSong);

          if (!isSwitchable(fullNextSong)) {
            platform.notifyError("Cannot load audio for next song");
            return;
          }

          platform.onPlaybackIntent(true);
          set({
            currentSong: fullNextSong,
            seekVersion: seekVersionFor(fullNextSong),
            currentIndex: nextIndex,
            isPlaying: true,
            shuffleHistory: tempShuffleHistory,
            shufflePointer: tempShufflePointer,
            currentTime: 0,
            currentSongFromUserQueue: false,
            instrumentalMode: nextInstrumentalMode(
              get().instrumentalMode,
              fullNextSong,
            ),
            isInstrumentalLoading: false,
          });

          void completeAfterSwitch(fullNextSong);

          const afterState = get();
          if (
            afterState.isAutoplayActive &&
            afterState.currentIndex >= afterState.queue.length - 3
          ) {
            void get().appendAutoplayTracks();
          }
          }),

        playPrevious: () =>
          withSkipLock(async () => {
          platform.unlockAudio();
          const { currentTime } = get();
          if (currentTime > 3) {
            get().seekToTime(0);
            return;
          }

          if (get().repeatMode === "one") set({ repeatMode: "all" });
          const state = get();
          const {
            currentIndex,
            queue,
            shuffleHistory,
            shufflePointer,
            shuffleMode,
            repeatMode,
            playbackOrderIds,
            playbackPointer,
          } = state;
          const isShuffle = shuffleMode !== "off";
          const isOffline = platform.isOffline();
          const isSongDownloaded = platform.isSongDownloaded;

          if (playbackOrderIds && playbackPointer >= 0) {
            let prevPtr = playbackPointer - 1;
            if (prevPtr < 0) {
              if (repeatMode === "all") prevPtr = playbackOrderIds.length - 1;
              else {
                get().seekToTime(0);
                return;
              }
            }

            let checked = 0;
            let resolvedPtr = -1;
            let fullPrevSong: Song | null = null;
            let ptr = prevPtr;

            while (checked < playbackOrderIds.length) {
              const prevId = playbackOrderIds[ptr];
              if (!isOffline || isSongDownloaded(prevId)) {
                fullPrevSong = await resolveSongForPlayback(
                  prevId,
                  queue,
                  queue,
                  songForSwitch,
                );
                if (isSwitchable(fullPrevSong)) {
                  resolvedPtr = ptr;
                  break;
                }
              }
              ptr--;
              if (ptr < 0) {
                if (repeatMode === "all") ptr = playbackOrderIds.length - 1;
                else break;
              }
              checked++;
            }

            if (resolvedPtr === -1 || !fullPrevSong) {
              get().seekToTime(0);
              return;
            }

            const newQueue = mergeSongIntoQueueCache(queue, fullPrevSong);
            platform.onPlaybackIntent(true);
            set({
              currentSong: fullPrevSong,
              seekVersion: seekVersionFor(fullPrevSong),
              isPlaying: true,
              playbackPointer: resolvedPtr,
              queue: newQueue,
              currentIndex: newQueue.findIndex(
                (s) => s._id === fullPrevSong._id,
              ),
              currentTime: 0,
              currentSongFromUserQueue: false,
              instrumentalMode: nextInstrumentalMode(
                get().instrumentalMode,
                fullPrevSong,
              ),
              isInstrumentalLoading: false,
            });
            void completeAfterSwitch(fullPrevSong);
            return;
          }

          if (queue.length === 0) {
            platform.onPlaybackIntent(false);
            set({ isPlaying: false });
            return;
          }

          let tempShufflePointer = shufflePointer;
          let prevIndex = -1;

          if (isShuffle) {
            let checkedCount = 0;
            let potentialPointer = tempShufflePointer;
            while (checkedCount < shuffleHistory.length) {
              potentialPointer--;
              if (potentialPointer < 0) {
                if (repeatMode === "all")
                  potentialPointer = shuffleHistory.length - 1;
                else break;
              }
              const potentialIndex = shuffleHistory[potentialPointer];
              if (!isOffline || isSongDownloaded(queue[potentialIndex]._id)) {
                prevIndex = potentialIndex;
                tempShufflePointer = potentialPointer;
                break;
              }
              checkedCount++;
            }
          } else {
            let potentialIndex = currentIndex;
            for (let i = 0; i < queue.length; i++) {
              potentialIndex =
                (potentialIndex - 1 + queue.length) % queue.length;
              if (!isOffline || isSongDownloaded(queue[potentialIndex]._id)) {
                prevIndex = potentialIndex;
                break;
              }
              if (potentialIndex === currentIndex) break;
            }
            if (prevIndex >= currentIndex && repeatMode !== "all")
              prevIndex = -1;
          }

          if (prevIndex === -1) {
            platform.notify(
              isOffline ? "No previous downloaded songs." : "Start of queue.",
            );
            get().seekToTime(0);
            return;
          }

          const prevSong = queue[prevIndex];
          const fullPrevSong = await songForSwitch(prevSong);

          if (!isSwitchable(fullPrevSong)) {
            platform.notifyError("Cannot load audio for previous song");
            return;
          }

          platform.onPlaybackIntent(true);
          set({
            currentSong: fullPrevSong,
            seekVersion: seekVersionFor(fullPrevSong),
            currentIndex: prevIndex,
            isPlaying: true,
            shufflePointer: tempShufflePointer,
            currentTime: 0,
            currentSongFromUserQueue: false,
            instrumentalMode: nextInstrumentalMode(
              get().instrumentalMode,
              fullPrevSong,
            ),
            isInstrumentalLoading: false,
          });

          void completeAfterSwitch(fullPrevSong);
          }),

        setRepeatMode: (mode) => {
          if (get().isAutoplayActive && mode !== "off") return;
          set({ repeatMode: mode });
        },
        setSmartShuffleRepeatMode: (mode) =>
          set({ smartShuffleRepeatMode: mode }),
        setIsFullScreenPlayerOpen: (isOpen: boolean) =>
          set({ isFullScreenPlayerOpen: isOpen }),
        setMasterVolume: (volume) => set({ masterVolume: volume }),
        setCurrentTime: (time, isPlayerUpdate = false) => {
          if (!isPlayerUpdate)
            set((state) => ({
              currentTime: time,
              seekVersion: state.seekVersion + 1,
            }));
          else set({ currentTime: time });
          const state = get();
          const duration = state.duration || state.currentSong?.duration || 0;
          if (isPlayerUpdate && duration > 0 && duration - time <= AUTOPLAY_PREFETCH_BEFORE_END_SEC) {
            prefetchAutoplay();
          }
        },
        setDuration: (duration, originalDuration) =>
          set({
            duration,
            originalDuration:
              originalDuration !== undefined ? originalDuration : duration,
          }),
        setIsDesktopLyricsOpen: (isOpen: boolean) =>
          set({ isDesktopLyricsOpen: isOpen }),
        setIsMobileLyricsFullScreen: (isOpen: boolean) =>
          set({ isMobileLyricsFullScreen: isOpen }),
        seekToTime: (time: number) =>
          set((state) => ({
            currentTime: time,
            seekVersion: state.seekVersion + 1,
          })),
        setPlaybackContext: (context) => {
          const t = context
            ? normalizePlaybackContextType(context.type)
            : undefined;
          set({
            currentPlaybackContext:
              context && t
                ? {
                    type: t,
                    entityId: context.entityId,
                    entityTitle: context.entityTitle,
                    supportsSmartShuffle: context.supportsSmartShuffle,
                  }
                : null,
          });
        },
        removeFromQueue: (songId: string) => {
          set((state) => {
            const userQueueIndex = state.userQueue.findIndex(
              (song) => song._id === songId,
            );
            if (userQueueIndex !== -1) {
              const newUserQueue = state.userQueue.filter(
                (song) => song._id !== songId,
              );
              if (
                state.currentSong?._id === songId &&
                state.queue[state.currentIndex]?._id !== songId
              ) {
                queueMicrotask(() => void get().playNext());
              }
              return { userQueue: newUserQueue };
            }

            const songIndex = state.queue.findIndex(
              (song) => song._id === songId,
            );
            if (songIndex === -1) {
              if (state.currentSong?._id === songId) {
                queueMicrotask(() => void get().playNext());
              }
              return state;
            }
            const newQueue = state.queue.filter((song) => song._id !== songId);
            let newCurrentIndex = state.currentIndex;
            let newShuffleHistory = [...state.shuffleHistory];
            let newShufflePointer = state.shufflePointer;

            if (songIndex === state.currentIndex) {
              if (newQueue.length === 0) {
                platform.onPlaybackIntent(false);
                return {
                  queue: [],
                  currentSong: null,
                  currentIndex: -1,
                  isPlaying: false,
                  shuffleHistory: [],
                  shufflePointer: -1,
                };
              } else {
                if (state.shuffleMode !== "off") {
                  if (newShufflePointer < newShuffleHistory.length - 1)
                    newShufflePointer++;
                  else newShufflePointer = 0;
                  newCurrentIndex = newShuffleHistory[newShufflePointer];
                } else {
                  newCurrentIndex = Math.min(
                    newCurrentIndex,
                    newQueue.length - 1,
                  );
                }
              }
            } else if (songIndex < state.currentIndex) {
              newCurrentIndex = state.currentIndex - 1;
            }

            if (state.shuffleMode !== "off") {
              const removedIndex = newShuffleHistory.indexOf(songIndex);
              if (removedIndex !== -1) {
                newShuffleHistory.splice(removedIndex, 1);
                newShuffleHistory = newShuffleHistory.map((idx) =>
                  idx > songIndex ? idx - 1 : idx,
                );
                if (removedIndex < newShufflePointer) newShufflePointer--;
              }
            }
            return {
              queue: newQueue,
              currentIndex: newCurrentIndex,
              currentSong:
                newQueue.length > 0 ? newQueue[newCurrentIndex] : null,
              shuffleHistory: newShuffleHistory,
              shufflePointer: newShufflePointer,
            };
          });
        },
        moveSongInQueue: (fromIndex: number, toIndex: number) => {
          set((state) => {
            if (
              fromIndex < 0 ||
              fromIndex >= state.queue.length ||
              toIndex < 0 ||
              toIndex >= state.queue.length
            )
              return state;
            const newQueue = [...state.queue];
            const [movedSong] = newQueue.splice(fromIndex, 1);
            newQueue.splice(toIndex, 0, movedSong);
            let newCurrentIndex = state.currentIndex;
            let newShuffleHistory = [...state.shuffleHistory];
            const newShufflePointer = state.shufflePointer;

            if (state.currentIndex === fromIndex) newCurrentIndex = toIndex;
            else if (
              fromIndex < state.currentIndex &&
              toIndex >= state.currentIndex
            )
              newCurrentIndex = state.currentIndex - 1;
            else if (
              fromIndex > state.currentIndex &&
              toIndex <= state.currentIndex
            )
              newCurrentIndex = state.currentIndex + 1;

            if (state.shuffleMode !== "off") {
              const fromShuffleIndex = newShuffleHistory.indexOf(fromIndex);
              if (fromShuffleIndex !== -1) {
                newShuffleHistory[fromShuffleIndex] = toIndex;
                newShuffleHistory = newShuffleHistory.map((idx) => {
                  if (fromIndex < toIndex) {
                    if (idx > fromIndex && idx <= toIndex) return idx - 1;
                  } else {
                    if (idx >= toIndex && idx < fromIndex) return idx + 1;
                  }
                  return idx;
                });
              }
            }
            return {
              queue: newQueue,
              currentIndex: newCurrentIndex,
              shuffleHistory: newShuffleHistory,
              shufflePointer: newShufflePointer,
            };
          });
        },
        clearQueue: () => {
          platform.onPlaybackIntent(false);
          set({
            queue: [],
            userQueue: [],
            currentSong: null,
            currentIndex: -1,
            isPlaying: false,
            shuffleHistory: [],
            shufflePointer: -1,
            contextSourceSongIds: [],
            smartShuffleTrackIds: [],
            playbackOrderIds: null,
            playbackPointer: -1,
            currentSongFromUserQueue: false,
            isAutoplayActive: false,
            autoplayPlayedIds: [],
            autoplaySourceContext: null,
          });
        },
        addToQueue: (song: Song) =>
          set((state) => ({ queue: [...state.queue, song] })),
        addSongsToQueue: (songs: Song[]) =>
          set((state) => ({ queue: [...state.queue, ...songs] })),
        addToQueueNext: (song: Song) => {
          const state = get();

          if (state.currentSong?._id === song._id) {
            return "already-playing";
          }

          if (state.userQueue.some((s) => s._id === song._id)) {
            return "already-in-queue";
          }

          if (state.queue.length === 0 && state.currentIndex === -1) {
            void get().playAlbum([song]);
            return "started";
          }

          set((s) => ({ userQueue: [...s.userQueue, song] }));
          return "added";
        },
        moveSongInUserQueue: (fromIndex: number, toIndex: number) => {
          set((state) => {
            if (
              fromIndex < 0 ||
              fromIndex >= state.userQueue.length ||
              toIndex < 0 ||
              toIndex >= state.userQueue.length
            )
              return state;
            const newUserQueue = [...state.userQueue];
            const [movedSong] = newUserQueue.splice(fromIndex, 1);
            newUserQueue.splice(toIndex, 0, movedSong);
            return { userQueue: newUserQueue };
          });
        },
        clearUserQueue: () => set({ userQueue: [] }),
        promoteUpcomingToUserQueue: (songId: string, userIndex: number) => {
          set((state) => {
            const song =
              state.queue.find((s) => s._id === songId) ??
              state.userQueue.find((s) => s._id === songId);
            if (!song) return state;

            const without = state.userQueue.filter((s) => s._id !== songId);
            const clampedIndex = Math.max(
              0,
              Math.min(userIndex, without.length),
            );
            const newUserQueue = [...without];
            newUserQueue.splice(clampedIndex, 0, song);
            return { userQueue: newUserQueue };
          });
        },
        demoteUserQueueToUpcoming: (songId: string, beforeSongId: string) => {
          set((state) => {
            const song = state.userQueue.find((s) => s._id === songId);
            if (!song) return state;

            const newUserQueue = state.userQueue.filter(
              (s) => s._id !== songId,
            );
            const newQueue = [...state.queue];
            let newCurrentIndex = state.currentIndex;
            let newShuffleHistory = [...state.shuffleHistory];

            const beforeIndex = newQueue.findIndex(
              (s) => s._id === beforeSongId,
            );
            if (beforeIndex === -1) {
              return { userQueue: newUserQueue };
            }

            const fromIndex = newQueue.findIndex((s) => s._id === songId);

            if (fromIndex === -1) {
              newQueue.splice(beforeIndex, 0, song);
              const insertedIndex = beforeIndex;
              if (insertedIndex <= state.currentIndex) {
                newCurrentIndex = state.currentIndex + 1;
              }
              if (state.shuffleMode !== "off") {
                newShuffleHistory = newShuffleHistory.map((idx) =>
                  idx >= insertedIndex ? idx + 1 : idx,
                );
                const beforeShufflePos = newShuffleHistory.indexOf(
                  beforeIndex + 1,
                );
                if (beforeShufflePos !== -1) {
                  newShuffleHistory.splice(beforeShufflePos, 0, insertedIndex);
                } else {
                  newShuffleHistory.push(insertedIndex);
                }
              }
            } else if (state.shuffleMode !== "off") {
              const fromShuffleIndex = newShuffleHistory.indexOf(fromIndex);
              const beforeShuffleIndex = newShuffleHistory.indexOf(beforeIndex);
              if (fromShuffleIndex !== -1 && beforeShuffleIndex !== -1) {
                const [movedQueueIndex] = newShuffleHistory.splice(
                  fromShuffleIndex,
                  1,
                );
                const insertAt =
                  fromShuffleIndex < beforeShuffleIndex
                    ? beforeShuffleIndex - 1
                    : beforeShuffleIndex;
                newShuffleHistory.splice(insertAt, 0, movedQueueIndex);
              }
            } else {
              const [moved] = newQueue.splice(fromIndex, 1);
              let targetIndex = beforeIndex;
              if (fromIndex < beforeIndex) targetIndex = beforeIndex - 1;
              newQueue.splice(targetIndex, 0, moved);

              if (state.currentIndex === fromIndex) {
                newCurrentIndex = targetIndex;
              } else if (
                fromIndex < state.currentIndex &&
                targetIndex >= state.currentIndex
              ) {
                newCurrentIndex = state.currentIndex - 1;
              } else if (
                fromIndex > state.currentIndex &&
                targetIndex <= state.currentIndex
              ) {
                newCurrentIndex = state.currentIndex + 1;
              }
            }

            return {
              userQueue: newUserQueue,
              queue: newQueue,
              currentIndex: newCurrentIndex,
              shuffleHistory: newShuffleHistory,
            };
          });
        },
        getNextSongsInShuffle: (count = 10) => {
          const state = get();
          if (state.queue.length === 0) return [];
          const {
            repeatMode,
            currentIndex,
            queue,
            shuffleHistory,
            shufflePointer,
          } = state;
          const isShuffle = state.shuffleMode !== "off";

          if (repeatMode === "one")
            return [queue[currentIndex]].filter(Boolean);

          if (!isShuffle) {
            if (repeatMode === "all") {
              const nextSongs: Song[] = [];
              for (let i = 0; i < count; i++) {
                const index = (currentIndex + 1 + i) % queue.length;
                nextSongs.push(queue[index]);
              }
              return nextSongs;
            } else {
              return queue.slice(currentIndex + 1, currentIndex + 1 + count);
            }
          }

          const nextSongs: Song[] = [];
          const usedSongIds = new Set<string>();

          if (repeatMode === "all") {
            let currentPointer = shufflePointer;
            let attempts = 0;
            const maxAttempts = shuffleHistory.length * 2;
            while (nextSongs.length < count && attempts < maxAttempts) {
              currentPointer = (currentPointer + 1) % shuffleHistory.length;
              const songIndex = shuffleHistory[currentPointer];
              if (songIndex < queue.length) {
                const song = queue[songIndex];
                if (!usedSongIds.has(song._id)) {
                  nextSongs.push(song);
                  usedSongIds.add(song._id);
                }
              }
              attempts++;
            }
          } else {
            let currentPointer = shufflePointer;
            let attempts = 0;
            const maxAttempts = shuffleHistory.length;
            while (
              nextSongs.length < count &&
              nextSongs.length < queue.length - 1 &&
              attempts < maxAttempts
            ) {
              currentPointer = (currentPointer + 1) % shuffleHistory.length;
              const songIndex = shuffleHistory[currentPointer];
              if (songIndex < queue.length) {
                const song = queue[songIndex];
                if (!usedSongIds.has(song._id)) {
                  nextSongs.push(song);
                  usedSongIds.add(song._id);
                }
              }
              attempts++;
            }
          }
          return nextSongs;
        },
      };
  };
}

/** Persisted subset of the state (the web's keys, unchanged). */
export const partializePlayerState = (state: PlayerStore) => ({
  currentSong: state.currentSong
    ? stripLyricsForPersistence(state.currentSong)
    : null,
  isPlaying: state.isPlaying,
  queue: state.queue.map(stripLyricsForPersistence),
  userQueue: state.userQueue.map(stripLyricsForPersistence),
  currentIndex: state.currentIndex,
  repeatMode: state.repeatMode,
  shuffleMode: state.shuffleMode,
  smartShuffleRepeatMode: state.smartShuffleRepeatMode,
  autoplayEnabled: state.autoplayEnabled,
  isShuffle: state.isShuffle,
  shuffleHistory: state.shuffleHistory,
  shufflePointer: state.shufflePointer,
  masterVolume: state.masterVolume,
});
