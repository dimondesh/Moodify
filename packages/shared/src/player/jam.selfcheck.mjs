// Guards Jam: the real server hubs (backend/src/lib/jam, lib/connect), the real
// jam.ts, connect.ts and player slice on fake sockets and fake sound. Joining,
// sync, everyone's controls, the host's lock, a system pause, the guest's other
// device, leaving, kicking, a host who is gone, a restarted server.
// The scenarios run at once, each in its own process (they wait for real time).
// Run: node packages/shared/src/player/jam.selfcheck.mjs  (Node >= 23.5)
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { registerHooks } from "node:module";
import { fileURLToPath } from "node:url";

registerHooks({
  resolve(specifier, context, next) {
    try {
      return next(specifier, context);
    } catch (error) {
      if (specifier.startsWith(".")) return next(`${specifier}.ts`, context);
      throw error;
    }
  },
});

const { configureStorage, createMemoryStorage } = await import("../storage.ts");
const { createPlayerSlice } = await import("./playerStore.ts");
const { createConnect, initialConnectState } = await import("./connect.ts");
const { createJam, initialJamState } = await import("./jam.ts");
const backend = "../../../../backend/src/lib";
const { createConnectHub } = await import(`${backend}/connect/connectHub.js`);
const { createJamHub } = await import(`${backend}/jam/jamHub.js`);
const { prepareCommand } = await import(`${backend}/jam/jamCommands.js`);
configureStorage(createMemoryStorage());

const wait = (ms = 120) => new Promise((r) => setTimeout(r, ms));
const clone = (v) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));
const oid = (n) => String(n).padStart(24, "0");
const song = (n, duration = 200) => ({
  _id: oid(n), title: `s${n}`, artist: [], albumId: null, duration, audioUrl: `u/${n}`, lyrics: "la",
});

const createStore = (init) => {
  let state;
  const listeners = new Set();
  const getState = () => state;
  const setState = (partial) => {
    const prev = state;
    const next = typeof partial === "function" ? partial(state) : partial;
    if (next === state) return;
    state = { ...state, ...next };
    listeners.forEach((l) => l(state, prev));
  };
  state = init(setState, getState);
  return { getState, setState, subscribe: (l) => (listeners.add(l), () => listeners.delete(l)) };
};

const saved = new Map();
const players = new Map();
function makeServer() {
  const sockets = new Map();
  let nextId = 0;
  let nextCode = 0;
  const emit = (id, event, payload) => {
    const data = clone(payload);
    setTimeout(() => sockets.get(id)?.receive(event, data), 5);
  };
  let jam;
  const hub = createConnectHub({
    emit,
    load: async (user) => clone(players.get(user)) ?? null,
    save: async (user, state) => void players.set(user, clone(state)),
    onState: (...args) => jam.onState(...args),
    keepActive: (user) => jam.isMember(user),
    graceMs: 150, idleMs: 300, saveDelayMs: 20,
  });
  jam = createJamHub({
    emit, connect: hub, newCode: () => `code${nextCode++}`,
    save: async (j) => void saved.set(j.code, clone(j)),
    remove: async (code) => void saved.delete(code),
    awayMs: 500,
  });
  jam.load([...saved.values()].map(clone));
  const loadSongs = async (ids) => ids.map((id) => song(Number(id)));
  const handlers = {
    "connect:register": (u, id, d) => hub.register(u, id, d, () => sockets.has(id)),
    "connect:can-play": (u, id, v) => hub.setCanPlay(u, id, v),
    "connect:claim": (u, id, s) => hub.claim(u, id, s),
    "connect:state": (u, id, s) => hub.update(u, id, s),
    "connect:transfer": (u, id, d) => hub.transfer(u, id, d),
    "connect:command": (u, id, d) => hub.command(u, id, d),
    "jam:time": () => Date.now(),
    "jam:register": (u, id, d) => jam.register(u, id, d.deviceId),
    "jam:create": (u) => jam.create({ id: u, name: u }),
    "jam:preview": (u, id, d) => jam.preview(d.code),
    "jam:join": (u, id, d) => jam.join({ id: u, name: u }, id, d),
    "jam:leave": (u) => (jam.leave(u), { ok: true }),
    "jam:kick": (u, id, d) => jam.kick(u, d.userId),
    "jam:guests-control": (u, id, d) => jam.setGuestsControl(u, d.allowed),
    "jam:invite": (u, id, d) => jam.invite(u, d.userId),
    "jam:follow": (u, id) => jam.follow(u, id),
    "jam:anchor": (u, id, d) => jam.anchor(u, d),
    "jam:command": async (u, id, { action, args }) => {
      const reason = jam.refuse(u, action);
      if (reason) return { ok: false, reason };
      const checked = await prepareCommand(action, args, { id: u, name: u }, loadSongs);
      return checked ? jam.command(u, clone({ action, args: checked })) : { ok: false };
    },
  };
  return {
    socket(user) {
      const listeners = {};
      const socket = {
        connected: false,
        on: (e, l) => (listeners[e] ??= []).push(l),
        receive: (e, ...args) => (listeners[e] ?? []).forEach((l) => l(...args)),
        emit: (e, data, ack) => {
          const { id } = socket;
          const sent = clone(data);
          setTimeout(async () => {
            if (sockets.get(id) !== socket) return;
            const answer = clone(await handlers[e](user, id, sent));
            setTimeout(() => ack?.(answer), 5);
          }, 5);
        },
        connect() {
          socket.id = `s${nextId++}`;
          sockets.set(socket.id, socket);
          socket.connected = true;
          socket.receive("connect");
        },
        drop() {
          sockets.delete(socket.id);
          hub.disconnect(user, socket.id);
          jam.disconnect(user, socket.id);
          socket.connected = false;
          socket.receive("disconnect");
        },
      };
      return socket;
    },
  };
}

function makeDevice(server, user, id, seekTakes = 0) {
  const player = createStore(
    createPlayerSlice({
      api: {
        fetchSongById: async (x) => song(Number(x)),
        fetchAlbumTitle: async () => null,
        fetchAutoplayTracks: async () => [],
        fetchPlaylistSmartShuffle: async () => [],
      },
      notify: () => {}, notifyError: () => {}, t: (k) => k,
      isOffline: () => false, isSongDownloaded: () => false, getOfflineSong: async () => null,
      unlockAudio: () => {}, onPlaybackIntent: () => {}, defaultMasterVolume: 100,
    }),
  );
  const connect = createStore(() => initialConnectState);
  const jamStore = createStore(() => initialJamState);
  const settings = createStore(() => ({
    playbackRateEnabled: false, playbackRatePreset: "normal", playbackRate: 1,
    reverbEnabled: false, reverbMix: 0, reverbRoomSize: "medium", equalizerEnabled: false,
    equalizerGains: {}, activePresetName: "flat", normalizationMode: "normal",
  }));
  const socket = server.socket(user);
  const notices = [];
  const invites = [];
  let api;
  const jam = createJam({
    player, jam: jamStore, connect, socket,
    getUser: () => ({ id: user, name: user }),
    mayPlay: () => true,
    onNotice: (n) => notices.push(n),
    onInvite: (i) => invites.push(i),
    takeSound: () => api.transferTo(id),
    activate: () => api.activate(),
  });
  api = createConnect({
    player, connect, socket,
    device: { id, name: id, type: "computer", supportsVolume: true, supportsEffects: true, canPlay: true },
    settings, isSignedIn: () => true, onUnreachable: () => notices.push("unreachable"),
    onRegistered: () => jam.register(),
    normalSpeed: () => jamStore.getState().session !== null,
  });

  // The sound: opens after 60 ms, a seek is silent for `seekTakes`.
  const sound = { songId: null, playing: false, from: 0, at: 0, seeks: 0 };
  const now = () => (sound.playing ? sound.from + Math.max(0, Date.now() - sound.at) / 1000 : sound.from);
  const jump = (p, delay = seekTakes) => { sound.from = p; sound.at = Date.now() + delay; };
  const tick = () => {
    const s = player.getState();
    const songId = connect.getState().remote ? null : (s.currentSong?._id ?? null);
    if (songId !== sound.songId) {
      sound.songId = songId;
      sound.ended = false;
      jump(songId ? jam.takeResume(songId) || api.takeResume(songId) : 0, 60);
    }
    const playing = Boolean(songId) && s.isPlaying && !sound.ended;
    if (playing !== sound.playing) { const p = now(); sound.playing = playing; sound.from = p; sound.at = Date.now(); }
  };
  player.subscribe((s, prev) => {
    tick();
    if (s.seekVersion !== prev.seekVersion && Math.abs(now() - s.currentTime) > 0.05) jump(s.currentTime);
  });
  connect.subscribe(tick);
  jam.setProbe({
    position: () => (sound.playing && Date.now() >= sound.at ? now() : null),
    seek: (p) => { sound.seeks++; jump(p); },
    restart: (p) => { sound.ended = false; jump(p); tick(); },
  });
  setInterval(() => {
    if (!sound.playing) return;
    const s = player.getState();
    if (now() >= s.currentSong.duration) {
      if (jam.holdEnd()) { sound.ended = true; tick(); } else void s.playNext();
      return;
    }
    s.setCurrentTime(now(), true);
  }, 50);

  return {
    jam, api, socket, notices, invites, now, sound,
    s: () => player.getState(), set: player.setState,
    connect: () => connect.getState(), session: () => jamStore.getState().session,
    following: () => jamStore.getState().following,
  };
}

const server = makeServer();
const host = makeDevice(server, "host", "h1");
const guest = makeDevice(server, "guest", "g1", 180);
const inSync = (a = host, b = guest) =>
  assert.ok(Math.abs(a.now() - b.now()) < 0.2, `in sync: ${a.now()} and ${b.now()}`);

/** An invite; the guest hears the host's song from the host's second. */
async function start() {
  host.socket.connect();
  guest.socket.connect();
  await wait();
  await guest.s().playAlbum([song(90), song(91)], 1);
  await host.s().playAlbum([song(1), song(2), song(3), song(4, 4), song(5)], 0);
  host.s().seekToTime(40);
  await wait();
  assert.equal(await host.jam.create(), true);
  await wait();
  const { code } = host.session();
  await host.jam.invite("guest");
  await wait();
  assert.equal(guest.invites[0].code, code);
  assert.equal((await guest.jam.preview(code)).host.id, "host");
  assert.equal(await guest.jam.join(code), true);
  await wait(300);
  assert.equal(guest.following(), true);
  assert.equal(guest.s().currentSong._id, oid(1));
  assert.equal(guest.s().queue.length, 5);
  assert.equal(guest.s().isPlaying, true);
  assert.equal(guest.session().members.length, 2);
  return code;
}

const scenarios = {
  async sync() {
    await wait(7000); // the sync learns how long a seek takes
    inSync();
    const { seeks } = guest.sound;
    await wait(5000);
    assert.equal(guest.sound.seeks, seeks, "in sync: nothing more to correct");
  },
  async controls() {
    // Everybody controls: skip, seek, pause, a signed addition.
    await guest.s().playNext();
    await wait();
    assert.equal(host.s().currentSong._id, oid(2));
    assert.equal(guest.s().currentSong._id, oid(2));
    guest.s().seekToTime(100);
    await wait(300);
    assert.ok(host.now() > 99.9 && host.now() < 101, String(host.now()));
    guest.s().togglePlay();
    assert.equal(guest.s().isPlaying, false, "at once");
    await wait();
    assert.equal(host.s().isPlaying, false);
    await wait(1500);
    assert.equal(guest.s().isPlaying, false);
    host.s().togglePlay();
    await wait(2500);
    assert.equal(guest.s().isPlaying, true);
    inSync();
    assert.equal(guest.s().addToQueueNext(song(7)), "added");
    await wait();
    host.s().addToQueueNext(song(8));
    await wait();
    for (const d of [host, guest]) {
      assert.deepEqual(d.s().userQueue.map((x) => [x._id, x.jamAddedBy.id]), [[oid(7), "guest"], [oid(8), "host"]]);
    }
    // Both at once: the host's order counts for both.
    guest.s().addToQueueNext(song(10));
    host.s().addToQueueNext(song(11));
    await wait(200);
    assert.equal(host.s().userQueue.length, 4);
    assert.deepEqual(guest.s().userQueue.map((x) => x._id), host.s().userQueue.map((x) => x._id));
  },
  async guestPause() {
    // The guest's own pause and play: no jump ahead of the host afterwards.
    const worst = { off: 0 };
    for (let i = 0; i < 3; i++) {
      guest.s().togglePlay();
      await wait(2500);
      assert.equal(host.s().isPlaying, false);
      guest.s().togglePlay();
      for (let k = 0; k < 40; k++) {
        await wait(100);
        assert.equal(guest.s().isPlaying, true, `play ${i}, ${k * 100} ms: stays on`);
        worst.off = Math.max(worst.off, Math.abs(guest.now() - host.now()));
      }
    }
    assert.ok(worst.off < 0.6, `off by ${worst.off}`);
  },
  async songEnd() {
    // A song's end: one step for both, not two.
    await host.s().setCurrentSong(host.s().queue[3]);
    await wait(5500);
    assert.equal(host.s().currentSong._id, oid(5));
    assert.equal(guest.s().currentSong._id, oid(5));
  },
  async systemPause() {
    // A call on the guest's phone pauses only the guest; Play brings them back.
    guest.set({ isPlaying: false });
    await wait(2500);
    assert.equal(host.s().isPlaying, true);
    assert.equal(guest.s().isPlaying, false);
    guest.s().togglePlay();
    await wait(5000);
    assert.equal(guest.s().isPlaying, true);
    assert.equal(host.s().isPlaying, true);
    inSync();
  },
  async hostLock() {
    // The host keeps the controls: guests only add.
    host.jam.setGuestsControl(false);
    await wait();
    await guest.s().playNext();
    await wait();
    assert.equal(host.s().currentSong._id, oid(1));
    assert.equal(guest.notices.at(-1), "notAllowed");
    guest.s().addToQueueNext(song(9));
    await wait();
    assert.equal(host.s().userQueue[0]._id, oid(9));
    host.jam.setGuestsControl(true);
    await wait();
  },
  async secondDevice() {
    // The guest's second device: shows and controls it, and can take it over.
    const second = makeDevice(server, "guest", "g2");
    second.socket.connect();
    await wait();
    assert.equal(second.connect().remote, true);
    assert.equal(second.following(), false);
    second.s().togglePlay();
    await wait();
    assert.equal(host.s().isPlaying, false);
    second.s().togglePlay();
    await wait();
    assert.equal(host.s().isPlaying, true);
    second.api.transferTo("g2");
    await wait(300);
    assert.equal(second.following(), true);
    assert.equal(guest.following(), false);
    await wait(5000);
    inSync(host, second);
    second.api.transferTo("g1");
    await wait(300);
    second.socket.drop();
    assert.equal(guest.following(), true);
  },
  async restart(code) {
    // The API restarts: everybody is still in.
    host.socket.drop();
    guest.socket.drop();
    await wait(50);
    host.socket.connect();
    guest.socket.connect();
    await wait(400);
    assert.equal(guest.following(), true);
    assert.equal(saved.size, 1);
    const reloaded = createJamHub({ emit: () => {}, connect: { getState: () => null, restore: () => {} }, newCode: () => "" });
    reloaded.load([...saved.values()].map(clone));
    assert.equal(reloaded.preview(code).count, 2);
    assert.equal(reloaded.isHost("host"), true);
  },
  async leaveAndKick(code) {
    // Leaving gives the guest their own queue back, paused; the host plays on.
    guest.jam.leave();
    await wait(300);
    assert.equal(guest.session(), null);
    assert.equal(guest.s().currentSong._id, oid(91));
    assert.equal(guest.s().isPlaying, false);
    assert.equal(host.s().isPlaying, true);
    assert.equal(host.session().members.length, 1);

    // Kicked: no way back by the link until the host invites again.
    await guest.jam.join(code);
    await wait();
    host.jam.kick("guest");
    await wait();
    assert.equal(guest.session(), null);
    assert.equal(guest.notices.at(-1), "kicked");
    assert.equal(await guest.jam.join(code), false);
    await host.jam.invite("guest");
    assert.equal(await guest.jam.join(code), true);
    await wait(300);
  },
  async hostGone() {
    // The host is gone: paused, then over; the guest has their own player again.
    host.socket.drop();
    await wait(300);
    assert.equal(guest.s().isPlaying, false, "paused without the host");
    await wait(500);
    assert.equal(guest.session(), null);
    assert.equal(guest.notices.at(-1), "ended");
    assert.equal(guest.s().currentSong._id, oid(91));
    assert.equal(saved.size, 0);

    // A guest who closed the page finds their own queue the next time.
    host.socket.connect();
    await wait();
    await host.jam.create();
    await wait();
    await guest.jam.join(host.session().code);
    await wait(300);
    guest.socket.drop();
    await wait(900);
    assert.equal(host.session().members.length, 1);
    assert.equal(players.get("guest").currentSong._id, oid(91));
  },
  async unchecked() {
    // Nothing unchecked reaches the host.
    const none = async () => [];
    assert.equal(await prepareCommand("setMasterVolume", [100], {}, none), null);
    assert.equal(await prepareCommand("constructor", [], {}, none), null);
    assert.equal(await prepareCommand("seekToTime", ["x"], {}, none), null);
    assert.equal(await prepareCommand("addToQueue", [{ _id: { $ne: 1 }, audioUrl: "evil" }], {}, none), null);
  },
};

const name = process.argv[2];
if (name) {
  await scenarios[name](await start());
  process.exit(0);
}
const failed = (
  await Promise.all(
    Object.keys(scenarios).map(
      (scenario) =>
        new Promise((resolve) => {
          spawn(process.execPath, [fileURLToPath(import.meta.url), scenario], { stdio: "inherit" })
            .on("exit", (exitCode) => resolve(exitCode === 0 ? null : scenario));
        }),
    ),
  )
).filter(Boolean);
if (failed.length > 0) {
  console.error(`jam selfcheck FAILED: ${failed.join(", ")}`);
  process.exit(1);
}
console.log("jam selfcheck OK");

process.exit(0);
