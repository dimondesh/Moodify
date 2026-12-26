/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * One playback session across a user's devices (like Spotify Connect), the
 * device side; the server is backend/src/lib/connect/connectHub.js.
 *
 * Only the active device makes sound. It publishes its player state. Every
 * other device is "remote": its player store mirrors that state, its own audio
 * stays silent (the players check `remote`), and the store's actions are sent
 * to the active device, which runs the same action on its own store. The UI
 * therefore needs no changes to control another device.
 *
 * Nobody active: every device holds the last state, paused, and the first one
 * to play takes the session. No connection: the device plays on its own.
 * Selfcheck: node packages/shared/src/player/connect.selfcheck.mjs
 */
import type { Song } from "../types";
import type { PlayerStore } from "./playerStore";
import {
  readEntityShufflePref,
  writeEntityShufflePref,
  type EntityType,
} from "../lib/entityShufflePrefs";
import type { EqualizerPreset, NormalizationMode, ReverbRoomSize } from "../lib/audioEffects";
import { resolvePlaybackRate, type PlaybackRatePreset } from "../lib/playbackRate";
import { getStorage } from "../storage";

export interface ConnectDevice {
  id: string;
  name: string;
  type: "computer" | "phone" | "tablet";
  /** False on phones: their volume is the hardware buttons'. */
  supportsVolume: boolean;
  /** Equalizer, reverb, normalization. False in Safari: it plays without them. */
  supportsEffects: boolean;
  /** False for a browser page that may not start sound before a click on it. */
  canPlay: boolean;
}

export interface ConnectState {
  deviceId: string;
  devices: ConnectDevice[];
  activeDeviceId: string | null;
  /** Another device plays: this one shows and controls it, silently. */
  remote: boolean;
  /** Volume of the active device while remote. */
  volume: number;
}

export const initialConnectState: ConnectState = {
  deviceId: "",
  devices: [],
  activeDeviceId: null,
  remote: false,
  volume: 100,
};

export const selectActiveDevice = (s: ConnectState) =>
  s.devices.find((d) => d.id === s.activeDeviceId) ?? null;

/** The device being controlled from here, null when playback is local. */
export const selectRemoteDevice = (s: ConnectState) =>
  s.remote ? selectActiveDevice(s) : null;

/** Devices playback can move to from here. */
export const otherDevices = (devices: ConnectDevice[], currentId?: string, ownId?: string) =>
  devices.filter((d) => d.id !== currentId && (d.canPlay || d.id === ownId));

interface Store<T> {
  getState: () => T;
  setState: (partial: Partial<T>) => void;
  subscribe: (listener: (state: T, prev: T) => void) => () => void;
}

/** The part of a socket.io client used here. */
export interface ConnectSocket {
  connected: boolean;
  on: (event: string, listener: (...args: any[]) => void) => unknown;
  emit: (event: string, ...args: any[]) => unknown;
}

/**
 * Every device has its own sound settings. While another one plays, its
 * settings are shown and changed here instead; this device's come back when it
 * stops being remote.
 */
interface Sound {
  playbackRateEnabled: boolean;
  playbackRatePreset: PlaybackRatePreset;
  playbackRate: number;
  reverbEnabled: boolean;
  reverbMix: number;
  reverbRoomSize: ReverbRoomSize;
  equalizerEnabled: boolean;
  equalizerGains: EqualizerPreset["gains"];
  activePresetName: string;
  normalizationMode: NormalizationMode;
}

/** The part of the apps' audio settings store used here. */
export interface SoundSettings extends Sound {
  setPlaybackRateEnabled: (enabled: boolean) => void;
  setPlaybackRatePreset: (preset: PlaybackRatePreset) => void;
  setPlaybackRate: (rate: number) => void;
  setReverbEnabled: (enabled: boolean) => void;
  setReverbMix: (mix: number) => void;
  setReverbRoomSize: (size: ReverbRoomSize) => unknown;
  setEqualizerEnabled: (enabled: boolean) => void;
  applyPreset: (preset: EqualizerPreset) => void;
  setNormalizationMode: (mode: NormalizationMode) => void;
}

export interface ConnectOptions {
  player: Store<PlayerStore>;
  connect: Store<ConnectState>;
  socket: ConnectSocket;
  device: ConnectDevice;
  settings: Pick<Store<SoundSettings>, "getState" | "subscribe">;
  isSignedIn: () => boolean;
  /** The other device did not answer. */
  onUnreachable: () => void;
  /** In a Jam everything plays at normal speed, whatever is set (./jam). */
  normalSpeed?: () => boolean;
  /** The server knows this device (after every connection). */
  onRegistered?: () => void;
}

/** Everything another device needs to show the player or take it over. */
export const STATE_KEYS = [
  "currentSong",
  "queue",
  "userQueue",
  "currentIndex",
  "repeatMode",
  "isShuffle",
  "shuffleMode",
  "smartShuffleRepeatMode",
  "shuffleHistory",
  "shufflePointer",
  "contextSourceSongIds",
  "smartShuffleTrackIds",
  "playbackOrderIds",
  "playbackPointer",
  "currentSongFromUserQueue",
  "autoplayEnabled",
  "isAutoplayActive",
  "autoplayPlayedIds",
  "autoplaySourceContext",
  "currentPlaybackContext",
  "instrumentalMode",
  "isInstrumentalLoading",
  "duration",
  "originalDuration",
  "masterVolume",
] as const satisfies readonly (keyof PlayerStore)[];

export type SessionState = Partial<Pick<PlayerStore, (typeof STATE_KEYS)[number]>> & {
  isPlaying: boolean;
  position: number;
  rate: number;
  sound?: Sound;
};

interface Session {
  activeDeviceId: string | null;
  devices: ConnectDevice[];
  state?: SessionState | null;
}

const PUBLISH_DELAY_MS = 30;
const TICK_MS = 500;
/** Publish the position when the others' estimate is this far off (buffering). */
const MAX_DRIFT_SEC = 1.5;
/** A short connection drop does not end the remote view. */
const DISCONNECT_GRACE_MS = 8000;
const COMMAND_TIMEOUT_MS = 5000;
/** No other song by then: the skip changed nothing (end of the queue). */
const SKIP_SHOWN_MS = 1500;
const SLIDER_SEND_MS = 100;
/** The active device's echo must not move a slider that is being dragged. */
const SLIDER_HOLD_MS = 1000;
/** Played here without a connection: the server's state is the older one. */
const LOCAL_NEWER_KEY = "moodify-connect-local-newer";
/**
 * This device's sound settings while its (saved) settings store shows another
 * device's: the app may be closed meanwhile.
 */
const OWN_SOUND_KEY = "moodify-connect-own-sound";

/** Songs travel without lyrics, genres and moods; devices fetch lyrics themselves. */
const slimSong = (song: Song): Song => {
  const rest = { ...song };
  delete rest.lyrics;
  delete rest.genres;
  delete rest.moods;
  delete rest.canvasUrl;
  delete rest.lyricsMatch;
  rest.artist = Array.isArray(song.artist)
    ? song.artist.map((a) =>
        a && typeof a === "object" ? ({ _id: a._id, name: a.name } as typeof a) : a,
      )
    : song.artist;
  return rest;
};

const isSong = (value: any): value is Song =>
  Boolean(value) && typeof value === "object" && "_id" in value && "title" in value;

export const slim = (value: unknown): unknown => {
  if (Array.isArray(value)) return value.map((v) => (isSong(v) ? slimSong(v) : v));
  return isSong(value) ? slimSong(value) : value;
};

/**
 * What "changed" means per field. Song lists by their ids: fetching a song's
 * data makes a new queue array on every track change, which is no news.
 */
const fingerprint = (key: string, value: unknown): unknown => {
  if (key === "queue" || key === "userQueue") {
    return (value as Song[]).map((s) => s._id).join(",");
  }
  if (key === "currentSong" && value) {
    const s = value as Song;
    return [s._id, s.audioUrl, s.instrumentalAudioUrl, s.albumTitle].join("|");
  }
  return value;
};

/** Same result on both sides, so shown here at once and sent after. */
export const OPTIMISTIC = [
  "setRepeatMode",
  "setSmartShuffleRepeatMode",
  "setAutoplayEnabled",
  "seekToTime",
  "addToQueue",
  "addSongsToQueue",
  "moveSongInQueue",
  "moveSongInUserQueue",
  "clearUserQueue",
  "promoteUpcomingToUserQueue",
  "demoteUserQueueToUpcoming",
] as const;

/** Depend on the active device (randomness, requests): shown once it answers. */
export const FORWARDED = [
  "setCurrentSong",
  "toggleInstrumental",
  "removeFromQueue",
  "clearQueue",
] as const;

/** For the local audio, or to fill an empty player: nothing to do meanwhile. */
const LOCAL_ONLY = [
  "initializeQueue",
  "setDuration",
  "setInstrumentalMode",
  "prefetchAutoplay",
  "appendAutoplayTracks",
] as const;

export function createConnect(options: ConnectOptions) {
  const { player, connect, socket, device, settings } = options;
  const me = device.id;
  connect.setState({ deviceId: me });

  /** The store's own actions, before the ones below replace them. */
  const local = { ...player.getState() };

  /** Set while this module writes to the player: not a user's change. */
  let applying = false;
  let registered = false;
  /** This run of the app was the active device (kept over a connection drop). */
  let wasActive = false;
  let lastSent = new Map<string, unknown>();
  let sentPosition = { position: 0, at: 0, isPlaying: false, rate: 1 };
  let publishTimer: ReturnType<typeof setTimeout> | null = null;
  let dropTimer: ReturnType<typeof setTimeout> | null = null;
  /** Position of the remote device, advanced locally between its updates. */
  let anchor = { position: 0, at: 0, rate: 1 };
  /** Where the next source should start, after taking playback over. */
  let resume: { songId: string; position: number } | null = null;
  let volumeTimer: ReturnType<typeof setTimeout> | null = null;
  let volumeSetAt = 0;
  let soundTimer: ReturnType<typeof setTimeout> | null = null;
  let soundSetAt = 0;
  /** Set while the other device's sound is copied here: not a user's change. */
  let copyingSound = false;
  /** This device's sound settings while another device's are shown. */
  let ownSound: Sound | null = null;

  const isRemote = () => connect.getState().remote && options.isSignedIn();
  const isActive = () => connect.getState().activeDeviceId === me;

  const write = (fn: () => void) => {
    const outer = applying;
    applying = true;
    try {
      fn();
    } finally {
      applying = outer;
    }
  };

  const setLocalNewer = (newer: boolean) => {
    if (newer) getStorage()?.setItem(LOCAL_NEWER_KEY, "1");
    else getStorage()?.removeItem(LOCAL_NEWER_KEY);
  };
  const isLocalNewer = () => getStorage()?.getItem(LOCAL_NEWER_KEY) === "1";

  // --- Sound settings ---

  const getSound = (): Sound => {
    const s = settings.getState();
    return {
      playbackRateEnabled: s.playbackRateEnabled,
      playbackRatePreset: s.playbackRatePreset,
      playbackRate: s.playbackRate,
      reverbEnabled: s.reverbEnabled,
      reverbMix: s.reverbMix,
      reverbRoomSize: s.reverbRoomSize,
      equalizerEnabled: s.equalizerEnabled,
      equalizerGains: s.equalizerGains,
      activePresetName: s.activePresetName,
      normalizationMode: s.normalizationMode,
    };
  };

  const getRate = () => {
    if (options.normalSpeed?.()) return 1;
    const s = settings.getState();
    return resolvePlaybackRate(s.playbackRateEnabled, s.playbackRatePreset, s.playbackRate);
  };

  /** Through the store's setters: on the web they also update the audio graph. */
  const setSound = (sound: Sound) => {
    const s = settings.getState();
    if (sound.playbackRateEnabled !== s.playbackRateEnabled) {
      s.setPlaybackRateEnabled(sound.playbackRateEnabled);
    }
    if (sound.playbackRatePreset !== "custom") {
      if (sound.playbackRatePreset !== s.playbackRatePreset) {
        s.setPlaybackRatePreset(sound.playbackRatePreset);
      }
    } else if (s.playbackRatePreset !== "custom" || sound.playbackRate !== s.playbackRate) {
      s.setPlaybackRate(sound.playbackRate);
    }
    if (sound.reverbEnabled !== s.reverbEnabled) s.setReverbEnabled(sound.reverbEnabled);
    if (sound.reverbMix !== s.reverbMix) s.setReverbMix(sound.reverbMix);
    if (sound.reverbRoomSize !== s.reverbRoomSize) void s.setReverbRoomSize(sound.reverbRoomSize);
    // Missing in a session saved before these were shared.
    if (sound.normalizationMode && sound.normalizationMode !== s.normalizationMode) {
      s.setNormalizationMode(sound.normalizationMode);
    }
    const gains = sound.equalizerGains;
    if (!gains) return;
    if (
      sound.activePresetName !== s.activePresetName ||
      Object.keys(gains).some((freq) => gains[freq] !== s.equalizerGains[freq])
    ) {
      s.applyPreset({ name: sound.activePresetName, gains });
    }
    if (sound.equalizerEnabled !== s.equalizerEnabled) {
      s.setEqualizerEnabled(sound.equalizerEnabled);
    }
  };

  const copySound = (sound: Sound) => {
    copyingSound = true;
    try {
      setSound(sound);
    } finally {
      copyingSound = false;
    }
  };

  /** Call before the active device changes. */
  const forgetSoundChange = () => {
    // A change on its way was for the device that played until now.
    if (soundTimer) clearTimeout(soundTimer);
    soundTimer = null;
    soundSetAt = 0;
  };

  const showSound = (sound: Sound) => {
    ownSound ??= getSound();
    // Every time: browser tabs share the storage, another one may have cleared it.
    getStorage()?.setItem(OWN_SOUND_KEY, JSON.stringify(ownSound));
    copySound(sound);
  };

  const restoreSound = () => {
    if (!ownSound) return;
    forgetSoundChange();
    copySound(ownSound);
    ownSound = null;
    getStorage()?.removeItem(OWN_SOUND_KEY);
  };

  // Closed while it showed another device's settings.
  try {
    ownSound = JSON.parse(getStorage()?.getItem(OWN_SOUND_KEY) ?? "null");
  } catch {
    /* not readable: the shown settings stay */
  }
  restoreSound();

  // --- Active device: publish the player ---

  const buildPatch = (): SessionState => {
    const s = player.getState();
    const patch: Record<string, unknown> = {};
    for (const key of STATE_KEYS) {
      const print = fingerprint(key, s[key]);
      if (lastSent.has(key) && lastSent.get(key) === print) continue;
      lastSent.set(key, print);
      patch[key] = slim(s[key]);
    }
    const sound = getSound();
    const soundPrint = JSON.stringify(sound);
    if (lastSent.get("sound") !== soundPrint) {
      lastSent.set("sound", soundPrint);
      patch.sound = sound;
    }
    const rate = getRate();
    sentPosition = {
      position: s.currentTime,
      at: Date.now(),
      isPlaying: s.isPlaying,
      rate,
    };
    return {
      ...(patch as Partial<SessionState>),
      isPlaying: s.isPlaying,
      position: s.currentTime,
      rate,
    };
  };

  const fullState = () => {
    lastSent = new Map();
    return buildPatch();
  };

  const cancelPublish = () => {
    if (publishTimer) clearTimeout(publishTimer);
    publishTimer = null;
  };

  const publishSoon = () => {
    publishTimer ??= setTimeout(() => {
      publishTimer = null;
      if (registered && isActive() && options.isSignedIn()) {
        socket.emit("connect:state", buildPatch());
      }
    }, PUBLISH_DELAY_MS);
  };

  const publishAll = () => {
    lastSent = new Map();
    publishSoon();
  };

  const drifted = (position: number) => {
    const { at, isPlaying, rate } = sentPosition;
    const expected =
      sentPosition.position + (isPlaying ? ((Date.now() - at) / 1000) * rate : 0);
    return Math.abs(position - expected) > MAX_DRIFT_SEC;
  };

  const claim = () => {
    wasActive = true;
    setLocalNewer(false);
    connect.setState({ activeDeviceId: me, remote: false });
    cancelPublish();
    socket.emit("connect:claim", fullState());
  };

  // --- Other devices: mirror it ---

  const estimate = () => {
    const position =
      anchor.position + ((Date.now() - anchor.at) / 1000) * anchor.rate;
    const { duration } = player.getState();
    return duration > 0 ? Math.min(position, duration) : position;
  };

  const setAnchor = (position: number, rate = anchor.rate) => {
    anchor = { position, at: Date.now(), rate };
  };

  /** Copies the session into the player. */
  const apply = (state: Partial<SessionState>, isPlaying: boolean) => {
    const before = player.getState();
    const patch: Record<string, unknown> = { isPlaying };
    for (const key of STATE_KEYS) {
      if (key in state && key !== "masterVolume") patch[key] = state[key];
    }
    const song = state.currentSong;
    const songChanged = "currentSong" in state && song?._id !== before.currentSong?._id;
    // The lyrics fetched here stay.
    if (song && !songChanged) patch.currentSong = { ...before.currentSong, ...song };
    if (typeof state.position === "number") {
      patch.currentTime = state.position;
      setAnchor(state.position, state.rate ?? 1);
    }
    if (typeof state.masterVolume === "number" && Date.now() - volumeSetAt > SLIDER_HOLD_MS) {
      connect.setState({ volume: state.masterVolume });
    }
    if (state.sound && Date.now() - soundSetAt > SLIDER_HOLD_MS) showSound(state.sound);

    // The entity pages read the shuffle mode from the saved preferences.
    const context = state.currentPlaybackContext ?? before.currentPlaybackContext;
    const mode = state.shuffleMode;
    if (mode && context?.entityId && context.type !== "song") {
      const type = context.type as EntityType;
      if (readEntityShufflePref(type, context.entityId, true) !== mode) {
        writeEntityShufflePref(type, context.entityId, mode);
        patch.entityShufflePrefsRevision = before.entityShufflePrefsRevision + 1;
      }
    }

    write(() => player.setState(patch as Partial<PlayerStore>));
    if (songChanged && song) void player.getState().hydrateCurrentSong();
  };

  /**
   * Copies the session into the player and lets the local audio follow it, with
   * this device's own sound settings.
   */
  const adopt = (state: SessionState, isPlaying: boolean) => {
    apply({ ...state, sound: undefined, isInstrumentalLoading: false }, isPlaying);
    const s = player.getState();
    resume = s.currentSong
      ? { songId: s.currentSong._id, position: s.currentTime }
      : null;
    write(() => player.setState({ seekVersion: s.seekVersion + 1 }));
    setLocalNewer(false);
  };

  const cancelDrop = () => {
    if (dropTimer) clearTimeout(dropTimer);
    dropTimer = null;
  };

  const onSession = (session: Session, registering = false) => {
    const before = connect.getState();
    const { activeDeviceId, devices, state } = session;
    cancelDrop();

    if (activeDeviceId && activeDeviceId !== me) {
      // Silent first, then the other device's state.
      wasActive = false;
      cancelPublish();
      setLocalNewer(false);
      if (before.activeDeviceId !== activeDeviceId) forgetSoundChange();
      connect.setState({ devices, activeDeviceId, remote: true });
      if (state) apply(state, state.isPlaying);
      else if (!before.remote) write(() => player.setState({ isPlaying: false }));
      return;
    }

    restoreSound();
    const playingHere = !before.remote && player.getState().isPlaying;

    if (activeDeviceId === me) {
      const mine = wasActive || playingHere;
      if (state && !mine) {
        // Moved here, or this page was reloaded (then: paused, as a browser
        // would not let it play anyway).
        adopt(state, registering ? false : state.isPlaying);
      }
      wasActive = true;
      connect.setState({ devices, activeDeviceId, remote: false });
      if (registering || state || before.activeDeviceId !== me) publishAll();
      return;
    }

    // Nobody plays.
    if (playingHere) {
      connect.setState({ devices });
      claim();
      return;
    }
    const keepLocal = registering ? isLocalNewer() : before.activeDeviceId === me;
    if (state && !keepLocal) adopt(state, false);
    else if (before.remote) write(() => player.setState({ isPlaying: false }));
    wasActive = false;
    connect.setState({ devices, activeDeviceId: null, remote: false });
  };

  const register = () => {
    socket.emit("connect:register", device, (session: Session | null) => {
      if (!session) return;
      registered = true;
      onSession(session, true);
      for (const deliver of pending) deliver();
      options.onRegistered?.();
    });
  };

  const dropRemote = () => {
    cancelDrop();
    restoreSound();
    // Paused before `remote` goes off, or the local audio would start.
    if (connect.getState().remote) write(() => player.setState({ isPlaying: false }));
    connect.setState({ devices: [], activeDeviceId: null, remote: false });
  };

  // --- Commands ---

  /** Runs a command from another device (or one that found nobody to run it). */
  const execute = (action: string, args: any[]) => {
    const s = player.getState();
    switch (action) {
      case "setPlaying":
        if (s.isPlaying !== Boolean(args[0])) s.togglePlay();
        return;
      case "setSound":
        setSound(args[0]);
        return;
      case "setMasterVolume":
        if (device.supportsVolume) s.setMasterVolume(Number(args[0]) || 0);
        return;
      case "playPrevious":
        // "Previous" restarts the song after 3 s: decided by what the user saw.
        write(() => player.setState({ currentTime: Number(args[0]) || 0 }));
        void s.playPrevious();
        return;
      case "playAlbum": {
        const [songs, index, context, shuffle] = args;
        if (shuffle) writeEntityShufflePref(shuffle.type, shuffle.id, shuffle.mode);
        void s.playAlbum(songs, index, context);
        return;
      }
      case "applyShuffleMode": {
        const context = s.currentPlaybackContext;
        if (context?.entityId && context.type !== "song") {
          writeEntityShufflePref(context.type as EntityType, context.entityId, args[0]);
          player.setState({
            entityShufflePrefsRevision: s.entityShufflePrefsRevision + 1,
          });
        }
        s.applyShuffleMode(args[0]);
        return;
      }
      case "setOrder":
        player.setState({
          ...(args[0]?.shuffleHistory && { shuffleHistory: args[0].shuffleHistory }),
          ...(args[0]?.playbackOrderIds && { playbackOrderIds: args[0].playbackOrderIds }),
        });
        return;
      default:
        if (([...OPTIMISTIC, ...FORWARDED, "playNext", "addToQueueNext"] as string[]).includes(action)) {
          void (s as any)[action](...args);
        }
    }
  };

  /** Commands without an answer yet: sent (again) once the connection is back. */
  const pending = new Set<() => void>();

  const send = (action: string, args: any[] = []): Promise<void> =>
    new Promise((resolve) => {
      let done = false;
      const finish = (result: { ok: boolean; gone?: boolean } | null) => {
        if (done) return;
        done = true;
        pending.delete(deliver);
        clearTimeout(timer);
        if (result?.gone) {
          // The other device is gone and the session was released: do it here.
          if (!isRemote()) execute(action, args);
        } else if (!result?.ok) {
          options.onUnreachable();
          // What was shown ahead of the answer may be wrong now.
          if (socket.connected) register();
        }
        resolve();
      };
      const deliver = () => {
        socket.emit("connect:command", { action, args: args.map(slim) }, finish);
      };
      const timer = setTimeout(() => finish(null), COMMAND_TIMEOUT_MS);
      // A phone woken up by its lock screen buttons connects again first.
      pending.add(deliver);
      if (socket.connected && registered) deliver();
    });

  /** Done when the new song shows, as a local skip (the mobile carousel waits for it). */
  const skip = async (action: string, args: any[] = []) => {
    const songId = player.getState().currentSong?._id;
    await send(action, args);
    if (player.getState().currentSong?._id !== songId) return;
    await new Promise<void>((resolve) => {
      const finish = () => {
        clearTimeout(timer);
        unsubscribe();
        resolve();
      };
      const timer = setTimeout(finish, SKIP_SHOWN_MS);
      const unsubscribe = player.subscribe((s) => {
        if (s.currentSong?._id !== songId) finish();
      });
    });
  };

  /** Wraps a store action: `remote` runs instead of it while controlling another device. */
  const route = (name: keyof PlayerStore, remote: (...args: any[]) => unknown) => {
    const original = local[name] as (...args: any[]) => unknown;
    player.setState({
      [name]: (...args: any[]) => (isRemote() ? remote(...args) : original(...args)),
    } as Partial<PlayerStore>);
  };
  const runLocal = (name: keyof PlayerStore, args: any[]) => {
    let result: unknown;
    write(() => {
      result = (local[name] as (...args: any[]) => unknown)(...args);
    });
    return result;
  };

  for (const name of OPTIMISTIC) {
    route(name, (...args) => {
      runLocal(name, args);
      if (name === "seekToTime") setAnchor(args[0]);
      void send(name, args);
    });
  }
  for (const name of FORWARDED) route(name, (...args) => send(name, args));
  route("playNext", () => skip("playNext"));
  for (const name of LOCAL_ONLY) route(name, () => undefined);
  route("togglePlay", () => {
    const { isPlaying, currentSong, currentTime } = player.getState();
    if (!currentSong) return;
    setAnchor(currentTime);
    write(() => player.setState({ isPlaying: !isPlaying }));
    void send("setPlaying", [!isPlaying]);
  });
  route("setCurrentTime", (time: number, isPlayerUpdate?: boolean) => {
    if (!isPlayerUpdate) player.getState().seekToTime(time);
  });
  route("playPrevious", () => skip("playPrevious", [player.getState().currentTime]));
  route("playAlbum", (songs, index, context) => {
    const type = context?.type === "album" || context?.type === "artist" ? context.type : "playlist";
    // The active device reads its own saved shuffle mode: pass this one's.
    const shuffle = context?.entityId && {
      type,
      id: context.entityId,
      mode: readEntityShufflePref(type, context.entityId, Boolean(context.supportsSmartShuffle)),
    };
    return send("playAlbum", [songs, index, context, shuffle || null]);
  });
  route("applyShuffleMode", (mode) => send("applyShuffleMode", [mode]));
  route("addToQueueNext", (song: Song) => {
    const { queue, currentIndex } = player.getState();
    // Nothing to queue after: it starts playing (through playAlbum above).
    const starts = queue.length === 0 && currentIndex === -1;
    const result = runLocal("addToQueueNext", [song]);
    if (!starts && result === "added") void send("addToQueueNext", [song]);
    return result;
  });
  route("setMasterVolume", (volume: number) => {
    volumeSetAt = Date.now();
    connect.setState({ volume });
    volumeTimer ??= setTimeout(() => {
      volumeTimer = null;
      if (isRemote()) void send("setMasterVolume", [connect.getState().volume]);
    }, SLIDER_SEND_MS);
  });

  // --- Wiring ---

  player.subscribe((s, prev) => {
    if (applying || !options.isSignedIn()) return;
    if (isRemote()) {
      // The queue screens write a new order straight into the store. With a new
      // queue or song it is a local action that finished late: not for sending.
      if (s.queue !== prev.queue || s.currentSong !== prev.currentSong) return;
      const order = {
        ...(s.shuffleHistory !== prev.shuffleHistory && { shuffleHistory: s.shuffleHistory }),
        ...(s.playbackOrderIds !== prev.playbackOrderIds && { playbackOrderIds: s.playbackOrderIds }),
      };
      if (Object.keys(order).length > 0) void send("setOrder", [order]);
      return;
    }
    if (s.isPlaying && !registered) {
      if (!prev.isPlaying) setLocalNewer(true);
      return;
    }
    if (isActive()) {
      if (
        s.isPlaying !== prev.isPlaying ||
        s.seekVersion !== prev.seekVersion ||
        STATE_KEYS.some((key) => s[key] !== prev[key]) ||
        (s.currentTime !== prev.currentTime && drifted(s.currentTime))
      ) {
        publishSoon();
      }
      return;
    }
    if (s.isPlaying && !prev.isPlaying) claim();
  });

  let soundPrint = JSON.stringify(getSound());
  settings.subscribe(() => {
    const print = JSON.stringify(getSound());
    if (print === soundPrint) return;
    soundPrint = print;
    if (copyingSound || !options.isSignedIn()) return;
    if (!isRemote()) {
      if (isActive()) publishSoon();
      return;
    }
    soundSetAt = Date.now();
    setAnchor(player.getState().currentTime, getRate());
    soundTimer ??= setTimeout(() => {
      soundTimer = null;
      if (isRemote()) void send("setSound", [getSound()]);
    }, SLIDER_SEND_MS);
  });

  setInterval(() => {
    if (!connect.getState().remote || !player.getState().isPlaying) return;
    write(() => player.setState({ currentTime: estimate() }));
  }, TICK_MS);

  socket.on("connect", register);
  socket.on("disconnect", () => {
    registered = false;
    cancelPublish();
    if (!options.isSignedIn()) {
      wasActive = false;
      setLocalNewer(false);
      dropRemote();
      return;
    }
    if (connect.getState().remote) {
      cancelDrop();
      dropTimer = setTimeout(dropRemote, DISCONNECT_GRACE_MS);
      return;
    }
    if (player.getState().isPlaying) setLocalNewer(true);
    connect.setState({ devices: [], activeDeviceId: null });
  });
  socket.on("connect:session", (session: Session) => {
    if (registered) onSession(session);
  });
  socket.on("connect:state", (patch: SessionState) => {
    if (registered && connect.getState().remote) apply(patch, patch.isPlaying);
  });
  socket.on("connect:command", ({ action, args }: { action: string; args: any[] }) => {
    if (isActive()) execute(action, args);
  });
  if (socket.connected) register();

  return {
    /** Makes this the active device if there is none. */
    activate: () => {
      if (registered && !connect.getState().activeDeviceId) claim();
    },
    /** Moves playback to a device, this one included. */
    transferTo: (deviceId: string) => {
      const { activeDeviceId } = connect.getState();
      if (deviceId === activeDeviceId) return;
      if (!socket.connected || !registered) {
        options.onUnreachable();
        return;
      }
      const state = activeDeviceId ? undefined : fullState();
      socket.emit("connect:transfer", { deviceId, state }, (result: { ok: boolean }) => {
        if (!result?.ok) options.onUnreachable();
      });
    },
    /** Whether this browser page may start sound by itself has changed. */
    setCanPlay: (canPlay: boolean) => {
      if (device.canPlay === canPlay) return;
      device.canPlay = canPlay;
      if (registered) socket.emit("connect:can-play", canPlay);
    },
    /** Position the song should start from after a takeover, once; else 0. */
    takeResume: (songId: string): number => {
      const position = resume?.songId === songId ? resume.position : 0;
      resume = null;
      return position;
    },
  };
}
