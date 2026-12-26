/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * Jam: friends hear the same song at the same moment, each on their own
 * device. The device side; the server is backend/src/lib/jam/jamHub.js.
 *
 * The host's active device plays as always and also says where its sound is
 * (an "anchor": song, position, moment of the server's clock). A guest's
 * device ("following") copies the host's player into its own, with its own
 * sound, and keeps to the anchor. A guest's actions go to the host's device,
 * which runs them on its queue.
 *
 * Create it BEFORE ./connect: both wrap the player store's actions, and a
 * guest's other devices must reach this layer through the following one.
 * To Connect a following device is an ordinary active one.
 * Selfcheck: node packages/shared/src/player/jam.selfcheck.mjs
 */
import type { ImageVariant, Song } from "../types";
import {
  FORWARDED,
  OPTIMISTIC,
  slim,
  STATE_KEYS,
  type ConnectSocket,
  type ConnectState,
  type SessionState,
} from "./connect";
import type { PlayerStore } from "./playerStore";

export interface JamUser {
  id: string;
  name: string;
  images?: ImageVariant[];
}

export interface JamSession {
  code: string;
  hostId: string;
  /** False: guests only add songs. */
  guestsControl: boolean;
  /** This user's device that follows the host; null for the host. */
  deviceId: string | null;
  members: (JamUser & { online: boolean })[];
}

export interface JamInvite {
  code: string;
  host: JamUser;
}

export interface JamState {
  session: JamSession | null;
  /** This device plays along with the host's. */
  following: boolean;
  invites: JamInvite[];
}

export const initialJamState: JamState = {
  session: null,
  following: false,
  invites: [],
};

/** This device's sound, for the players: normal speed, no crossfade or AutoMix. */
export const isInJam = (s: JamState) => s.session !== null;

/** What the audio says and does for the sync; positions in seconds of the song. */
export interface AudioProbe {
  /** Where the sound is now; null while there is none (paused, loading). */
  position: () => number | null;
  /** Jump there, still playing. */
  seek: (position: number) => void;
  /** Play the song again from there, after its end. */
  restart: (position: number) => void;
}

export type JamNotice =
  | "ended"
  | "kicked"
  | "full"
  | "notFound"
  | "notAllowed"
  | "hostAway"
  | "failed";

type Result = { ok: boolean; reason?: string };

interface Store<T> {
  getState: () => T;
  setState: (partial: Partial<T>) => void;
  subscribe: (listener: (state: T, prev: T) => void) => () => void;
}

export interface JamOptions {
  player: Store<PlayerStore>;
  jam: Store<JamState>;
  connect: Pick<Store<ConnectState>, "getState" | "subscribe">;
  socket: ConnectSocket;
  getUser: () => { id: string; name: string } | null;
  /** Whether this page may start sound without a click on it. */
  mayPlay: () => boolean;
  onNotice: (notice: JamNotice) => void;
  onInvite: (invite: JamInvite) => void;
  /** Moves this user's playback here, if another device of theirs plays. */
  takeSound: () => void;
  /** Makes this the user's active device if there is none (a Jam needs one). */
  activate: () => void;
}

/** Of the host's player, this device has its own. */
const OWN_KEYS = ["duration", "originalDuration", "masterVolume"];
/** For the queue's own end, or to fill an empty player: the host does it. */
const HOST_ONLY = ["initializeQueue", "prefetchAutoplay", "appendAutoplayTracks"] as const;
const ADDING = ["addToQueue", "addSongsToQueue", "addToQueueNext"];

const ANSWER_TIMEOUT_MS = 5000;
const ANCHOR_EVERY_MS = 2000;
/** After a change: the sound needs a moment to start; then once it is steady. */
const ANCHOR_AFTER_MS = [250, 1200];
const CHECK_MS = 500;
/** Closer than this is in sync: a jump would be heard more. */
const TOLERANCE_SEC = 0.12;
/** Further than this the host has jumped: the same as a seek here. */
const JUMP_SEC = 2;
/** A correction shows its result after this. */
const SETTLE_MS = 2000;
const MAX_LEAD_SEC = 1.5;
/** What was done here is shown at once: until the host's answer, older news don't undo it. */
const HOLD_MS = 900;
const CLOCK_SAMPLES = 5;
const CLOCK_EVERY_MS = 60_000;

interface Anchor {
  songId: string;
  position: number;
  /** On the server's clock. */
  at: number;
  isPlaying: boolean;
}

export function createJam(options: JamOptions) {
  const { player, jam, connect, socket } = options;

  /** The store's own actions, before the ones below replace them. */
  const local = { ...player.getState() };

  /** Set while this module changes the player: not the user or the system. */
  let writing = false;
  let probe: AudioProbe | null = null;
  let anchor: Anchor | null = null;
  /** The host's sound was there; false: worked out here, good to a second or so. */
  let measured = false;
  let hostPlaying = false;
  /** Paused on this device only: a call, unplugged headphones, a blocked page. */
  let pausedHere = false;
  let holdUntil = 0;
  /** The song ended here a moment before the host's switched. */
  let endedAt = 0;
  /** Seeking takes a while: aim this much ahead, learned from the results. */
  let lead = 0;
  let leadKnown = false;
  let correctedAt = 0;
  /** Playing on since the last correction: what is off now is its doing. */
  let steady = false;
  let resume: { songId: string; position: number } | null = null;
  let clockOffset = 0;
  let clockAt = 0;
  let anchorTimers: ReturnType<typeof setTimeout>[] = [];

  const me = () => connect.getState().deviceId;
  const session = () => jam.getState().session;
  const isHost = () => session() !== null && session()?.hostId === options.getUser()?.id;
  const isFollowing = () => jam.getState().following;
  /** Without a connection the device goes on alone, with the queue it has. */
  const isRouted = () => isFollowing() && socket.connected;
  const mayControl = () => Boolean(session()?.guestsControl);

  const write = (fn: () => void) => {
    const outer = writing;
    writing = true;
    try {
      fn();
    } finally {
      writing = outer;
    }
  };
  const set = (patch: Partial<PlayerStore>) => write(() => player.setState(patch));
  const runLocal = (name: keyof PlayerStore, args: any[]) => {
    let result: unknown;
    write(() => {
      result = (local[name] as (...args: any[]) => unknown)(...args);
    });
    return result;
  };

  const request = <T = Result>(event: string, data: unknown = {}): Promise<T | null> =>
    new Promise((resolve) => {
      if (!socket.connected) {
        resolve(null);
        return;
      }
      const timer = setTimeout(() => resolve(null), ANSWER_TIMEOUT_MS);
      socket.emit(event, data, (answer: T) => {
        clearTimeout(timer);
        resolve(answer);
      });
    });

  // --- The server's clock ---

  const serverNow = () => Date.now() + clockOffset;

  const syncClock = async () => {
    clockAt = Date.now();
    let best = Infinity;
    for (let i = 0; i < CLOCK_SAMPLES; i++) {
      const sent = Date.now();
      const time = await request<number>("jam:time");
      const trip = Date.now() - sent;
      if (typeof time !== "number" || trip >= best) continue;
      best = trip;
      clockOffset = time + trip / 2 - Date.now();
    }
  };

  // --- Host: where the sound is ---

  const sendAnchor = () => {
    if (!isHost() || !socket.connected || connect.getState().activeDeviceId !== me()) return;
    const { currentSong, isPlaying, currentTime } = player.getState();
    if (!currentSong) return;
    const position = isPlaying ? probe?.position() : currentTime;
    if (position === null || position === undefined) return;
    socket.emit("jam:anchor", {
      songId: currentSong._id,
      position,
      at: serverNow(),
      isPlaying,
    });
  };

  const sendAnchorSoon = () => {
    anchorTimers.forEach(clearTimeout);
    anchorTimers = ANCHOR_AFTER_MS.map((ms) => setTimeout(sendAnchor, ms));
  };

  // --- Guest: keep to it ---

  const hostPosition = () =>
    anchor
      ? anchor.position + (anchor.isPlaying ? Math.max(0, serverNow() - anchor.at) / 1000 : 0)
      : null;

  const seekHere = (position: number) =>
    set({ currentTime: position, seekVersion: player.getState().seekVersion + 1 });

  const keepUp = () => {
    if (!isRouted() || !anchor || Date.now() < holdUntil) return;
    const s = player.getState();
    if (s.currentSong?._id !== anchor.songId) return;
    hostPlaying = anchor.isPlaying;
    if (!pausedHere && s.isPlaying !== anchor.isPlaying) {
      steady = false;
      set({ isPlaying: anchor.isPlaying });
    }
    const target = hostPosition() ?? 0;
    if (!anchor.isPlaying) {
      if (Math.abs(s.currentTime - target) > 0.5) seekHere(target);
      return;
    }
    if (pausedHere) return;
    const end = s.currentSong.duration || Infinity;
    if (target > end - 0.5) return;
    if (endedAt) {
      // The host went back in the song instead of on to the next.
      if (Date.now() - endedAt > SETTLE_MS && target < end - 3) {
        endedAt = 0;
        correctedAt = Date.now();
        probe?.restart(target);
      }
      return;
    }
    const position = probe?.position() ?? null;
    if (position === null) return;
    const since = Date.now() - correctedAt;
    const off = target - position;
    if (Math.abs(off) > JUMP_SEC) {
      if (since < SETTLE_MS) return;
      correctedAt = Date.now();
      // Such a jump may have to load first: nothing to learn from.
      steady = false;
      seekHere(Math.max(0, target + lead));
      return;
    }
    if (!measured || since < SETTLE_MS || Math.abs(off) < TOLERANCE_SEC) return;
    // Still off right after a correction: that is how long a seek takes here.
    if (steady && since < SETTLE_MS * 2) {
      // The first result as it is, then by halves: seeks do not all land alike.
      const learned = lead + (leadKnown ? off / 2 : off);
      lead = Math.min(MAX_LEAD_SEC, Math.max(0, learned));
      leadKnown = true;
    }
    correctedAt = Date.now();
    steady = true;
    probe?.seek(Math.max(0, target + lead));
  };

  /** Copies the host's player here. */
  const apply = (state: Partial<SessionState>) => {
    const before = player.getState();
    const patch: Record<string, unknown> = {};
    for (const key of STATE_KEYS) {
      if (key in state && !OWN_KEYS.includes(key)) patch[key] = state[key];
    }
    const song = state.currentSong;
    const songChanged = "currentSong" in state && song?._id !== before.currentSong?._id;
    if (song && !songChanged) {
      // What was fetched here stays: lyrics, the file's address.
      const known = { ...before.currentSong, ...song };
      known.audioUrl = song.audioUrl ?? before.currentSong?.audioUrl;
      patch.currentSong = known;
    }
    if (songChanged) {
      endedAt = 0;
      correctedAt = 0;
      const position = state.position ?? 0;
      patch.currentTime = position;
      if (song?.duration) patch.duration = song.duration;
      if (song && position > 1) {
        resume = { songId: song._id, position };
        patch.seekVersion = before.seekVersion + 1;
      }
    }
    if (typeof state.isPlaying === "boolean" && Date.now() >= holdUntil) {
      hostPlaying = state.isPlaying;
      // Until the next anchor (a host who is gone sends none): stopped there, or going on.
      if (anchor && anchor.isPlaying !== state.isPlaying) {
        const position = hostPosition() ?? 0;
        anchor = { ...anchor, position, at: serverNow(), isPlaying: state.isPlaying };
        measured = false;
      }
      if (!pausedHere) patch.isPlaying = state.isPlaying;
      if (before.isPlaying !== state.isPlaying) steady = false;
    }
    set(patch as Partial<PlayerStore>);
    if (songChanged && song) void player.getState().hydrateCurrentSong();
  };

  /** Takes the host's player as it is now; this device is the one that follows. */
  const sync = async () => {
    const answer = await request<{ state?: SessionState | null; anchor?: Anchor | null }>(
      "jam:follow",
    );
    if (!isFollowing() || !answer) return;
    holdUntil = 0;
    anchor = answer.anchor ?? null;
    measured = true;
    if (answer.state) apply(answer.state);
    keepUp();
  };

  /** This user's own player, to come back to. */
  const ownPlayer = (): SessionState => {
    const s = player.getState();
    const own: Record<string, unknown> = {};
    for (const key of STATE_KEYS) {
      if (key !== "masterVolume") own[key] = slim(s[key]);
    }
    return { ...own, isPlaying: false, position: s.currentTime, rate: 1 };
  };

  const giveBack = (own: SessionState) => {
    const patch: Record<string, unknown> = {
      isPlaying: false,
      isInstrumentalLoading: false,
      currentTime: own.position ?? 0,
      seekVersion: player.getState().seekVersion + 1,
    };
    for (const key of STATE_KEYS) {
      if (key in own && key !== "isInstrumentalLoading") patch[key] = own[key];
    }
    resume = own.currentSong
      ? { songId: own.currentSong._id, position: own.position ?? 0 }
      : null;
    set(patch as Partial<PlayerStore>);
    void player.getState().hydrateCurrentSong();
  };

  // --- Session ---

  const updateFollowing = () => {
    const s = session();
    const following =
      s !== null &&
      !isHost() &&
      s.deviceId === me() &&
      !connect.getState().remote;
    if (following === isFollowing()) return;
    if (following) {
      pausedHere = !options.mayPlay();
      endedAt = 0;
      anchor = null;
    }
    jam.setState({ following });
    if (following) void sync();
  };

  const setSession = (next: JamSession | null) => {
    const started = next !== null && session() === null;
    jam.setState({
      session: next,
      ...(next && { invites: jam.getState().invites.filter((i) => i.code !== next.code) }),
    });
    updateFollowing();
    if (started) void syncClock().then(sendAnchor);
  };

  const onSession = (data: {
    session: JamSession | null;
    reason?: string;
    deviceId?: string | null;
    own?: SessionState | null;
  }) => {
    if (data.session) {
      setSession(data.session);
      return;
    }
    const wasFollowing = isFollowing();
    setSession(null);
    if (wasFollowing) {
      if (data.own) giveBack(data.own);
      else set({ isPlaying: false });
    }
    if (data.reason === "ended" || data.reason === "kicked") options.onNotice(data.reason);
  };

  const register = async () => {
    if (!options.getUser()) return;
    const answer = await request<{ session?: JamSession | null; invites?: JamInvite[] }>(
      "jam:register",
      { deviceId: me() },
    );
    if (!answer || !("session" in answer)) return;
    // Invited while offline; not again on every connection.
    const known = jam.getState().invites.map((i) => i.code);
    const invites = answer.invites ?? [];
    jam.setState({ invites });
    invites.filter((i) => !known.includes(i.code)).forEach(options.onInvite);
    const wasFollowing = isFollowing();
    setSession(answer.session ?? null);
    if (wasFollowing && isFollowing()) void sync();
  };

  // --- Actions ---

  /** To the host's player. */
  const send = async (action: string, args: any[] = []) => {
    const answer = await request("jam:command", { action, args: args.map(slim) });
    if (answer?.ok) return;
    options.onNotice(
      answer?.reason === "notAllowed" || answer?.reason === "hostAway"
        ? answer.reason
        : "failed",
    );
    // What was shown ahead of the answer is wrong.
    if (isFollowing()) void sync();
  };

  const hold = () => {
    holdUntil = Date.now() + HOLD_MS;
  };

  /** While following, `guest` runs instead of the action, if the host lets guests. */
  const route = (name: keyof PlayerStore, guest: (...args: any[]) => unknown) => {
    const original = local[name] as (...args: any[]) => unknown;
    player.setState({
      [name]: (...args: any[]) => {
        if (!isRouted()) return original(...args);
        if (!mayControl() && !ADDING.includes(name)) {
          options.onNotice("notAllowed");
          return undefined;
        }
        return guest(...args);
      },
    } as Partial<PlayerStore>);
  };

  for (const name of OPTIMISTIC) {
    route(name, (...args) => {
      runLocal(name, args);
      if (name === "seekToTime") {
        hold();
        steady = false;
        const { currentSong, isPlaying } = player.getState();
        if (currentSong) {
          anchor = { songId: currentSong._id, position: args[0], at: serverNow(), isPlaying };
          measured = false;
        }
      }
      void send(name, args);
    });
  }
  for (const name of FORWARDED) route(name, (...args) => send(name, args));
  route("playNext", () => send("playNext"));
  route("playPrevious", () => send("playPrevious", [player.getState().currentTime]));
  route("applyShuffleMode", (mode) => send("applyShuffleMode", [mode]));
  route("playAlbum", (songs, index, context) => send("playAlbum", [songs, index, context, null]));
  route("addToQueueNext", (song: Song) => {
    const { queue, currentIndex } = player.getState();
    if (queue.length === 0 && currentIndex === -1) {
      void send("addToQueueNext", [song]);
      return "started";
    }
    const result = runLocal("addToQueueNext", [song]);
    if (result === "added") void send("addToQueueNext", [song]);
    return result;
  });
  route("setCurrentTime", (time: number) => player.getState().seekToTime(time));

  // Not through route(): these work without the host's permission too.
  player.setState({
    setCurrentTime: ((original) => (time: number, isPlayerUpdate?: boolean) => {
      if (isPlayerUpdate && isRouted()) runLocal("setCurrentTime", [time, true]);
      else original(time, isPlayerUpdate);
    })(player.getState().setCurrentTime),
    togglePlay: () => {
      if (!isRouted()) {
        local.togglePlay();
        return;
      }
      const { isPlaying, currentSong } = player.getState();
      if (!currentSong) return;
      if (!isPlaying && hostPlaying) {
        // It was paused only here: back to the others.
        pausedHere = false;
        correctedAt = 0;
        runLocal("togglePlay", []);
        void sync();
        return;
      }
      if (!mayControl()) {
        if (!isPlaying) options.onNotice("notAllowed");
        else {
          pausedHere = true;
          runLocal("togglePlay", []);
        }
        return;
      }
      pausedHere = false;
      hold();
      steady = false;
      hostPlaying = !isPlaying;
      // The host's news is not taken while holding: this is how it will be there.
      anchor = {
        songId: currentSong._id,
        position: probe?.position() ?? player.getState().currentTime,
        at: serverNow(),
        isPlaying: !isPlaying,
      };
      measured = false;
      runLocal("togglePlay", []);
      void send("setPlaying", [!isPlaying]);
    },
    ...Object.fromEntries(
      HOST_ONLY.map((name) => [
        name,
        (...args: any[]) =>
          isRouted() ? undefined : (local[name] as (...args: any[]) => unknown)(...args),
      ]),
    ),
  } as Partial<PlayerStore>);

  // The host's own additions carry a name as well (the server signs the guests').
  for (const name of ADDING as ("addToQueue" | "addSongsToQueue" | "addToQueueNext")[]) {
    const inner = player.getState()[name] as (arg: any) => unknown;
    const sign = (song: Song): Song => {
      const user = options.getUser();
      return song.jamAddedBy || !user
        ? song
        : { ...song, jamAddedBy: { id: user.id, name: user.name } };
    };
    player.setState({
      [name]: (arg: Song | Song[]) =>
        inner(session() ? (Array.isArray(arg) ? arg.map(sign) : sign(arg)) : arg),
    } as Partial<PlayerStore>);
  }

  // --- Wiring ---

  player.subscribe((s, prev) => {
    if (isHost()) {
      if (
        s.isPlaying !== prev.isPlaying ||
        s.seekVersion !== prev.seekVersion ||
        s.currentSong?._id !== prev.currentSong?._id
      ) {
        sendAnchorSoon();
      }
      return;
    }
    if (writing || !isRouted()) return;
    if (s.isPlaying !== prev.isPlaying) {
      // The system did it (a call, headphones), not a button: only here.
      pausedHere = !s.isPlaying;
      if (s.isPlaying) void sync();
    }
    // The queue screens write a new order straight into the store.
    if (s.queue !== prev.queue || s.currentSong !== prev.currentSong) return;
    const order = {
      ...(s.shuffleHistory !== prev.shuffleHistory && { shuffleHistory: s.shuffleHistory }),
      ...(s.playbackOrderIds !== prev.playbackOrderIds && { playbackOrderIds: s.playbackOrderIds }),
    };
    if (Object.keys(order).length > 0) void send("setOrder", [order]);
  });

  connect.subscribe((s, prev) => {
    if (s.remote === prev.remote && s.activeDeviceId === prev.activeDeviceId && s.deviceId === prev.deviceId) return;
    updateFollowing();
    const current = session();
    // The sound moved to this device of the guest's: it follows from now on.
    if (
      current &&
      !isHost() &&
      s.activeDeviceId === s.deviceId &&
      prev.activeDeviceId !== s.activeDeviceId &&
      current.deviceId !== s.deviceId
    ) {
      void request("jam:follow");
    }
  });

  setInterval(() => {
    if (!session()) return;
    if (Date.now() - clockAt > CLOCK_EVERY_MS) void syncClock();
    keepUp();
  }, CHECK_MS);
  setInterval(sendAnchor, ANCHOR_EVERY_MS);

  socket.on("jam:session", onSession);
  socket.on("jam:state", ({ state }: { state: Partial<SessionState> }) => {
    if (isRouted() && state) apply(state);
  });
  socket.on("jam:anchor", (next: Anchor) => {
    // One sent before the change made here would undo it.
    if (!isRouted() || Date.now() < holdUntil) return;
    anchor = next;
    measured = true;
    keepUp();
  });
  socket.on("jam:invite", (invite: JamInvite) => {
    const { invites } = jam.getState();
    jam.setState({ invites: [...invites.filter((i) => i.code !== invite.code), invite] });
    options.onInvite(invite);
  });
  socket.on("disconnect", () => {
    if (!options.getUser()) jam.setState(initialJamState);
  });

  const report = (answer: Result | null): boolean => {
    if (answer?.ok) return true;
    const reason = answer?.reason;
    options.onNotice(
      reason === "full" || reason === "kicked" || reason === "notFound" ? reason : "failed",
    );
    return false;
  };

  return {
    /** Call when Connect has registered this device. */
    register: () => void register(),
    setProbe: (next: AudioProbe | null) => {
      probe = next;
    },
    /**
     * The song ended here. True: wait, the host's device goes on to the next
     * one; doing it here as well would skip two.
     */
    holdEnd: (): boolean => {
      if (!isRouted()) return false;
      endedAt = Date.now();
      return true;
    },
    /** As Connect's: where the song should start from, once; else 0. */
    takeResume: (songId: string): number => {
      if (resume?.songId !== songId) return 0;
      // The host has gone on while it loaded.
      const position =
        isFollowing() && anchor?.songId === songId ? (hostPosition() ?? 0) : resume.position;
      resume = null;
      return position;
    },
    create: async () => {
      options.activate();
      return report(await request("jam:create"));
    },
    preview: (code: string) =>
      request<Result & Partial<JamInvite> & { count?: number }>("jam:preview", { code }),
    join: async (code: string) => {
      const current = session();
      // Already a guest somewhere: the server has the player to give back.
      const own = current && !isHost() ? null : ownPlayer();
      if (connect.getState().remote) options.takeSound();
      return report(await request("jam:join", { code, own }));
    },
    leave: () => void request("jam:leave").then(report),
    kick: (userId: string) => void request("jam:kick", { userId }).then(report),
    setGuestsControl: (allowed: boolean) =>
      void request("jam:guests-control", { allowed }).then(report),
    invite: async (userId: string) => report(await request("jam:invite", { userId })),
    dismissInvite: (code: string) =>
      jam.setState({ invites: jam.getState().invites.filter((i) => i.code !== code) }),
  };
}

export type Jam = ReturnType<typeof createJam>;
