/**
 * What a Jam's guest may send to the host's player. Guests can come by link,
 * so nothing of theirs is passed on as is: arguments are checked, and songs
 * are read from the database by id.
 */
const MAX_SONGS = 2000;
const MAX_ORDER = 20_000;

const isId = (value) => typeof value === "string" && /^[a-f0-9]{24}$/i.test(value);
const isIndex = (value) => Number.isInteger(value) && value >= 0;
const isTime = (value) => Number.isFinite(value) && value >= 0;
const isBool = (value) => typeof value === "boolean";
const oneOf = (...values) => (value) => values.includes(value);
const listOf = (check) => (value) =>
  Array.isArray(value) && value.length <= MAX_ORDER && value.every(check);

const SHUFFLE_MODES = ["off", "regular", "smart"];
const CONTEXT_TYPES = [
  "song",
  "album",
  "playlist",
  "artist",
  "mix",
  "generated-playlist",
  "personal-mix",
];

/** Actions with plain arguments: a check for each. */
const PLAIN = {
  setPlaying: [isBool],
  playNext: [],
  playPrevious: [isTime],
  seekToTime: [isTime],
  setRepeatMode: [oneOf("off", "all", "one")],
  setSmartShuffleRepeatMode: [oneOf("default", "fewerRepeats")],
  setAutoplayEnabled: [isBool],
  applyShuffleMode: [oneOf(...SHUFFLE_MODES)],
  toggleInstrumental: [],
  removeFromQueue: [isId],
  clearQueue: [],
  clearUserQueue: [],
  moveSongInQueue: [isIndex, isIndex],
  moveSongInUserQueue: [isIndex, isIndex],
  promoteUpcomingToUserQueue: [isId, isIndex],
  demoteUserQueueToUpcoming: [isId, isId],
};

const cleanContext = (context) => {
  if (!context || !CONTEXT_TYPES.includes(context.type)) return undefined;
  return {
    type: context.type,
    entityId:
      typeof context.entityId === "string" ? context.entityId.slice(0, 100) : undefined,
    entityTitle:
      typeof context.entityTitle === "string"
        ? context.entityTitle.slice(0, 200)
        : undefined,
    supportsSmartShuffle: context.supportsSmartShuffle === true,
  };
};

/**
 * The arguments to pass on, null when they are not right.
 * `loadSongs(ids)` returns the songs in that order, without the missing ones.
 */
export async function prepareCommand(action, args, addedBy, loadSongs) {
  if (typeof action !== "string" || !Array.isArray(args)) return null;

  if (Object.hasOwn(PLAIN, action)) {
    const checks = PLAIN[action];
    return checks.every((check, i) => check(args[i])) ? args.slice(0, checks.length) : null;
  }

  const songs = async (list) => {
    const ids = list.map((song) => song?._id);
    if (ids.length === 0 || ids.length > MAX_SONGS || !ids.every(isId)) return null;
    const found = await loadSongs(ids);
    return found.length > 0 ? found : null;
  };

  switch (action) {
    case "setOrder": {
      const { shuffleHistory, playbackOrderIds } = args[0] ?? {};
      const order = {};
      if (shuffleHistory) {
        if (!listOf(isIndex)(shuffleHistory)) return null;
        order.shuffleHistory = shuffleHistory;
      }
      if (playbackOrderIds) {
        if (!listOf(isId)(playbackOrderIds)) return null;
        order.playbackOrderIds = playbackOrderIds;
      }
      return [order];
    }
    case "setCurrentSong": {
      const found = await songs([args[0]]);
      return found && [found[0]];
    }
    case "addToQueue":
    case "addToQueueNext": {
      const found = await songs([args[0]]);
      return found && [{ ...found[0], jamAddedBy: addedBy }];
    }
    case "addSongsToQueue": {
      const found = Array.isArray(args[0]) ? await songs(args[0]) : null;
      return found && [found.map((song) => ({ ...song, jamAddedBy: addedBy }))];
    }
    case "playAlbum": {
      const [list, index, context, shuffle] = args;
      const found = Array.isArray(list) ? await songs(list) : null;
      if (!found) return null;
      const start = isIndex(index) ? list[index]?._id : null;
      return [
        found,
        Math.max(0, found.findIndex((song) => String(song._id) === start)),
        cleanContext(context),
        ["album", "playlist", "artist"].includes(shuffle?.type) &&
        typeof shuffle.id === "string" &&
        SHUFFLE_MODES.includes(shuffle.mode)
          ? { type: shuffle.type, id: shuffle.id.slice(0, 100), mode: shuffle.mode }
          : null,
      ];
    }
    default:
      return null;
  }
}
