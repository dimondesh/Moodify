import redisClient from "../core/redis.js";
import { TRENDING_CACHE_TTL } from "../../constants/cache.js";
import { ListenHistory } from "../../models/listenHistory.model.js";
import { Song } from "../../models/song.model.js";
import { Album } from "../../models/album.model.js";
import { Artist } from "../../models/artist.model.js";
import { capPerArtist } from "./capPerArtist.js";

const DEFAULT_LIMIT = 12;
const MAX_PER_ARTIST = 2;
/** Songs or albums looked at for each one shown, as the artist cap drops many. */
const CANDIDATES_PER_ITEM = 10;
const TREND_LOOKBACK_MS = 7 * 24 * 60 * 60 * 1000;

const SONG_MINIMAL_SELECT =
  "_id title artist albumId images coverAccentHex duration playCount explicit";

const ALBUM_SONG_SELECT =
  "_id title images coverAccentHex duration playCount albumId createdAt discNumber trackNumber explicit";

export const TRENDING_REDIS_KEYS = {
  songs: "trending:v2:songs",
  artists: "trending:v2:artists",
  albums: "trending:v2:albums",
};

const getTrendLookbackDate = () => new Date(Date.now() - TREND_LOOKBACK_MS);

const attachSongsToAlbums = async (albums) => {
  if (!albums.length) return albums;

  const albumIds = albums.map((album) => album._id);
  const songs = await Song.find({ albumId: { $in: albumIds } })
    .select(ALBUM_SONG_SELECT)
    .populate({
      path: "artist",
      model: "Artist",
      select: "name images",
    })
    .sort({ discNumber: 1, trackNumber: 1, createdAt: 1 })
    .lean();

  const songsByAlbumId = new Map();
  for (const song of songs) {
    if (!song.albumId) continue;
    const albumKey = song.albumId.toString();
    if (!songsByAlbumId.has(albumKey)) {
      songsByAlbumId.set(albumKey, []);
    }
    songsByAlbumId.get(albumKey).push(song);
  }

  return albums.map((album) => ({
    ...album,
    songs: songsByAlbumId.get(album._id.toString()) || [],
  }));
};

const orderDocumentsByIds = (documents, orderedIds) => {
  const docMap = new Map(
    documents.map((doc) => [doc._id.toString(), doc]),
  );
  return orderedIds
    .map((id) => docMap.get(id.toString()))
    .filter(Boolean);
};

/**
 * Ids by how many different people played them in the last week, plays only break ties:
 * one listener repeating an album counts once. `field` is "_id" (the song itself),
 * "albumId" or "artist" of the song.
 */
const rankByListeners = async (field, limit) => {
  const rows = await ListenHistory.aggregate([
    { $match: { listenedAt: { $gte: getTrendLookbackDate() } } },
    // Per song first, so that each song is looked up once.
    { $group: { _id: { song: "$song", user: "$user" }, plays: { $sum: 1 } } },
    {
      $group: {
        _id: "$_id.song",
        users: { $push: { user: "$_id.user", plays: "$plays" } },
      },
    },
    {
      $lookup: {
        from: "songs",
        localField: "_id",
        foreignField: "_id",
        pipeline: [{ $project: { artist: 1, albumId: 1 } }],
        as: "songDoc",
      },
    },
    { $unwind: "$songDoc" },
    { $unwind: `$songDoc.${field}` },
    { $unwind: "$users" },
    {
      $group: {
        _id: { id: `$songDoc.${field}`, user: "$users.user" },
        plays: { $sum: "$users.plays" },
      },
    },
    {
      $group: {
        _id: "$_id.id",
        listeners: { $sum: 1 },
        plays: { $sum: "$plays" },
      },
    },
    { $sort: { listeners: -1, plays: -1, _id: 1 } },
    { $limit: limit },
  ]);
  return rows.map((row) => row._id);
};

/** Trending songs in order, then the most played ones, two per artist at most. */
export const aggregateTrendingSongs = async (limit = DEFAULT_LIMIT) => {
  const [trendingIds, popular] = await Promise.all([
    rankByListeners("_id", limit * CANDIDATES_PER_ITEM),
    Song.find()
      .sort({ playCount: -1, _id: 1 })
      .limit(limit * CANDIDATES_PER_ITEM)
      .select("_id")
      .lean(),
  ]);
  const ids = [...trendingIds, ...popular.map((song) => song._id)];

  const songs = await Song.find({ _id: { $in: ids } })
    .select(SONG_MINIMAL_SELECT)
    .populate("artist", "name images")
    .lean();

  return capPerArtist(orderDocumentsByIds(songs, ids), {
    max: MAX_PER_ARTIST,
    limit,
  });
};

export const aggregateTrendingArtists = async (limit = DEFAULT_LIMIT) => {
  let ids = await rankByListeners("artist", limit * 2);

  if (ids.length === 0) {
    const fallback = await Song.aggregate([
      { $unwind: "$artist" },
      {
        $group: {
          _id: "$artist",
          totalPlayCount: { $sum: { $ifNull: ["$playCount", 0] } },
        },
      },
      { $sort: { totalPlayCount: -1 } },
      { $limit: limit },
    ]);
    ids = fallback.map((item) => item._id);
  }

  const artists = await Artist.find({ _id: { $in: ids } }).lean();
  return orderDocumentsByIds(artists, ids).slice(0, limit);
};

/** Trending albums in order, then the newest ones, two per artist at most. */
export const aggregateTrendingAlbums = async (limit = DEFAULT_LIMIT) => {
  const [trendingIds, newest] = await Promise.all([
    rankByListeners("albumId", limit * CANDIDATES_PER_ITEM),
    Album.find()
      .sort({ createdAt: -1 })
      .limit(limit * CANDIDATES_PER_ITEM)
      .select("_id")
      .lean(),
  ]);
  const ids = [...trendingIds, ...newest.map((album) => album._id)];

  const albums = await Album.find({ _id: { $in: ids } })
    .populate("artist", "name images")
    .lean();

  return attachSongsToAlbums(
    capPerArtist(orderDocumentsByIds(albums, ids), {
      max: MAX_PER_ARTIST,
      limit,
    }),
  );
};

const readTrendingFromRedis = async (key) => {
  if (!redisClient.isOpen) return null;

  try {
    const cached = await redisClient.get(key);
    return cached ? JSON.parse(cached) : null;
  } catch (err) {
    console.error(`[TrendingService] Redis read failed for ${key}:`, err);
    return null;
  }
};

const writeTrendingToRedis = async (key, data) => {
  if (!redisClient.isOpen) return;

  try {
    await redisClient.setEx(key, TRENDING_CACHE_TTL, JSON.stringify(data));
  } catch (err) {
    console.error(`[TrendingService] Redis write failed for ${key}:`, err);
  }
};

export const getTrendingSongs = async (limit = DEFAULT_LIMIT) => {
  const cached = await readTrendingFromRedis(TRENDING_REDIS_KEYS.songs);
  if (cached) return cached.slice(0, limit);

  const fresh = await aggregateTrendingSongs(Math.max(limit, DEFAULT_LIMIT));
  await writeTrendingToRedis(TRENDING_REDIS_KEYS.songs, fresh);
  return fresh.slice(0, limit);
};

export const getTrendingArtists = async (limit = DEFAULT_LIMIT) => {
  const cached = await readTrendingFromRedis(TRENDING_REDIS_KEYS.artists);
  if (cached) return cached.slice(0, limit);

  const fresh = await aggregateTrendingArtists(Math.max(limit, DEFAULT_LIMIT));
  await writeTrendingToRedis(TRENDING_REDIS_KEYS.artists, fresh);
  return fresh.slice(0, limit);
};

export const getTrendingAlbums = async (limit = DEFAULT_LIMIT) => {
  const cached = await readTrendingFromRedis(TRENDING_REDIS_KEYS.albums);
  if (cached) return cached.slice(0, limit);

  const fresh = await aggregateTrendingAlbums(Math.max(limit, DEFAULT_LIMIT));
  await writeTrendingToRedis(TRENDING_REDIS_KEYS.albums, fresh);
  return fresh.slice(0, limit);
};

export const warmTrendingCache = async (limit = DEFAULT_LIMIT) => {
  const [trendingSongs, trendingArtists, trendingAlbums] = await Promise.all([
    aggregateTrendingSongs(limit),
    aggregateTrendingArtists(limit),
    aggregateTrendingAlbums(limit),
  ]);

  await Promise.all([
    writeTrendingToRedis(TRENDING_REDIS_KEYS.songs, trendingSongs),
    writeTrendingToRedis(TRENDING_REDIS_KEYS.artists, trendingArtists),
    writeTrendingToRedis(TRENDING_REDIS_KEYS.albums, trendingAlbums),
  ]);

  return { trendingSongs, trendingArtists, trendingAlbums };
};
