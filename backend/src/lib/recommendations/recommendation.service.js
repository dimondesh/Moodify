// backend/src/lib/recommendation.service.js
import mongoose from "mongoose";
import { Album } from "../../models/album.model.js";
import { Artist } from "../../models/artist.model.js";
import { Playlist } from "../../models/playlist.model.js";
import { Song } from "../../models/song.model.js";
import { ListenHistory } from "../../models/listenHistory.model.js";
import { LikedSong } from "../../models/likedSong.model.js";
import { LIKED_PLAYLIST_ID } from "../../constants/playlistTypes.js";
import { orderForMix } from "./mixOrder.js";
import { cosineSimilarity } from "./cosineSimilarity.js";
import { loadMixCatalog, loadTasteSignals, toSeeds } from "./mixBuilder.service.js";
import { trackSongIds } from "../playlists/playlistTracks.js";
import { rankByVibe } from "./recommendV2.js";
import {
  EMBEDDING_DIM,
  ARTIST_TOP_TRACKS_LIMIT,
} from "../../constants/embedding.js";

const extractValidEmbeddings = (songs) =>
  songs
    .map((s) => s.audioFeatures?.embedding)
    .filter((e) => Array.isArray(e) && e.length === EMBEDDING_DIM);

const normalizeEmbedding = (vec) => {
  let norm = 0;
  for (let i = 0; i < vec.length; i++) {
    norm += vec[i] * vec[i];
  }
  norm = Math.sqrt(norm);
  if (norm === 0) return vec;
  return vec.map((v) => v / norm);
};

/** Mean pooling of 50d track vectors + L2 normalization (same as embedding service output). */
export const meanPoolEmbeddings = (vectors) => {
  const valid = vectors.filter(
    (v) => Array.isArray(v) && v.length === EMBEDDING_DIM,
  );
  if (valid.length === 0) return null;

  const sum = new Array(EMBEDDING_DIM).fill(0);
  for (const vec of valid) {
    for (let i = 0; i < EMBEDDING_DIM; i++) {
      sum[i] += vec[i];
    }
  }
  const n = valid.length;
  for (let i = 0; i < EMBEDDING_DIM; i++) {
    sum[i] /= n;
  }
  return normalizeEmbedding(sum);
};

export const computeAlbumEmbedding = async (albumId) => {
  if (!albumId) return null;
  const songs = await Song.find({ albumId })
    .select("audioFeatures.embedding")
    .lean();
  return meanPoolEmbeddings(extractValidEmbeddings(songs));
};

export const computePlaylistEmbedding = async (playlistId) => {
  if (!playlistId) return null;
  const playlist = await Playlist.findById(playlistId).select("tracks").lean();
  const songIds = trackSongIds(playlist);
  if (!songIds.length) return null;

  const songs = await Song.find({ _id: { $in: songIds } })
    .select("audioFeatures.embedding")
    .lean();
  return meanPoolEmbeddings(extractValidEmbeddings(songs));
};

export const computeArtistEmbedding = async (artistId) => {
  if (!artistId) return null;
  const songs = await Song.find({ artist: artistId })
    .select("audioFeatures.embedding")
    .sort({ playCount: -1 })
    .limit(ARTIST_TOP_TRACKS_LIMIT)
    .lean();
  return meanPoolEmbeddings(extractValidEmbeddings(songs));
};

export const updateAlbumEmbedding = async (albumId) => {
  if (!albumId) return;
  try {
    const embedding = await computeAlbumEmbedding(albumId);
    await Album.updateOne({ _id: albumId }, { $set: { embedding } });
  } catch (error) {
    console.error("updateAlbumEmbedding:", error);
  }
};

export const updatePlaylistEmbedding = async (playlistId) => {
  if (!playlistId) return;
  try {
    const embedding = await computePlaylistEmbedding(playlistId);
    await Playlist.updateOne({ _id: playlistId }, { $set: { embedding } });
  } catch (error) {
    console.error("updatePlaylistEmbedding:", error);
  }
};

export const updateArtistEmbedding = async (artistId) => {
  if (!artistId) return;
  try {
    const embedding = await computeArtistEmbedding(artistId);
    await Artist.updateOne({ _id: artistId }, { $set: { embedding } });
  } catch (error) {
    console.error("updateArtistEmbedding:", error);
  }
};

export { cosineSimilarity };

const MAX_EXCLUDE_IDS = 200;

const parseValidExcludeIds = (excludeIds) => {
  if (!Array.isArray(excludeIds)) return [];
  return excludeIds
    .filter((id) => id && mongoose.Types.ObjectId.isValid(id))
    .slice(0, MAX_EXCLUDE_IDS)
    .map((id) => new mongoose.Types.ObjectId(id));
};

const getCandidateArtistIds = (candidate) =>
  (candidate.artist || []).map((a) => (a._id || a).toString());

export const buildRepeatContext = async ({
  userId,
  excludeIds = [],
  repeatMode = "default",
  currentSong,
}) => {
  const validExcludeIds = parseValidExcludeIds(excludeIds);
  const currentArtistIds = (currentSong.artist || []).map((a) => a.toString());
  const sessionArtistIds = new Set(currentArtistIds);

  if (validExcludeIds.length > 0) {
    const excludedSongs = await Song.find({ _id: { $in: validExcludeIds } })
      .select("artist albumId")
      .lean();
    for (const song of excludedSongs) {
      for (const artistId of song.artist || []) {
        sessionArtistIds.add(artistId.toString());
      }
    }
  }

  const context = {
    userId,
    validExcludeIds,
    currentArtistIds,
    sessionArtistIds: [...sessionArtistIds],
    repeatMode,
    recentSongPenalties: new Map(),
    recentArtistPenalties: new Map(),
    recentAlbumPenalties: new Map(),
  };

  if (repeatMode === "fewerRepeats" && userId) {
    const listenHistory = await ListenHistory.find({ user: userId })
      .sort({ listenedAt: -1 })
      .limit(80)
      .populate({ path: "song", select: "artist albumId" })
      .lean();

    listenHistory.forEach((entry, index) => {
      if (!entry.song) return;
      const songId = entry.song._id.toString();
      const isRecent = index < 20;
      const songPenalty = isRecent ? 2.0 : 0.8;
      context.recentSongPenalties.set(
        songId,
        Math.max(context.recentSongPenalties.get(songId) || 0, songPenalty),
      );

      for (const artistId of entry.song.artist || []) {
        const aid = artistId.toString();
        const artistPenalty = isRecent ? 0.5 : 0.2;
        context.recentArtistPenalties.set(
          aid,
          Math.max(
            context.recentArtistPenalties.get(aid) || 0,
            artistPenalty,
          ),
        );
      }

      if (entry.song.albumId) {
        context.recentAlbumPenalties.set(entry.song.albumId.toString(), 0.1);
      }
    });
  }

  return context;
};

const pickVibeMatchTracks = (
  scoredCandidates,
  limit,
  repeatMode,
  maxPool = limit * 4,
) => {
  if (scoredCandidates.length === 0) return [];

  const temperature = repeatMode === "fewerRepeats" ? 0.25 : 0.4;
  const poolSize = Math.min(scoredCandidates.length, maxPool);
  const pool = scoredCandidates.slice(0, poolSize);
  const picked = [];
  const usedArtistIds = new Set();
  let remaining = [...pool];

  while (picked.length < limit && remaining.length > 0) {
    let candidates = remaining;
    if (repeatMode === "fewerRepeats" && picked.length > 0) {
      const filtered = remaining.filter((c) => {
        const artistIds = getCandidateArtistIds(c);
        return !artistIds.some((id) => usedArtistIds.has(id));
      });
      if (filtered.length > 0) candidates = filtered;
    }

    const weights = candidates.map((c) => Math.exp(-c.score / temperature));
    const totalWeight = weights.reduce((a, b) => a + b, 0);

    if (totalWeight === 0) {
      const selected = candidates[0];
      picked.push(selected);
      for (const artistId of getCandidateArtistIds(selected)) {
        usedArtistIds.add(artistId);
      }
      remaining = remaining.filter(
        (c) => c._id.toString() !== selected._id.toString(),
      );
      continue;
    }

    let r = Math.random() * totalWeight;
    let selectedIndex = 0;
    for (let i = 0; i < weights.length; i++) {
      r -= weights[i];
      if (r <= 0) {
        selectedIndex = i;
        break;
      }
    }

    const selected = candidates[selectedIndex];
    picked.push(selected);
    for (const artistId of getCandidateArtistIds(selected)) {
      usedArtistIds.add(artistId);
    }
    remaining = remaining.filter(
      (c) => c._id.toString() !== selected._id.toString(),
    );
  }

  return picked.map(({ score: _score, ...song }) => song);
};

/** Candidates loaded from the database out of the ranking. */
const RANKED_POOL = 150;

/**
 * The ranking behind Vibe Match, Smart Shuffle and playlist recommendations: hard filters and
 * closeness to the seed songs by MuQ-MuLan, plus the repeat penalties. Lower score is better.
 * Empty when the seeds have no features or tags (a fresh upload) or nothing passes.
 */
const scoreByVibe = async (seedIds, repeatContext) => {
  const catalog = await loadMixCatalog();
  const wanted = new Set(seedIds.map(String));
  const seeds = catalog.filter((s) => wanted.has(s.id)).map((song) => ({ song, w: 1 }));
  const exclude = new Set(repeatContext.validExcludeIds?.map(String) ?? []);
  // A signed-in listener's rejections: never their rejected songs, less of what sounds like them.
  const taste = repeatContext.userId
    ? toSeeds(catalog, await loadTasteSignals(repeatContext.userId))
    : null;
  taste?.disliked.forEach((id) => exclude.add(id));
  const ranked = rankByVibe(seeds, catalog, { exclude, dislikes: taste?.dislikes }).slice(0, RANKED_POOL);
  if (!ranked.length) return [];

  const relevance = new Map(ranked.map((r) => [r.song.id, r.relevance]));
  const songs = await Song.find({ _id: { $in: [...relevance.keys()] } })
    .populate([
      { path: "artist", select: "name images" },
      { path: "albumId", select: "title images" },
    ])
    .lean();

  return songs
    .map((song) => ({
      ...song,
      score: applySmartShuffleRepeatPenalties(
        1 - relevance.get(String(song._id)),
        song,
        repeatContext,
      ),
    }))
    .sort((a, b) => a.score - b.score);
};

export const getVibeMatchTracks = async (
  currentSongId,
  limit = 10,
  options = {},
) => {
  const {
    excludeIds = [],
    repeatMode = "default",
    userId = null,
    // Song these will play after: ordered (and picked) for AutoMix transitions.
    mixAfterId = null,
  } = options;

  const currentSong = await Song.findById(currentSongId).lean();
  if (!currentSong) return [];

  const pick = async (scored) => {
    if (!mixAfterId) return pickVibeMatchTracks(scored, limit, repeatMode);
    // Twice as many to choose from, out of the same most similar ones.
    const [from, picked] = await Promise.all([
      mixAfterId === currentSong._id.toString()
        ? currentSong
        : Song.findById(mixAfterId)
            .select("artist audioFeatures.camelot")
            .lean(),
      pickVibeMatchTracks(scored, limit * 2, repeatMode, limit * 4),
    ]);
    return orderForMix(from ?? currentSong, picked, limit);
  };

  const repeatContext = await buildRepeatContext({
    userId,
    excludeIds,
    repeatMode,
    currentSong,
  });

  let scored = await scoreByVibe([currentSong._id], repeatContext);
  // No features or tags yet: the artist's other songs, so that the queue does not stop.
  if (!scored.length) {
    const others = await Song.find({
      artist: { $in: currentSong.artist },
      _id: { $nin: [currentSong._id, ...repeatContext.validExcludeIds] },
    })
      .limit(limit * 4)
      .populate("artist", "name images")
      .lean();
    scored = others.map((song) => ({ ...song, score: Math.random() }));
    scored.sort((x, y) => x.score - y.score);
  }
  // Vibe Match answers with albumId as an id, not a document.
  return pick(scored.map((s) => ({ ...s, albumId: s.albumId?._id ?? s.albumId })));
};

const formatPlaylistRecommendationSong = (song) => ({
  _id: song._id.toString(),
  title: song.title,
  images: song.images || [],
  coverAccentHex: song.coverAccentHex ?? null,
  duration: song.duration,
  playCount: song.playCount ?? 0,
  albumId: song.albumId?._id
    ? song.albumId._id.toString()
    : song.albumId
      ? song.albumId.toString()
      : null,
  albumTitle: song.albumId?.title ?? null,
  artist: song.artist
    ? song.artist.map((a) => ({
        _id: a._id.toString(),
        name: a.name,
        images: a.images || [],
      }))
    : [],
});

export const getPlaylistEmbeddingRecommendations = async (
  playlistId,
  limit = 10,
) => {
  try {
    const playlist = await Playlist.findById(playlistId).select("tracks").lean();
    const songIds = trackSongIds(playlist);
    if (songIds.length <= 3) {
      return null;
    }

    const repeatContext = await buildRepeatContext({
      excludeIds: songIds.map(String),
      currentSong: {},
    });
    const scored = await scoreByVibe(songIds, repeatContext);
    if (!scored.length) return null;

    // A different draw every time out of the closest twice as many.
    return scored
      .slice(0, limit * 2)
      .sort(() => 0.5 - Math.random())
      .slice(0, limit)
      .map(({ score: _score, ...song }) => formatPlaylistRecommendationSong(song));
  } catch (error) {
    console.error("getPlaylistEmbeddingRecommendations:", error);
    return null;
  }
};

const applySmartShuffleRepeatPenalties = (score, candidate, repeatContext) => {
  let nextScore = score;
  const candidateArtistIds = getCandidateArtistIds(candidate);

  for (const artistId of candidateArtistIds) {
    if (repeatContext.currentArtistIds.includes(artistId)) {
      nextScore += 0.3;
      break;
    }
  }

  let sessionArtistPenalty = 0;
  for (const artistId of candidateArtistIds) {
    if (
      repeatContext.sessionArtistIds.includes(artistId) &&
      !repeatContext.currentArtistIds.includes(artistId)
    ) {
      sessionArtistPenalty += 0.15;
    }
  }
  nextScore += Math.min(sessionArtistPenalty, 0.45);

  const candidateId = candidate._id.toString();
  if (repeatContext.recentSongPenalties.has(candidateId)) {
    nextScore += repeatContext.recentSongPenalties.get(candidateId);
  }

  for (const artistId of candidateArtistIds) {
    if (repeatContext.recentArtistPenalties.has(artistId)) {
      nextScore += repeatContext.recentArtistPenalties.get(artistId);
    }
  }

  if (candidate.albumId) {
    const albumId = (candidate.albumId._id || candidate.albumId).toString();
    if (repeatContext.recentAlbumPenalties.has(albumId)) {
      nextScore += repeatContext.recentAlbumPenalties.get(albumId);
    }
  }

  return nextScore;
};

async function resolveSmartShuffleSource(playlistId, userId) {
  if (playlistId === LIKED_PLAYLIST_ID) {
    if (!userId) return null;
    const songIds = await LikedSong.find({ user: userId }).distinct("song");
    return songIds.map(String);
  }
  const playlist = await Playlist.findById(playlistId).select("tracks").lean();
  return trackSongIds(playlist).map(String);
}

/** One-shot smart shuffle mix for a playlist (not infinite radio). */
export const getSmartShuffleTracks = async (
  playlistId,
  { limit = 10, excludeIds = [], repeatMode = "default", userId = null } = {},
) => {
  try {
    const songIds = await resolveSmartShuffleSource(playlistId, userId);
    if (!songIds?.length) return [];

    const inPlaylist = new Set(songIds);
    const allExclude = [
      ...songIds,
      ...(excludeIds || []).map(String).filter((id) => !inPlaylist.has(id)),
    ];
    const anchor = await Song.findById(songIds[0]).select("artist").lean();
    const repeatContext = await buildRepeatContext({
      userId,
      excludeIds: allExclude,
      repeatMode,
      currentSong: anchor ?? {},
    });
    // The playlist itself is excluded whole, past the request's exclude limit.
    repeatContext.validExcludeIds = allExclude;

    const scored = await scoreByVibe(songIds, repeatContext);
    return pickVibeMatchTracks(scored, limit, repeatMode).map(
      formatPlaylistRecommendationSong,
    );
  } catch (error) {
    console.error("getSmartShuffleTracks:", error);
    return [];
  }
};
