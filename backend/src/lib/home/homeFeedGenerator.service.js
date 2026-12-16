import mongoose from "mongoose";
import { HomeFeed } from "../../models/homeFeed.model.js";
import { ListenHistory } from "../../models/listenHistory.model.js";
import { Playlist } from "../../models/playlist.model.js";
import { Song } from "../../models/song.model.js";
import { GenreNode } from "../../models/genreNode.model.js";
import { MoodContext } from "../../models/moodContext.model.js";
import { SavedAlbum } from "../../models/savedAlbum.model.js";
import { FollowedArtist } from "../../models/followedArtist.model.js";
import { GENERATED_PLAYLIST_TYPES } from "../../constants/playlistTypes.js";
import { loadMixCatalog, loadTasteSignals, toSeeds } from "../recommendations/mixBuilder.service.js";
import { seedWeights } from "../recommendations/tasteClusters.js";
import { pickByShare, rankByVibe, rootGroups } from "../recommendations/recommendV2.js";

const QUICK_PICKS_LIMIT = 12;
const TOP_MIXES_LIMIT = 12;
const MIX_HISTORY_LIMIT = 150;
const ALBUMS_LIMIT = 12;
const ARTISTS_LIMIT = 12;

const GLOBAL_MIX_TYPES = ["GENRE_MIX", "MOOD_MIX"];

const MADE_FOR_YOU_TYPES = GENERATED_PLAYLIST_TYPES.filter(
  (type) => !GLOBAL_MIX_TYPES.includes(type),
);

const toObjectId = (id) => new mongoose.Types.ObjectId(id);

/**
 * The user's taste as the mix builder sees it. A user with nothing played or liked yet speaks
 * through the artists picked at onboarding.
 */
const loadTaste = async (userId) => {
  const [catalog, signals, followed] = await Promise.all([
    loadMixCatalog(),
    loadTasteSignals(userId),
    FollowedArtist.find({ user: userId }).select("artist").lean(),
  ]);
  let { seeds, disliked } = toSeeds(catalog, seedWeights(signals), signals);
  const followedIds = new Set(followed.map((f) => String(f.artist)));
  if (!seeds.length) {
    seeds = catalog
      .filter((s) => s.confident && s.artists.some((a) => followedIds.has(a)))
      .map((song) => ({ song, w: 1 }));
  }
  const listened = new Set(signals.listens.map((l) => String(l.song)));
  const recent = signals.listens.slice(0, 80).map((l) => String(l.song));
  const ranked = rankByVibe(seeds, catalog, { exclude: new Set([...recent, ...disliked]) });
  return { catalog, ranked, groups: rootGroups(seeds), listened, followedIds };
};

/** What the global mixes point at, and how to count a history against genre nodes. */
const loadV2MixSources = async () => {
  const [nodes, contexts, catalog] = await Promise.all([
    GenreNode.find().select("slug").lean(),
    MoodContext.find().select("_id").lean(),
    loadMixCatalog(),
  ]);
  const idBySlug = new Map(nodes.map((n) => [n.slug, String(n._id)]));
  const bySong = new Map(catalog.map((s) => [s.id, s]));
  return {
    sourceIds: [...nodes, ...contexts].map((x) => x._id),
    nodeCounts: (entries) => {
      const counts = new Map();
      for (const entry of entries) {
        const song = bySong.get(String(entry.song._id));
        for (const slug of new Set([song?.root, song?.style])) {
          const id = idBySlug.get(slug);
          if (id) counts.set(id, (counts.get(id) || 0) + 1);
        }
      }
      return counts;
    },
  };
};

const findTrendingSongIds = async (limit) => {
  const sevenDaysAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);

  const trending = await ListenHistory.aggregate([
    { $match: { listenedAt: { $gte: sevenDaysAgo } } },
    { $group: { _id: "$song", listenCount: { $sum: 1 } } },
    { $sort: { listenCount: -1 } },
    { $limit: limit },
    { $project: { _id: 1 } },
  ]);

  if (trending.length) {
    return trending.map((item) => item._id);
  }

  const fallback = await Song.find()
    .sort({ playCount: -1 })
    .limit(limit)
    .select("_id")
    .lean();

  return fallback.map((song) => song._id);
};

/** Songs closest to the taste, each root of it getting its share, without what was just played. */
export const generateQuickPicks = async (userId, taste) => {
  const { ranked, groups } = taste ?? (await loadTaste(userId));
  // A wider shelf than shown, drawn at random: the feed is rebuilt several times a day.
  const picks = pickByShare(ranked, groups, { limit: QUICK_PICKS_LIMIT * 3 })
    .map((r) => ({ id: r.song.id, order: Math.random() }))
    .sort((a, b) => a.order - b.order)
    .slice(0, QUICK_PICKS_LIMIT)
    .map((r) => toObjectId(r.id));
  return picks.length ? picks : findTrendingSongIds(QUICK_PICKS_LIMIT);
};

export const generateMadeForYou = async (userId) => {
  const playlists = await Playlist.find({
    madeFor: userId,
    type: { $in: MADE_FOR_YOU_TYPES },
  })
    .select("_id")
    .sort({ lastGeneratedAt: -1, updatedAt: -1 })
    .lean();

  return playlists.map((playlist) => playlist._id);
};

export const generateYourTopMixes = async (userId) => {
  const ownerId = toObjectId(userId);

  const listenHistory = await ListenHistory.find({ user: ownerId })
    .sort({ listenedAt: -1 })
    .limit(MIX_HISTORY_LIMIT)
    .populate({ path: "song", select: "_id" })
    .lean();

  const validHistory = listenHistory.filter((entry) => entry.song);
  // v2 mixes point at genre nodes and contexts; the old ones, until cleaned up, are not shown.
  const v2 = await loadV2MixSources();
  const globalMixes = await Playlist.find({
    type: { $in: GLOBAL_MIX_TYPES },
    owner: null,
    isPublic: true,
    sourceId: { $in: v2.sourceIds },
  })
    .select("_id type sourceId")
    .lean();

  if (!globalMixes.length) return [];

  // Contexts are not tags on songs, so only genre mixes get a score.
  const nodeCounts = v2.nodeCounts(validHistory);
  const scoreMix = (mix) => nodeCounts.get(String(mix.sourceId)) || 0;

  const scored = globalMixes
    .map((mix) => ({ _id: mix._id, score: scoreMix(mix) }))
    .sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      return a._id.toString().localeCompare(b._id.toString());
    });

  const withSignal = scored.filter((item) => item.score > 0);
  const ordered = withSignal.length ? withSignal : scored;

  return ordered.slice(0, TOP_MIXES_LIMIT).map((item) => item._id);
};

/** Albums of the songs closest to the taste, without the saved and the recently played ones. */
export const generateAlbumsYouMightLike = async (userId, taste) => {
  const { ranked, groups } = taste ?? (await loadTaste(userId));
  const [saved, history] = await Promise.all([
    SavedAlbum.find({ user: userId }).select("album").lean(),
    ListenHistory.find({ user: userId })
      .sort({ listenedAt: -1 })
      .limit(100)
      .populate({ path: "song", select: "albumId" })
      .lean(),
  ]);
  const taken = new Set([
    ...saved.map((x) => String(x.album)),
    ...history.map((x) => String(x.song?.albumId)),
  ]);
  const firstPerAlbum = ranked.filter(({ song }) => {
    if (!song.albumId || taken.has(song.albumId)) return false;
    taken.add(song.albumId);
    return true;
  });
  return pickByShare(firstPerAlbum, groups, { limit: ALBUMS_LIMIT }).map((r) =>
    toObjectId(r.song.albumId),
  );
};

/** Artists of the songs closest to the taste that the user neither follows nor has played. */
export const generateArtistsYouMightLike = async (userId, taste) => {
  const { catalog, ranked, groups, listened, followedIds } = taste ?? (await loadTaste(userId));
  const known = new Set(followedIds);
  for (const song of catalog) if (listened.has(song.id)) song.artists.forEach((a) => known.add(a));
  const unknown = ranked.filter(({ song }) => !known.has(song.artists[0]));
  return pickByShare(unknown, groups, { limit: ARTISTS_LIMIT, maxPerArtist: 1 }).map((r) =>
    toObjectId(r.song.artists[0]),
  );
};

export const orderByIds = (documents, orderedIds) => {
  if (!orderedIds?.length) return [];
  const docMap = new Map(
    (documents || []).map((doc) => [doc._id.toString(), doc]),
  );
  return orderedIds
    .map((id) => docMap.get(id.toString()))
    .filter(Boolean);
};

export const generateHomeFeedForUser = async (userId) => {
  const taste = await loadTaste(userId);
  const now = new Date();

  const [songIds, madeForYouIds, topMixIds, albumIds, artistIds] =
    await Promise.all([
      generateQuickPicks(userId, taste),
      generateMadeForYou(userId),
      generateYourTopMixes(userId),
      generateAlbumsYouMightLike(userId, taste),
      generateArtistsYouMightLike(userId, taste),
    ]);

  await HomeFeed.findOneAndUpdate(
    { userId },
    {
      $set: {
        generatedAt: now,
        quickPicks: { songIds, updatedAt: now },
        madeForYou: { playlistIds: madeForYouIds, updatedAt: now },
        yourTopMixes: { playlistIds: topMixIds, updatedAt: now },
        albumsYouMightLike: { albumIds, updatedAt: now },
        artistsYouMightLike: { artistIds, updatedAt: now },
      },
    },
    { upsert: true, setDefaultsOnInsert: true },
  );

  return {
    userId,
    generatedAt: now,
    quickPicks: songIds,
    madeForYou: madeForYouIds,
    yourTopMixes: topMixIds,
    albumsYouMightLike: albumIds,
    artistsYouMightLike: artistIds,
  };
};
