// Guards queueDisplay after it moved to @moodify/shared (phase 1): the drag
// reorder no longer reaches into usePlayerStore and must read/write the
// shuffle order through getShuffleHistory/setShuffleHistory.
// Run: node packages/shared/src/lib/queueDisplay.selfcheck.mjs  (Node >= 23, type stripping)
import assert from "node:assert/strict";
import {
  applyQueueDragReorder,
  getQueueSections,
  USER_QUEUE_DROP_ID,
} from "./queueDisplay.ts";

const song = (id) => ({ _id: id, title: id });
const queue = ["a", "b", "c", "d", "e"].map(song);
const ids = (list) => list.map((s) => s._id);
const noShuffle = () => [];

// Linear queue, repeat off: upcoming is the tail, user queue excluded from it.
{
  const s = getQueueSections({
    queue,
    userQueue: [song("d")],
    currentSong: queue[1],
    currentIndex: 1,
    repeatMode: "off",
    isShuffle: false,
    shuffleHistory: [],
    shufflePointer: -1,
    getNextSongsInShuffle: noShuffle,
  });
  assert.equal(s.current._id, "b");
  assert.deepEqual(ids(s.userAdded), ["d"]);
  assert.deepEqual(ids(s.upcoming), ["c", "e"]);
}

// repeat all wraps; repeat one shows nothing upcoming.
{
  const base = {
    queue,
    userQueue: [],
    currentSong: queue[3],
    currentIndex: 3,
    isShuffle: false,
    shuffleHistory: [],
    shufflePointer: -1,
    getNextSongsInShuffle: noShuffle,
  };
  assert.deepEqual(ids(getQueueSections({ ...base, repeatMode: "all" }).upcoming), ["e", "a", "b", "c"]);
  assert.deepEqual(getQueueSections({ ...base, repeatMode: "one" }).upcoming, []);
}

// Shuffle: upcoming follows shuffleHistory after the pointer.
const shuffleHistory = [2, 0, 4, 1, 3]; // c a e b d
const shuffled = {
  queue,
  userQueue: [],
  currentSong: queue[2],
  currentIndex: 2,
  repeatMode: "off",
  isShuffle: true,
  shuffleHistory,
  shufflePointer: 0,
  getNextSongsInShuffle: noShuffle,
};
{
  const s = getQueueSections(shuffled);
  assert.deepEqual(ids(s.upcoming), ["a", "e", "b", "d"]);
}

// Drag in shuffle mode rewrites the shuffle order via the callbacks only.
{
  let written = null;
  const calls = [];
  const record = (name) => (...args) => calls.push([name, ...args]);
  applyQueueDragReorder({
    activeId: "b",
    overId: "a",
    sections: getQueueSections(shuffled),
    queue,
    isShuffle: true,
    moveSongInQueue: record("moveSongInQueue"),
    moveSongInUserQueue: record("moveSongInUserQueue"),
    promoteUpcomingToUserQueue: record("promote"),
    demoteUserQueueToUpcoming: record("demote"),
    getShuffleHistory: () => shuffleHistory,
    setShuffleHistory: (next) => {
      written = next;
    },
    getPlaybackOrderIds: () => null,
    setPlaybackOrderIds: () => assert.fail("no smart shuffle order here"),
  });
  assert.deepEqual(calls, []);
  assert.deepEqual(written, [2, 1, 0, 4, 3]); // c b a e d
  assert.deepEqual(shuffleHistory, [2, 0, 4, 1, 3], "input not mutated");
}

// Linear drag calls the store action; current song is not draggable.
{
  const calls = [];
  const record = (name) => (...args) => calls.push([name, ...args]);
  const params = {
    sections: getQueueSections({ ...shuffled, isShuffle: false, shuffleHistory: [], currentIndex: 0, currentSong: queue[0] }),
    queue,
    isShuffle: false,
    moveSongInQueue: record("move"),
    moveSongInUserQueue: record("moveUser"),
    promoteUpcomingToUserQueue: record("promote"),
    demoteUserQueueToUpcoming: record("demote"),
    getShuffleHistory: () => assert.fail("not used outside shuffle"),
    setShuffleHistory: () => assert.fail("not used outside shuffle"),
    getPlaybackOrderIds: () => null,
    setPlaybackOrderIds: () => assert.fail("not used without smart shuffle"),
  };
  applyQueueDragReorder({ ...params, activeId: "d", overId: "b" });
  // Drop-zone id is not a song, so the early guard returns (same as before the
  // move; the web has no drop zone using it).
  applyQueueDragReorder({ ...params, activeId: "c", overId: USER_QUEUE_DROP_ID });
  applyQueueDragReorder({ ...params, activeId: "a", overId: "b" }); // current: ignored
  assert.deepEqual(calls, [
    ["move", 3, 1],
  ]);
}

// Smart shuffle: upcoming follows playbackOrderIds, so the drag rewrites it.
{
  let order = ["c", "a", "e", "b", "d"];
  const params = { ...shuffled, shuffleHistory: [], playbackOrderIds: order, playbackPointer: 0 };
  applyQueueDragReorder({
    activeId: "b",
    overId: "a",
    sections: getQueueSections(params),
    queue,
    isShuffle: true,
    moveSongInQueue: () => assert.fail("queue stays"),
    moveSongInUserQueue: () => assert.fail("user queue stays"),
    promoteUpcomingToUserQueue: () => assert.fail("no promote"),
    demoteUserQueueToUpcoming: () => assert.fail("no demote"),
    getShuffleHistory: () => [],
    setShuffleHistory: () => assert.fail("shuffle history stays"),
    getPlaybackOrderIds: () => order,
    setPlaybackOrderIds: (next) => {
      order = next;
    },
  });
  assert.deepEqual(order, ["c", "b", "a", "e", "d"]);
  assert.deepEqual(ids(getQueueSections({ ...params, playbackOrderIds: order }).upcoming), ["b", "a", "e", "d"]);
}

console.log("ok");
