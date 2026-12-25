// Guards playback across devices: the real server hub
// (backend/src/lib/connect/connectHub.js), the real connect.ts and the real
// player slice on fake sockets. One active device, mirroring, commands,
// transfer, a lost connection, offline playback, the saved session.
// Run: node packages/shared/src/player/connect.selfcheck.mjs  (Node >= 23.5)
import assert from "node:assert/strict";
import { registerHooks } from "node:module";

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

const { configureStorage, createMemoryStorage, getStorage } = await import("../storage.ts");
const { createPlayerSlice } = await import("./playerStore.ts");
const { createConnect, initialConnectState, otherDevices } = await import("./connect.ts");
const { createConnectHub } = await import(
  "../../../../backend/src/lib/connect/connectHub.js"
);
configureStorage(createMemoryStorage());

const wait = (ms = 80) => new Promise((r) => setTimeout(r, ms));
const song = (id) => ({ _id: id, title: id, artist: [], albumId: null, duration: 200, lyrics: "la" });
const songs = ["a", "b", "c"].map(song);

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

const clone = (value) => (value === undefined ? undefined : JSON.parse(JSON.stringify(value)));

function makeServer(saved = new Map()) {
  const sockets = new Map();
  let nextId = 0;
  const hub = createConnectHub({
    emit: (id, event, payload) => {
      const data = clone(payload);
      setTimeout(() => sockets.get(id)?.receive(event, data), 1);
    },
    load: async (user) => clone(saved.get(user)) ?? null,
    save: async (user, state) => void saved.set(user, clone(state)),
    graceMs: 150,
    idleMs: 400,
    saveDelayMs: 20,
  });
  const handlers = {
    "connect:register": (id, d, ack) => hub.register("u", id, d, () => sockets.has(id)).then(ack),
    "connect:can-play": (id, v) => hub.setCanPlay("u", id, v),
    "connect:claim": (id, s) => hub.claim("u", id, s),
    "connect:state": (id, s) => hub.update("u", id, s),
    "connect:transfer": (id, d, ack) => ack(hub.transfer("u", id, d)),
    "connect:command": (id, d, ack) => ack(hub.command("u", id, d)),
  };
  return {
    saved,
    socket() {
      const listeners = {};
      const socket = {
        connected: false,
        id: null,
        on: (e, l) => (listeners[e] ??= []).push(l),
        receive: (e, ...args) => (listeners[e] ?? []).forEach((l) => l(...args)),
        emit: (e, data, ack) => {
          const { id } = socket;
          const sent = clone(data);
          setTimeout(() => {
            if (sockets.get(id) !== socket) return;
            handlers[e](id, sent, (r) => {
              const answer = clone(r);
              setTimeout(() => ack?.(answer), 1);
            });
          }, 1);
        },
        connect() {
          socket.id = `s${nextId++}`;
          sockets.set(socket.id, socket);
          socket.connected = true;
          socket.receive("connect");
        },
        drop() {
          sockets.delete(socket.id);
          hub.disconnect("u", socket.id);
          socket.connected = false;
          socket.receive("disconnect");
        },
      };
      return socket;
    },
  };
}

function makeDevice(server, id, savedSound = {}) {
  const player = createStore(
    createPlayerSlice({
      api: {
        fetchSongById: async (x) => ({ ...song(x), audioUrl: `u/${x}` }),
        fetchAlbumTitle: async () => null,
        fetchAutoplayTracks: async () => [],
        fetchPlaylistSmartShuffle: async () => [],
      },
      notify: () => {},
      notifyError: () => {},
      t: (k) => k,
      isOffline: () => false,
      isSongDownloaded: () => false,
      getOfflineSong: async () => null,
      unlockAudio: () => {},
      onPlaybackIntent: () => {},
      defaultMasterVolume: 100,
    }),
  );
  const connect = createStore(() => initialConnectState);
  const settings = createStore((set) => ({
    playbackRateEnabled: false,
    playbackRatePreset: "normal",
    playbackRate: 1,
    reverbEnabled: true,
    reverbMix: 0,
    reverbRoomSize: "medium",
    equalizerEnabled: false,
    equalizerGains: { 60: 0, 1000: 0 },
    activePresetName: "flat",
    normalizationMode: "normal",
    ...savedSound,
    setPlaybackRateEnabled: (playbackRateEnabled) => set({ playbackRateEnabled }),
    setPlaybackRatePreset: (playbackRatePreset) =>
      set({ playbackRatePreset, playbackRate: { slowed: 0.85, normal: 1, spedUp: 1.25 }[playbackRatePreset] }),
    setPlaybackRate: (playbackRate) => set({ playbackRate, playbackRatePreset: "custom" }),
    setReverbEnabled: (reverbEnabled) => set({ reverbEnabled }),
    setReverbMix: (reverbMix) => set({ reverbMix }),
    setReverbRoomSize: (reverbRoomSize) => set({ reverbRoomSize }),
    setEqualizerEnabled: (equalizerEnabled) => set({ equalizerEnabled }),
    setNormalizationMode: (normalizationMode) => set({ normalizationMode }),
    applyPreset: ({ name, gains }) => set({ equalizerGains: { ...gains }, activePresetName: name }),
  }));
  const socket = server.socket();
  let unreachable = 0;
  const api = createConnect({
    player,
    connect,
    socket,
    device: { id, name: id, type: "computer", supportsVolume: true, supportsEffects: id === "pc", canPlay: true },
    settings,
    isSignedIn: () => true,
    onUnreachable: () => unreachable++,
  });
  return {
    api,
    socket,
    connect: () => connect.getState(),
    s: () => player.getState(),
    set: player.setState,
    sound: settings.getState,
    /** What this device's speakers do. */
    sounding: () => player.getState().isPlaying && !connect.getState().remote,
    unreachable: () => unreachable,
  };
}

const server = makeServer();
const pc = makeDevice(server, "pc");
const phone = makeDevice(server, "phone");
const onlyOne = (device) => {
  for (const d of [pc, phone]) assert.equal(d.sounding(), d === device, "one device sounds");
};

// The second device shows what the first one plays, silently.
pc.socket.connect();
await wait();
await pc.s().playAlbum(songs, 0, { type: "album", entityId: "al", entityTitle: "Album" });
await wait();
assert.equal(pc.connect().activeDeviceId, "pc");
phone.socket.connect();
await wait();
assert.equal(phone.connect().remote, true);
assert.equal(phone.s().currentSong._id, "a");
assert.equal(phone.s().isPlaying, true);
assert.equal(phone.s().queue.length, 3);
assert.equal(pc.connect().devices.length, 2);
onlyOne(pc);

// Remote control: skip, seek, pause, repeat, queue, volume, a new album.
await phone.s().playNext();
await wait();
assert.equal(pc.s().currentSong._id, "b");
assert.equal(phone.s().currentSong._id, "b");
phone.s().seekToTime(100);
await wait();
assert.equal(pc.s().currentTime, 100);
phone.s().togglePlay();
assert.equal(phone.s().isPlaying, false, "shown at once");
await wait();
assert.equal(pc.s().isPlaying, false);
phone.s().togglePlay();
phone.s().setRepeatMode("all");
assert.equal(phone.s().addToQueueNext(song("x")), "added");
phone.s().setMasterVolume(30);
await wait(200);
assert.equal(pc.s().isPlaying, true);
assert.equal(pc.s().repeatMode, "all");
assert.deepEqual(pc.s().userQueue.map((x) => x._id), ["x"]);
assert.equal(pc.s().masterVolume, 30);
assert.equal(phone.s().masterVolume, 100, "own volume untouched");
await phone.s().playAlbum([song("n1"), song("n2")], 1);
await wait();
assert.equal(pc.s().currentSong._id, "n2");
assert.equal(phone.s().currentSong._id, "n2");
onlyOne(pc);
assert.equal(phone.unreachable(), 0);
assert.deepEqual(phone.connect().devices.map((d) => d.supportsEffects), [true, false]);

// The playing device's sound settings are shown and changed from either side.
pc.sound().setPlaybackRateEnabled(true);
pc.sound().setPlaybackRatePreset("slowed");
await wait();
assert.equal(phone.sound().playbackRateEnabled, true);
assert.equal(phone.sound().playbackRatePreset, "slowed");
phone.sound().setPlaybackRate(1.1);
phone.sound().setReverbMix(0.2);
phone.sound().setReverbMix(0.4);
phone.sound().setEqualizerEnabled(true);
phone.sound().setNormalizationMode("loud");
phone.sound().applyPreset({ name: "custom", gains: { 60: 6, 1000: -2.5 } });
await wait(200);
assert.equal(pc.sound().equalizerEnabled, true);
assert.equal(pc.sound().normalizationMode, "loud");
assert.deepEqual(pc.sound().equalizerGains, { 60: 6, 1000: -2.5 });
assert.equal(pc.sound().activePresetName, "custom");
assert.equal(pc.sound().playbackRate, 1.1);
assert.equal(pc.sound().playbackRatePreset, "custom");
assert.equal(pc.sound().reverbMix, 0.4);
pc.sound().setPlaybackRateEnabled(false);
await wait(1100); // past the hold after the phone's own change
pc.sound().setReverbMix(0);
pc.sound().setEqualizerEnabled(false);
await wait();
assert.equal(phone.sound().equalizerEnabled, false);
assert.equal(phone.sound().equalizerGains[60], 6);
assert.equal(phone.sound().reverbMix, 0);
assert.equal(phone.sound().playbackRateEnabled, false);

// The phone was asleep: a lock screen button works once it is connected again.
phone.socket.drop();
phone.s().togglePlay();
await wait();
assert.equal(pc.s().isPlaying, true);
phone.socket.connect();
await wait();
assert.equal(pc.s().isPlaying, false);
assert.equal(phone.s().isPlaying, false);
phone.s().togglePlay();
await wait();
onlyOne(pc);
assert.equal(phone.unreachable(), 0);

pc.sound().setReverbMix(0.7);
await wait();
assert.equal(phone.sound().reverbMix, 0.7);

// The shown position moves by itself between updates.
pc.set({ seekVersion: pc.s().seekVersion + 1, currentTime: 50 });
await wait(1100); // two ticks
assert.ok(phone.s().currentTime > 50.5 && phone.s().currentTime < 51.6, String(phone.s().currentTime));

// Transfer: goes on from the same second on the other device.
phone.api.transferTo("phone");
await wait();
// Every device keeps its own sound settings, the pc with the phone's changes.
const own = { reverbMix: 0, equalizerEnabled: false, activePresetName: "flat", normalizationMode: "normal", playbackRatePreset: "normal" };
const sees = (d, expected) => {
  for (const key in expected) assert.equal(d.sound()[key], expected[key], key);
};
sees(phone, own);
sees(pc, own);
pc.sound().setNormalizationMode("quiet");
await wait(200);
sees(phone, { ...own, normalizationMode: "quiet" });
assert.equal(phone.connect().remote, false);
assert.equal(pc.connect().remote, true);
onlyOne(phone);
assert.equal(phone.s().currentSong._id, "n2");
assert.ok(phone.api.takeResume("n2") > 50.5);
assert.equal(phone.api.takeResume("n2"), 0, "once");

// A short drop of the active device changes nothing; it stays the player.
phone.socket.drop();
await wait(50);
phone.socket.connect();
await wait();
onlyOne(phone);
assert.equal(pc.connect().remote, true);

// A long one releases the session: the other device takes over on Play, and
// the first one goes silent when it is back.
phone.socket.drop();
await wait(250);
assert.equal(pc.connect().remote, false);
sees(pc, { reverbMix: 0.7, activePresetName: "custom", normalizationMode: "loud", playbackRatePreset: "custom" });
sees(phone, { ...own, normalizationMode: "quiet" });
assert.equal(pc.s().isPlaying, false);
assert.equal(pc.s().currentSong._id, "n2");
assert.equal(phone.sounding(), true, "plays on offline");
pc.s().togglePlay();
await wait();
phone.socket.connect();
await wait();
onlyOne(pc);
assert.equal(phone.connect().remote, true);

// Play right after the active device vanished: done here instead.
pc.s().togglePlay();
await wait();
pc.socket.drop();
phone.s().togglePlay();
await wait(100);
assert.equal(phone.sounding(), true);
assert.equal(phone.connect().activeDeviceId, "phone");
pc.socket.connect();
await wait();
onlyOne(phone);

// Paused for long: nobody is active, Play works on any device.
phone.s().togglePlay();
await wait(550);
assert.equal(phone.connect().activeDeviceId, null);
assert.equal(pc.connect().remote, false);
pc.s().togglePlay();
await wait();
onlyOne(pc);

// Both pressed Play at once: one of them wins.
pc.s().togglePlay();
await wait(550);
pc.s().togglePlay();
phone.s().togglePlay();
await wait(150);
assert.equal([pc, phone].filter((d) => d.sounding()).length, 1);

// A browser page that may not start sound is not offered and does not stay active.
pc.s().togglePlay();
await wait();
pc.api.transferTo("pc");
await wait();
assert.equal(phone.connect().activeDeviceId, "pc");
const offered = () => otherDevices(phone.connect().devices, "phone", "phone").map((d) => d.id);
pc.set({ isPlaying: false });
pc.api.setCanPlay(false);
await wait();
assert.equal(phone.connect().remote, false);
assert.deepEqual(offered(), []);
phone.api.transferTo("pc");
await wait();
assert.equal(phone.connect().activeDeviceId, null);
pc.api.setCanPlay(true); // clicked
await wait();
assert.deepEqual(offered(), ["pc"]);

// Everybody left: a new device (and a restarted server) finds the last state, paused.
pc.socket.drop();
phone.socket.drop();
await wait(250);
getStorage().removeItem("moodify-connect-local-newer"); // the devices here share one storage
const later = makeDevice(makeServer(server.saved), "later");
later.socket.connect();
await wait();
assert.equal(later.s().currentSong._id, "n2");
assert.equal(later.s().isPlaying, false);
assert.equal(later.connect().activeDeviceId, null);

// Closed while it showed another device's sound settings: its own are back.
getStorage().setItem("moodify-connect-own-sound", JSON.stringify({ ...later.sound(), reverbMix: 0.3 }));
assert.equal(makeDevice(makeServer(), "reopened", { reverbMix: 0.9 }).sound().reverbMix, 0.3);
assert.equal(getStorage().getItem("moodify-connect-own-sound"), null);

console.log("connect selfcheck OK");
process.exit(0);
