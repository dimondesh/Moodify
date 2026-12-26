/**
 * Jam: friends hear the same song at the same moment, each on their own device.
 *
 * The host's active device runs the queue: what it publishes for the host's
 * other devices (../connect/connectHub.js) also goes to the guests, and the
 * guests' actions go to it as commands. A guest follows on one device; their
 * other devices see that one through their own Connect session.
 *
 * In memory, as the rest of the socket code; saved on every change, so a Jam
 * survives a restart of the API.
 * Selfcheck (with the device side): node packages/shared/src/player/jam.selfcheck.mjs
 */
const DEFAULTS = {
  /** Nobody of theirs connected this long: a guest leaves, the host's Jam ends. */
  awayMs: 10 * 60_000,
};
const MAX_MEMBERS = 32;
/** What guests may do when the host keeps the controls. */
const ADD_ACTIONS = ["addToQueue", "addSongsToQueue", "addToQueueNext"];
/** The host's own: not for the guests. */
const PRIVATE_KEYS = ["masterVolume", "sound"];

const isPlainObject = (value) =>
  Boolean(value) && typeof value === "object" && !Array.isArray(value);

const forGuests = (state) => {
  if (!state) return null;
  const rest = { ...state };
  for (const key of PRIVATE_KEYS) delete rest[key];
  return rest;
};

export function createJamHub({
  emit,
  /** connectHub.js: getState, commandActive, restore. */
  connect,
  newCode,
  save = async () => {},
  remove = async () => {},
  ...options
}) {
  const { awayMs } = { ...DEFAULTS, ...options };
  /** code -> jam */
  const jams = new Map();
  /** userId -> jam */
  const jamOf = new Map();
  /** userId -> Map(socketId -> deviceId) */
  const sockets = new Map();

  const isOnline = (userId) => (sockets.get(userId)?.size ?? 0) > 0;

  const emitUser = (userId, event, payload, deviceId) => {
    for (const [socketId, id] of sockets.get(userId) ?? []) {
      if (!deviceId || id === deviceId) emit(socketId, event, payload);
    }
  };

  const emitGuests = (jam, event, payload) => {
    for (const [userId, member] of jam.members) {
      if (userId !== jam.hostId && member.deviceId) {
        emitUser(userId, event, payload, member.deviceId);
      }
    }
  };

  const view = (jam, userId) => ({
    code: jam.code,
    hostId: jam.hostId,
    guestsControl: jam.guestsControl,
    /** The device this member follows on; null for the host. */
    deviceId: jam.members.get(userId)?.deviceId ?? null,
    members: [...jam.members.values()].map(({ user }) => ({
      ...user,
      online: isOnline(user.id),
    })),
  });

  const inviteView = (jam) => ({
    code: jam.code,
    host: jam.members.get(jam.hostId).user,
  });

  const persist = (jam) => {
    save({
      code: jam.code,
      hostId: jam.hostId,
      guestsControl: jam.guestsControl,
      kicked: [...jam.kicked],
      invited: [...jam.invited],
      members: [...jam.members.values()].map(({ user, deviceId, own }) => ({
        user,
        deviceId,
        own,
      })),
    }).catch((error) =>
      console.error("[Jam] Could not save the session:", error.message),
    );
  };

  const announce = (jam) => {
    for (const userId of jam.members.keys()) {
      emitUser(userId, "jam:session", { session: view(jam, userId) });
    }
  };

  const changed = (jam) => {
    persist(jam);
    announce(jam);
  };

  /** Takes a member out and gives them their own player back. */
  const drop = (jam, userId, reason) => {
    const member = jam.members.get(userId);
    if (!member) return;
    clearTimeout(member.awayTimer);
    jam.members.delete(userId);
    jamOf.delete(userId);
    emitUser(userId, "jam:session", {
      session: null,
      reason,
      deviceId: member.deviceId,
      own: member.own,
    });
    const following = [...(sockets.get(userId)?.values() ?? [])].includes(
      member.deviceId,
    );
    if (userId !== jam.hostId && member.own && !following) {
      Promise.resolve(connect.restore(userId, member.own)).catch((error) =>
        console.error("[Jam] Could not restore a player:", error.message),
      );
    }
  };

  const end = (jam, reason) => {
    for (const userId of [...jam.members.keys()]) {
      drop(jam, userId, userId === jam.hostId ? "left" : reason);
    }
    jams.delete(jam.code);
    remove(jam.code).catch((error) =>
      console.error("[Jam] Could not remove the session:", error.message),
    );
  };

  const leave = (userId, reason = "left") => {
    const jam = jamOf.get(userId);
    if (!jam) return;
    if (jam.hostId === userId) {
      end(jam, "ended");
      return;
    }
    drop(jam, userId, reason);
    changed(jam);
  };

  const watchAway = (jam, userId) => {
    const member = jam.members.get(userId);
    if (!member) return;
    clearTimeout(member.awayTimer);
    member.awayTimer = setTimeout(() => {
      if (jamOf.get(userId) === jam && !isOnline(userId)) leave(userId);
    }, awayMs);
    member.awayTimer.unref?.();
  };

  const add = (jam, user, extra = {}) => {
    jam.members.set(user.id, {
      user,
      deviceId: null,
      own: null,
      awayTimer: null,
      ...extra,
    });
    jamOf.set(user.id, jam);
  };

  return {
    /** Jams saved before a restart. */
    load(saved) {
      for (const data of saved) {
        const jam = {
          code: data.code,
          hostId: data.hostId,
          guestsControl: data.guestsControl,
          kicked: new Set(data.kicked),
          invited: new Set(data.invited),
          members: new Map(),
          anchor: null,
        };
        jams.set(jam.code, jam);
        for (const { user, deviceId, own } of data.members) {
          add(jam, user, { deviceId, own });
          watchAway(jam, user.id);
        }
      }
    },

    isHost: (userId) => jamOf.get(userId)?.hostId === userId,
    isMember: (userId) => jamOf.has(userId),

    register(userId, socketId, deviceId) {
      if (!sockets.has(userId)) sockets.set(userId, new Map());
      const wasOnline = isOnline(userId);
      sockets.get(userId).set(socketId, deviceId);
      const jam = jamOf.get(userId);
      if (jam) {
        clearTimeout(jam.members.get(userId).awayTimer);
        if (!wasOnline) announce(jam);
      }
      return {
        session: jam ? view(jam, userId) : null,
        invites: [...jams.values()]
          .filter((j) => j.invited.has(userId) && j !== jam)
          .map(inviteView),
      };
    },

    disconnect(userId, socketId) {
      const own = sockets.get(userId);
      if (!own?.delete(socketId) || own.size > 0) return;
      sockets.delete(userId);
      const jam = jamOf.get(userId);
      if (!jam) return;
      watchAway(jam, userId);
      announce(jam);
    },

    create(user) {
      const current = jamOf.get(user.id);
      if (current?.hostId === user.id) return { ok: true };
      leave(user.id);
      const jam = {
        code: newCode(),
        hostId: user.id,
        guestsControl: true,
        kicked: new Set(),
        invited: new Set(),
        members: new Map(),
        anchor: null,
      };
      jams.set(jam.code, jam);
      add(jam, user);
      changed(jam);
      return { ok: true };
    },

    /** For the page behind the link. */
    preview(code) {
      const jam = jams.get(code);
      return jam
        ? { ok: true, ...inviteView(jam), count: jam.members.size }
        : { ok: false, reason: "notFound" };
    },

    /** `own`: the guest's player, given back when they leave. */
    join(user, socketId, { code, own } = {}) {
      const jam = jams.get(code);
      const deviceId = sockets.get(user.id)?.get(socketId);
      if (!jam || !deviceId) return { ok: false, reason: "notFound" };
      if (jam.kicked.has(user.id)) return { ok: false, reason: "kicked" };
      if (jam.hostId === user.id) return { ok: true };
      const member = jam.members.get(user.id);
      if (member) {
        member.deviceId = deviceId;
      } else {
        if (jam.members.size >= MAX_MEMBERS) return { ok: false, reason: "full" };
        leave(user.id);
        add(jam, user, { deviceId, own: isPlainObject(own) ? own : null });
      }
      jam.invited.delete(user.id);
      changed(jam);
      return { ok: true };
    },

    leave,

    kick(userId, targetId) {
      const jam = jamOf.get(userId);
      if (jam?.hostId !== userId || targetId === userId) return { ok: false };
      jam.kicked.add(targetId);
      jam.invited.delete(targetId);
      drop(jam, targetId, "kicked");
      changed(jam);
      return { ok: true };
    },

    setGuestsControl(userId, allowed) {
      const jam = jamOf.get(userId);
      if (jam?.hostId !== userId) return { ok: false };
      jam.guestsControl = allowed === true;
      changed(jam);
      return { ok: true };
    },

    /** The caller has checked that the two are friends. */
    invite(userId, targetId) {
      const jam = jamOf.get(userId);
      if (!jam) return { ok: false, reason: "notFound" };
      if (jam.members.has(targetId)) return { ok: true };
      // Only the host lets a removed guest back.
      if (jam.kicked.has(targetId)) {
        if (jam.hostId !== userId) return { ok: false, reason: "kicked" };
        jam.kicked.delete(targetId);
      }
      jam.invited.add(targetId);
      persist(jam);
      emitUser(targetId, "jam:invite", inviteView(jam));
      return { ok: true };
    },

    /** This device plays along from now on: the host's player as it is. */
    follow(userId, socketId) {
      const jam = jamOf.get(userId);
      const deviceId = sockets.get(userId)?.get(socketId);
      if (!jam || jam.hostId === userId || !deviceId) return null;
      const member = jam.members.get(userId);
      if (member.deviceId !== deviceId) {
        member.deviceId = deviceId;
        persist(jam);
        emitUser(userId, "jam:session", { session: view(jam, userId) });
      }
      return { state: forGuests(connect.getState(jam.hostId)), anchor: jam.anchor };
    },

    /** Why a guest may not do this now, null when they may. */
    refuse(userId, action) {
      const jam = jamOf.get(userId);
      if (!jam || jam.hostId === userId) return "notFound";
      if (!jam.guestsControl && !ADD_ACTIONS.includes(action)) return "notAllowed";
      return null;
    },

    command(userId, payload) {
      const reason = this.refuse(userId, payload.action);
      if (reason) return { ok: false, reason };
      const { hostId } = jamOf.get(userId);
      return connect.commandActive(hostId, payload)
        ? { ok: true }
        : { ok: false, reason: "hostAway" };
    },

    /** Where the host's sound exactly is, at a moment of the server's clock. */
    anchor(userId, { songId, position, at, isPlaying } = {}) {
      const jam = jamOf.get(userId);
      if (jam?.hostId !== userId) return;
      if (typeof songId !== "string" || !Number.isFinite(position) || !Number.isFinite(at)) return;
      jam.anchor = { songId, position, at, isPlaying: isPlaying === true };
      emitGuests(jam, "jam:anchor", jam.anchor);
    },

    /** connectHub's onState: the host's player changed. */
    onState(userId, patch, full) {
      const jam = jamOf.get(userId);
      if (jam?.hostId !== userId) return;
      // It says "playing", which is over: the host's next one is on its way, or they are gone.
      if (patch.isPlaying === false && jam.anchor?.isPlaying) jam.anchor = null;
      emitGuests(jam, "jam:state", { state: forGuests(patch), full });
    },
  };
}
