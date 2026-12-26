/**
 * One playback session per user, shared by all their devices (like Spotify
 * Connect). The active device is the only one that makes sound: it publishes
 * its player state, the others mirror it and send commands to it through here.
 * The player state is opaque to the server, except for the position.
 *
 * In memory: the API runs as a single process, like the rest of the socket
 * code. The last state also goes to storage (load / save), so a new device
 * continues where the last one stopped.
 * Selfcheck (with the device side): node packages/shared/src/player/connect.selfcheck.mjs
 */
const DEFAULTS = {
  /** An active device that lost its connection may come back within this. */
  graceMs: 12_000,
  /** Paused this long: the device stops being active, Play works anywhere. */
  idleMs: 10 * 60_000,
  saveDelayMs: 5_000,
};
const MAX_DEVICES = 20;
const DEVICE_TYPES = ["computer", "phone", "tablet"];

const text = (value, max) =>
  typeof value === "string" ? value.trim().slice(0, max) : "";
const isPlainObject = (value) =>
  Boolean(value) && typeof value === "object" && !Array.isArray(value);
const finite = (value, fallback) =>
  Number.isFinite(value) ? value : fallback;

export function createConnectHub({
  emit,
  load = async () => null,
  save = async () => {},
  /** What the user plays now: the player state, null when nothing is active. */
  onPlayback = () => {},
  /** Changed fields of the player (`full`: all of it), for a Jam's guests. */
  onState = () => {},
  /** The active device stays active however long it is paused (a Jam's host). */
  keepActive = () => false,
  now = Date.now,
  ...options
}) {
  const { graceMs, idleMs, saveDelayMs } = { ...DEFAULTS, ...options };
  /** userId -> session */
  const sessions = new Map();
  /** userId -> promise of the session being loaded */
  const loading = new Map();

  const getSession = (userId) => {
    const existing = sessions.get(userId);
    if (existing) return Promise.resolve(existing);
    const pending = loading.get(userId);
    if (pending) return pending;
    const promise = load(userId)
      .catch((error) => {
        console.error("[Connect] Could not load the session:", error.message);
        return null;
      })
      .then((state) => {
        const session = {
          userId,
          devices: new Map(),
          activeDeviceId: null,
          state: isPlainObject(state) ? { ...state, isPlaying: false } : null,
          positionAt: now(),
          graceTimer: null,
          idleTimer: null,
          saveTimer: null,
        };
        sessions.set(userId, session);
        loading.delete(userId);
        return session;
      });
    loading.set(userId, promise);
    return promise;
  };

  /** Move the stored position up to now. */
  const settlePosition = (session) => {
    const { state } = session;
    if (!state) return;
    const at = now();
    if (state.isPlaying) {
      const elapsed = ((at - session.positionAt) / 1000) * finite(state.rate, 1);
      const position = finite(state.position, 0) + elapsed;
      const duration = finite(state.duration, 0);
      state.position = duration > 0 ? Math.min(position, duration) : position;
    }
    session.positionAt = at;
  };

  const view = (session, withState) => {
    settlePosition(session);
    return {
      activeDeviceId: session.activeDeviceId,
      devices: [...session.devices.values()].map((d) => d.info),
      ...(withState ? { state: session.state } : {}),
    };
  };

  const broadcast = (session, event, payload, exceptSocketId) => {
    for (const { socketId } of session.devices.values()) {
      if (socketId && socketId !== exceptSocketId) emit(socketId, event, payload);
    }
  };

  const persist = (session) => {
    clearTimeout(session.saveTimer);
    session.saveTimer = null;
    if (!session.state) return;
    settlePosition(session);
    save(session.userId, session.state).catch((error) =>
      console.error("[Connect] Could not save the session:", error.message),
    );
  };

  const saveSoon = (session) => {
    session.saveTimer ??= setTimeout(() => persist(session), saveDelayMs);
  };

  const report = (session) => {
    onPlayback(session.userId, session.activeDeviceId ? session.state : null);
  };

  const release = (session) => {
    settlePosition(session);
    clearTimeout(session.graceTimer);
    clearTimeout(session.idleTimer);
    const active = session.devices.get(session.activeDeviceId);
    if (active && !active.socketId) session.devices.delete(session.activeDeviceId);
    session.activeDeviceId = null;
    if (session.state) session.state.isPlaying = false;
    report(session);
    onState(session.userId, { isPlaying: false }, false);
    broadcast(session, "connect:session", view(session, true));
    if (session.devices.size === 0) {
      persist(session);
      sessions.delete(session.userId);
    }
  };

  const watchIdle = (session) => {
    clearTimeout(session.idleTimer);
    if (!session.activeDeviceId || session.state?.isPlaying) return;
    session.idleTimer = setTimeout(() => {
      if (keepActive(session.userId)) watchIdle(session);
      else release(session);
    }, idleMs);
  };

  /** The session and the device behind a socket, or null. */
  const find = (userId, socketId) => {
    const session = sessions.get(userId);
    const device = [...(session?.devices.values() ?? [])].find(
      (d) => d.socketId === socketId,
    );
    return device ? { session, device } : null;
  };

  const activate = (session, deviceId) => {
    const previous = session.devices.get(session.activeDeviceId);
    // It was only kept in the list while it might come back.
    if (previous && !previous.socketId && previous.info.id !== deviceId) {
      session.devices.delete(previous.info.id);
    }
    clearTimeout(session.graceTimer);
    session.activeDeviceId = deviceId;
  };

  return {
    /** `isConnected`: the socket may be gone by the time the session is loaded. */
    async register(userId, socketId, raw, isConnected = () => true) {
      const id = text(raw?.id, 64);
      if (!id) return null;
      const session = await getSession(userId);
      if (!isConnected()) {
        if (session.devices.size === 0) sessions.delete(userId);
        return null;
      }
      // A register that failed meanwhile may have dropped it as empty.
      sessions.set(userId, session);
      const known = session.devices.has(id);
      if (!known && session.devices.size >= MAX_DEVICES) return null;
      session.devices.set(id, {
        socketId,
        info: {
          id,
          name: text(raw.name, 60) || "Moodify",
          type: DEVICE_TYPES.includes(raw.type) ? raw.type : "computer",
          supportsVolume: raw.supportsVolume === true,
          supportsEffects: raw.supportsEffects === true,
          canPlay: raw.canPlay !== false,
        },
      });
      if (id === session.activeDeviceId) {
        clearTimeout(session.graceTimer);
        // A reloaded browser page: nobody could start it from another device.
        if (raw.canPlay === false) release(session);
      }
      broadcast(session, "connect:session", view(session, false), socketId);
      return view(session, true);
    },

    disconnect(userId, socketId) {
      const found = find(userId, socketId);
      if (!found) return;
      const { session, device } = found;
      if (device.info.id === session.activeDeviceId) {
        device.socketId = null;
        clearTimeout(session.graceTimer);
        session.graceTimer = setTimeout(() => release(session), graceMs);
        return;
      }
      session.devices.delete(device.info.id);
      broadcast(session, "connect:session", view(session, false));
      if (session.devices.size === 0) {
        persist(session);
        sessions.delete(userId);
      }
    },

    /**
     * Whether a browser page may start sound without a click on it. While it
     * may not, the other devices do not offer it, and it can't stay active.
     */
    setCanPlay(userId, socketId, canPlay) {
      const found = find(userId, socketId);
      if (!found) return;
      const { session, device } = found;
      device.info.canPlay = canPlay === true;
      if (!device.info.canPlay && device.info.id === session.activeDeviceId) {
        release(session);
      } else {
        broadcast(session, "connect:session", view(session, false));
      }
    },

    /** This device starts playing: the sound moves to it. */
    claim(userId, socketId, state) {
      const found = find(userId, socketId);
      if (!found || !isPlainObject(state)) return;
      const { session, device } = found;
      device.info.canPlay = true;
      activate(session, device.info.id);
      session.state = { ...state };
      session.positionAt = now();
      watchIdle(session);
      saveSoon(session);
      report(session);
      onState(userId, session.state, true);
      emit(socketId, "connect:session", view(session, false));
      broadcast(session, "connect:session", view(session, true), socketId);
    },

    /** Changed fields of the active device's player. */
    update(userId, socketId, patch) {
      const found = find(userId, socketId);
      if (!found || !isPlainObject(patch)) return;
      const { session, device } = found;
      if (device.info.id !== session.activeDeviceId) return;
      settlePosition(session);
      session.state = { ...session.state, ...patch };
      watchIdle(session);
      saveSoon(session);
      report(session);
      onState(userId, patch, false);
      broadcast(session, "connect:state", patch, socketId);
    },

    /**
     * Move playback to another device. `state` is the sender's own player:
     * used only when nothing is active, else the session's state moves.
     */
    transfer(userId, socketId, { deviceId, state } = {}) {
      const found = find(userId, socketId);
      const target = found?.session.devices.get(deviceId);
      if (!target?.socketId) return { ok: false };
      const { session } = found;
      // Moved to itself: that was a click on its page.
      if (target === found.device) target.info.canPlay = true;
      if (!target.info.canPlay) return { ok: false };
      if (!session.activeDeviceId && isPlainObject(state)) {
        session.state = { ...state };
        session.positionAt = now();
      }
      activate(session, deviceId);
      watchIdle(session);
      saveSoon(session);
      broadcast(session, "connect:session", view(session, true));
      report(session);
      onState(userId, session.state, true);
      return { ok: true };
    },

    /** The user's player now, null when not known. */
    getState(userId) {
      const session = sessions.get(userId);
      if (!session?.state) return null;
      settlePosition(session);
      return session.state;
    },

    /** A command from outside the user's devices: a Jam's guest. */
    commandActive(userId, payload) {
      const session = sessions.get(userId);
      const active = session?.devices.get(session.activeDeviceId);
      if (!active?.socketId) return false;
      emit(active.socketId, "connect:command", payload);
      return true;
    },

    /** The player a user had before a Jam, unless a device of theirs is playing. */
    async restore(userId, state) {
      const saved = { ...state, isPlaying: false };
      const session = await (sessions.get(userId) ?? loading.get(userId));
      if (!session) return save(userId, saved);
      if (session.devices.get(session.activeDeviceId)?.socketId) return;
      session.state = saved;
      session.positionAt = now();
      persist(session);
      release(session);
    },

    /** `gone`: nothing plays any more, the sender should do it itself. */
    command(userId, socketId, { action, args } = {}) {
      const found = find(userId, socketId);
      if (!found || typeof action !== "string") return { ok: false };
      const { session } = found;
      const active = session.devices.get(session.activeDeviceId);
      if (!active?.socketId) {
        if (session.activeDeviceId) release(session);
        return { ok: false, gone: true };
      }
      emit(active.socketId, "connect:command", {
        action,
        args: Array.isArray(args) ? args : [],
      });
      return { ok: true };
    },
  };
}
