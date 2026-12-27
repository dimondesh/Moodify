// Guards the player queue logic after it moved from the web store into
// @moodify/shared (mobile phase 2): order, repeat, shuffle, the user queue,
// end-of-queue → autoplay, sticky instrumental, the single-flight skip lock and
// prepareSong (mobile preload). Runs the real createPlayerSlice on a tiny
// set/get harness with a fake API, no zustand, no network.
// Run: node packages/shared/src/player/playerStore.selfcheck.mjs  (Node >= 23.5)
import assert from "node:assert/strict";
import { registerHooks } from "node:module";

// Shared sources use extensionless relative imports (bundler resolution).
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
const { createPlayerSlice, partializePlayerState } = await import("./playerStore.ts");
const { peekNextSong, peekUpcoming } = await import("./peekNextSong.ts");

configureStorage(createMemoryStorage());

const song = (id, extra = {}) => ({
  _id: id,
  title: id,
  artist: [],
  albumId: null,
  duration: 200,
  playCount: 0,
  createdAt: "",
  updatedAt: "",
  ...extra,
});
/** List payloads: no audioUrl/lyrics, so ensureSongData must fetch. */
const bare = (ids) => ids.map((id) => song(id));

function makeStore({ offline = false, autoplay = [], instrumentals = {}, gate = null, switchBeforeData = false, mixOrder } = {}) {
  const calls = { fetchSongById: [], fetchAutoplayTracks: 0, mixAfter: [], toasts: [] };
  const api = {
    fetchSongById: async (id) => {
      calls.fetchSongById.push(id);
      await (gate ?? Promise.resolve());
      return song(id, {
        audioUrl: `https://cdn/${id}.m4a`,
        lyrics: "",
        coverAccentHex: "#112233",
        instrumentalAudioUrl: instrumentals[id] ?? null,
      });
    },
    fetchAlbumTitle: async () => null,
    fetchAutoplayTracks: async (_id, options) => {
      calls.fetchAutoplayTracks++;
      calls.mixAfter.push(options.mixAfterId);
      if (autoplay instanceof Error) throw autoplay;
      return autoplay.map((id) => song(id));
    },
    requestSongInstrumental: async () => ({ status: "none", instrumentalAudioUrl: null }),
    fetchSongInstrumental: async () => ({ status: "none", instrumentalAudioUrl: null }),
    fetchPlaylistSmartShuffle: async () => [],
  };
  let state;
  const set = (partial) => {
    const patch = typeof partial === "function" ? partial(state) : partial;
    state = { ...state, ...patch };
  };
  const get = () => state;
  state = createPlayerSlice({
    api,
    notify: (m) => calls.toasts.push(m),
    notifyError: (m) => calls.toasts.push(`error:${m}`),
    t: (k) => k,
    isOffline: () => offline,
    isSongDownloaded: () => false,
    getOfflineSong: async () => null,
    unlockAudio: () => {},
    onPlaybackIntent: () => {},
    defaultMasterVolume: 100,
    switchBeforeData,
    wantsMixOrder: mixOrder,
  })(set, get);
  return { get, calls };
}

const ids = (list) => list.map((s) => s._id);
const cur = (store) => store.get().currentSong?._id;

// Linear album: next/previous, repeat off ends by pausing on the first track.
{
  const store = makeStore();
  const s = () => store.get();
  s().setAutoplayEnabled(false);
  await s().playAlbum(bare(["a", "b", "c"]), 1, { type: "album", entityId: "al1" });
  assert.equal(cur(store), "b");
  assert.equal(s().isPlaying, true);
  assert.equal(s().currentSong.audioUrl, "https://cdn/b.m4a", "ensureSongData filled audioUrl");
  assert.deepEqual(s().currentPlaybackContext, {
    type: "album",
    entityId: "al1",
    entityTitle: undefined,
    supportsSmartShuffle: undefined,
  });
  await s().playNext();
  assert.equal(cur(store), "c");
  await s().playPrevious();
  assert.equal(cur(store), "b");
  await s().playNext();
  await s().playNext(); // past the end, repeat off, autoplay off
  assert.equal(cur(store), "a", "queue end parks on the entity's first track");
  assert.equal(s().isPlaying, false);
}

// A song from a list without the cover accent (recent searches) gets it from the
// server, or the player has no backdrop; the list's own accent stays.
for (const switchBeforeData of [false, true]) {
  const store = makeStore({ switchBeforeData });
  await store.get().playAlbum(
    [song("a", { duration: undefined }), song("b", { coverAccentHex: "#abcdef" })],
    0,
  );
  await new Promise((r) => setTimeout(r));
  assert.equal(store.get().currentSong.coverAccentHex, "#112233");
  assert.equal(store.get().currentSong.duration, 200);
  await store.get().playNext();
  await new Promise((r) => setTimeout(r));
  assert.equal(store.get().currentSong.coverAccentHex, "#abcdef");
}

// Repeat all wraps around; previous after 3 s restarts the track instead.
{
  const store = makeStore();
  const s = () => store.get();
  s().setAutoplayEnabled(false);
  await s().playAlbum(bare(["a", "b"]), 1);
  s().setRepeatMode("all");
  await s().playNext();
  assert.equal(cur(store), "a");
  s().setCurrentTime(10, true);
  const v = s().seekVersion;
  await s().playPrevious();
  assert.equal(cur(store), "a");
  assert.equal(s().currentTime, 0);
  assert.equal(s().seekVersion, v + 1, "restart goes through seekVersion");
}

// User queue plays first, then the regular queue continues after the current index.
{
  const store = makeStore();
  const s = () => store.get();
  s().setAutoplayEnabled(false);
  await s().playAlbum(bare(["a", "b", "c"]), 0);
  assert.equal(s().addToQueueNext(song("x")), "added");
  assert.equal(s().addToQueueNext(song("x")), "already-in-queue");
  assert.equal(s().addToQueueNext(song("a")), "already-playing");
  await s().playNext();
  assert.equal(cur(store), "x");
  assert.equal(s().currentSongFromUserQueue, true);
  assert.deepEqual(ids(s().userQueue), []);
  await s().playNext();
  assert.equal(cur(store), "b");
  assert.equal(s().currentSongFromUserQueue, false);
}

// Shuffle (entity pref): starts on the tapped track, visits each once, previous walks back.
{
  const store = makeStore();
  const s = () => store.get();
  s().setAutoplayEnabled(false);
  s().cycleEntityShufflePref("playlist", "p1", false); // off → regular
  assert.equal(s().getEntityShufflePref("playlist", "p1", false), "regular");
  const list = bare(["a", "b", "c", "d", "e", "f"]);
  await s().playAlbum(list, 2, { type: "playlist", entityId: "p1" });
  assert.equal(s().shuffleMode, "regular");
  assert.equal(cur(store), "c");
  const seen = [cur(store)];
  for (let i = 0; i < 5; i++) {
    await s().playNext();
    seen.push(cur(store));
  }
  assert.deepEqual([...seen].sort(), ["a", "b", "c", "d", "e", "f"]);
  await s().playPrevious();
  assert.equal(cur(store), seen[4]);
}

// Large shuffled playlists play by id order without holding the whole queue.
{
  const store = makeStore();
  const s = () => store.get();
  s().setAutoplayEnabled(false);
  s().cycleEntityShufflePref("playlist", "big", false);
  const list = bare(Array.from({ length: 250 }, (_, i) => `t${i}`));
  await s().playAlbum(list, 7, { type: "playlist", entityId: "big" });
  assert.equal(cur(store), "t7");
  assert.equal(s().playbackOrderIds.length, 250);
  assert.equal(s().playbackOrderIds[0], "t7");
  assert.equal(s().queue.length, 1);
  await s().playNext();
  assert.equal(cur(store), s().playbackOrderIds[1]);
  assert.equal(s().playbackPointer, 1);
}

// End of queue with autoplay on: recommendations replace the queue.
{
  const store = makeStore({ autoplay: ["r1", "r2"] });
  const s = () => store.get();
  await s().playAlbum(bare(["a"]), 0, { type: "album", entityId: "al" });
  await s().playNext();
  assert.equal(store.calls.fetchAutoplayTracks, 1);
  assert.equal(s().isAutoplayActive, true);
  assert.equal(cur(store), "r1");
  assert.equal(s().repeatMode, "off", "autoplay turns repeat off");
  assert.equal(s().currentPlaybackContext.type, "song");
  assert.equal(s().currentPlaybackContext.entityTitle, "player.autoplay");
}

// Instrumental stays on across skips until a track without a stem breaks it.
{
  const store = makeStore({ instrumentals: { a: "i/a", b: "i/b" } });
  const s = () => store.get();
  s().setAutoplayEnabled(false);
  await s().playAlbum(bare(["a", "b", "c", "d"]), 0);
  s().setInstrumentalMode(true);
  assert.equal(s().instrumentalMode, true);
  await s().playNext();
  assert.equal(s().instrumentalMode, true, "b has a stem: stays on");
  await s().playNext();
  assert.equal(s().instrumentalMode, false, "c has none: chain breaks");
  await s().playNext();
  assert.equal(s().instrumentalMode, false);
}

// Single-flight skip: a track end and a tap at once advance one track only.
{
  const store = makeStore();
  const s = () => store.get();
  s().setAutoplayEnabled(false);
  await s().playAlbum(bare(["a", "b", "c"]), 0);
  await Promise.all([s().playNext(), s().playNext()]);
  assert.equal(cur(store), "b");
}

// prepareSong fetches a queued song quietly, so the skip needs no request.
{
  const store = makeStore();
  const s = () => store.get();
  s().setAutoplayEnabled(false);
  await s().playAlbum(bare(["a", "b"]), 0);
  const fetchingSeen = [];
  const before = store.calls.fetchSongById.length;
  const p = s().prepareSong("b");
  fetchingSeen.push(s().isFetchingLyrics);
  await p;
  assert.deepEqual(fetchingSeen, [false], "no lyrics spinner for a background fetch");
  assert.equal(s().queue[1].lyrics, "");
  assert.equal(store.calls.fetchSongById.length, before + 1);
  await s().playNext();
  assert.equal(cur(store), "b");
  assert.equal(store.calls.fetchSongById.length, before + 1, "skip used the prepared song");
  await s().prepareSong("b"); // current: no-op
  assert.equal(store.calls.fetchSongById.length, before + 1);
}

// Removing / moving around the current track keeps currentIndex on it.
{
  const store = makeStore();
  const s = () => store.get();
  await s().playAlbum(bare(["a", "b", "c", "d"]), 2);
  s().removeFromQueue("a");
  assert.equal(s().currentIndex, 1);
  assert.equal(s().queue[s().currentIndex]._id, "c");
  s().moveSongInQueue(2, 0); // d to the front
  assert.deepEqual(ids(s().queue), ["d", "b", "c"]);
  assert.equal(s().queue[s().currentIndex]._id, "c");
}

// Persisted subset drops lyrics and playback position.
{
  const store = makeStore();
  const s = () => store.get();
  await s().playAlbum(bare(["a"]), 0);
  const saved = partializePlayerState(s());
  assert.equal("lyrics" in saved.currentSong, false);
  assert.equal("currentTime" in saved, false);
  assert.equal(saved.queue[0]._id, "a");
}

// peekNextSong (preload target) agrees with what playNext then plays.
{
  const check = async (label, setup, steps = 6) => {
    const store = makeStore();
    const s = () => store.get();
    await setup(s);
    for (let i = 0; i < steps; i++) {
      const peeked = peekNextSong(s())?._id ?? null;
      await s().playNext();
      // null = playNext stops (parks on the first track, isPlaying false).
      if (peeked === null) assert.equal(s().isPlaying, false, `${label}: step ${i}`);
      else assert.equal(cur(store), peeked, `${label}: step ${i}`);
      if (!s().isPlaying) break;
    }
  };
  await check("linear", async (s) => {
    s().setAutoplayEnabled(false);
    await s().playAlbum(bare(["a", "b", "c"]), 0);
  });
  await check("repeat all", async (s) => {
    s().setAutoplayEnabled(false);
    await s().playAlbum(bare(["a", "b", "c"]), 1);
    s().setRepeatMode("all");
  });
  await check("shuffle", async (s) => {
    s().setAutoplayEnabled(false);
    s().applyShuffleMode("regular");
    await s().playAlbum(bare(["a", "b", "c", "d"]), 0);
    s().applyShuffleMode("regular");
  });
  await check("user queue", async (s) => {
    s().setAutoplayEnabled(false);
    await s().playAlbum(bare(["a", "b", "c"]), 0);
    s().addToQueueNext(song("x"));
    s().addToQueueNext(song("y"));
  });
  {
    const store = makeStore();
    const s = () => store.get();
    await s().playAlbum(bare(["a", "b"]), 1);
    assert.equal(peekNextSong(s()), null, "queue end with autoplay on: not preloadable");
    s().setRepeatMode("all");
    assert.equal(peekNextSong(s())._id, "a", "repeat all wraps, autoplay or not");
    s().setRepeatMode("one");
    assert.equal(peekNextSong(s()), null, "repeat one: the same track restarts");
  }
}

// Autoplay prefetch: ~30 s before the end of the queue's last song the
// recommendations are fetched once, peekNextSong shows the first one (so it
// can be preloaded) and the queue end reuses the response.
{
  const flush = () => new Promise((r) => setTimeout(r, 0));
  const store = makeStore({ autoplay: ["r1", "r2"] });
  const s = () => store.get();
  await s().playAlbum(bare(["a", "b"]), 0, { type: "album", entityId: "al" });
  s().setDuration(200);
  s().setCurrentTime(190, true);
  await flush();
  assert.equal(store.calls.fetchAutoplayTracks, 0, "not the last song: no prefetch");
  await s().playNext();
  s().setDuration(200);
  s().setCurrentTime(100, true);
  await flush();
  assert.equal(store.calls.fetchAutoplayTracks, 0, "too early");
  s().setCurrentTime(171, true);
  s().setCurrentTime(172, true);
  await flush();
  await flush();
  assert.equal(store.calls.fetchAutoplayTracks, 1, "fetched once");
  assert.equal(peekNextSong(s())?._id, "r1", "the recommendation is preloadable");
  assert.equal(peekNextSong(s())?.audioUrl, "https://cdn/r1.m4a", "and hydrated");
  await s().playNext();
  assert.equal(cur(store), "r1");
  assert.equal(store.calls.fetchAutoplayTracks, 1, "the queue end reused the prefetch");
  assert.equal(peekNextSong(s())?._id, "r2", "then the autoplay queue goes on");
}
{
  // Autoplay off, or repeat one: nothing to prefetch.
  const flush = () => new Promise((r) => setTimeout(r, 0));
  const store = makeStore({ autoplay: ["r1"] });
  const s = () => store.get();
  s().setAutoplayEnabled(false);
  await s().playAlbum(bare(["a"]), 0);
  s().setDuration(200);
  s().setCurrentTime(190, true);
  s().setAutoplayEnabled(true);
  s().setRepeatMode("one");
  s().setCurrentTime(191, true);
  await flush();
  assert.equal(store.calls.fetchAutoplayTracks, 0);
}

// AutoMix order: asked for after the song the new tracks will follow; turning
// AutoMix off after the prefetch doesn't fetch again (the next song stays).
{
  const flush = () => new Promise((r) => setTimeout(r, 0));
  let on = true;
  const store = makeStore({ autoplay: ["r1", "r2"], mixOrder: () => on });
  const s = () => store.get();
  await s().playAlbum(bare(["a"]), 0);
  s().prefetchAutoplay();
  s().prefetchAutoplay();
  await flush();
  await flush();
  on = false;
  await s().playNext();
  assert.equal(cur(store), "r1");
  assert.deepEqual(store.calls.mixAfter, ["a"]);
  on = true;
  await s().appendAutoplayTracks();
  assert.equal(store.calls.mixAfter.at(-1), "r2", "appended after the queue's last song");
}
{
  // A failed prefetch waits before the next try instead of asking every tick.
  const flush = () => new Promise((r) => setTimeout(r, 0));
  const store = makeStore({ autoplay: new Error("offline") });
  const s = () => store.get();
  await s().playAlbum(bare(["a"]), 0);
  const now = Date.now;
  s().prefetchAutoplay();
  await flush();
  s().prefetchAutoplay();
  assert.equal(store.calls.fetchAutoplayTracks, 1);
  Date.now = () => now() + 6000;
  s().prefetchAutoplay();
  Date.now = now;
  assert.equal(store.calls.fetchAutoplayTracks, 2, "then tried again");
}

// switchBeforeData (mobile): every tap switches at once, the data follows, and
// data that comes late never replaces the song playing by then.
{
  const flush = () => new Promise((r) => setTimeout(r, 0));
  let open;
  const gate = new Promise((r) => (open = r));
  const store = makeStore({ gate, switchBeforeData: true, instrumentals: { c: "https://cdn/c-i.m4a" } });
  const s = () => store.get();
  s().setAutoplayEnabled(false);
  await s().playAlbum(bare(["a", "b", "c", "d"]), 0);
  assert.equal(cur(store), "a", "shown before its data is here");
  assert.equal(s().isPlaying, true);
  assert.equal(s().currentSong.audioUrl, undefined);
  assert.deepEqual(ids(peekUpcoming(s(), 2)), ["b", "c"]);
  void s().prepareSong("b");
  await s().playNext();
  await s().playNext();
  assert.equal(cur(store), "c", "no tap is lost while requests run");
  open();
  await flush();
  assert.equal(cur(store), "c");
  assert.equal(s().currentSong.audioUrl, "https://cdn/c.m4a", "completed after the switch");
  assert.equal(store.calls.fetchSongById.filter((id) => id === "b").length, 1, "one request per song");
  // Instrumental on and not known yet if the next song has one: wait for the data.
  s().setInstrumentalMode(true);
  await s().playNext();
  assert.equal(s().currentSong.audioUrl, "https://cdn/d.m4a");
  assert.equal(s().instrumentalMode, false, "no stem: the chain ends");
}

// Repeat all wraps with autoplay on: no recommendations.
{
  const store = makeStore({ autoplay: ["r1"] });
  const s = () => store.get();
  await s().playAlbum(bare(["a", "b"]), 1);
  s().setRepeatMode("all");
  await s().playNext();
  assert.equal(cur(store), "a");
  assert.equal(s().isAutoplayActive, false);
  assert.equal(store.calls.fetchAutoplayTracks, 0);
}

// A skip leaves repeat one for repeat all; a restart of the song keeps it.
{
  const store = makeStore();
  const s = () => store.get();
  s().setAutoplayEnabled(false);
  await s().playAlbum(bare(["a", "b"]), 1);
  s().setRepeatMode("one");
  s().setCurrentTime(10);
  await s().playPrevious();
  assert.equal(s().repeatMode, "one", "previous past 3 s restarts the song");
  await s().playNext();
  assert.equal(s().repeatMode, "all");
  assert.equal(cur(store), "a", "wraps like repeat all");
  s().setRepeatMode("one");
  await s().playPrevious();
  assert.equal(s().repeatMode, "all");
  assert.equal(cur(store), "b");
}

// A queue of one with repeat all: the song stays, so seekVersion marks the restart.
{
  const store = makeStore();
  const s = () => store.get();
  s().setAutoplayEnabled(false);
  await s().playAlbum(bare(["a"]), 0);
  s().setRepeatMode("all");
  const before = s().seekVersion;
  await s().playNext();
  assert.equal(cur(store), "a");
  assert.equal(s().isPlaying, true);
  assert.equal(s().seekVersion, before + 1);
  await s().playPrevious();
  assert.equal(cur(store), "a");
  assert.equal(s().seekVersion, before + 2);
}

console.log("ok");
