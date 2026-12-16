// backend/src/controller/song.controller.js

import mongoose from "mongoose";
import { Album } from "../models/album.model.js";
import { Song } from "../models/song.model.js";
import { SongMix } from "../models/songMix.model.js";
import {
  ListenHistory,
  coercePlaybackEntityId,
} from "../models/listenHistory.model.js";
import { User } from "../models/user.model.js";
import { PlayEvent, buildPlayEvent } from "../models/playEvent.model.js";
import { getVibeMatchTracks } from "../lib/recommendations/recommendation.service.js";
import {
  getRecentActivityEntities,
  recordRecentActivity,
} from "../lib/activity/recentActivity.service.js";
import { enqueueInstrumentalJob, hasActiveInstrumentalJob } from "../lib/media/instrumentalQueue.service.js";
import { takeInstrumentalSlot } from "../lib/media/instrumentalRateLimit.js";

const SONG_MINIMAL_SELECT =
  "_id title artist albumId images coverAccentHex duration playCount explicit";

const instrumentalPayload = async (song) => {
  const instrumentalAudioUrl = song?.instrumentalAudioUrl || null;
  if (instrumentalAudioUrl) return { status: "ready", instrumentalAudioUrl };
  if (song?._id && (await hasActiveInstrumentalJob(song._id))) {
    return { status: "pending", instrumentalAudioUrl: null };
  }
  return { status: "none", instrumentalAudioUrl: null };
};

export const getAllSongs = async (req, res, next) => {
  try {
    const songs = await Song.find()
      .select(SONG_MINIMAL_SELECT)
      .populate("artist", "name images")
      .lean()
      .sort({ createdAt: -1 });

    res.status(200).json({ songs });
  } catch (error) {
    next(error);
  }
};

export const getQuickPicks = async (
  req,
  res,
  next,
  returnInternal = false,
  limit = 8,
) => {
  try {
    const finalPicks = await getTrendingSongs(req, res, next, true, limit);

    if (returnInternal) return finalPicks;
    return res.json(finalPicks);
  } catch (error) {
    const trendingFallback = await getTrendingSongs(
      req,
      res,
      next,
      true,
      limit,
    );
    if (returnInternal) return trendingFallback;
    return res.json(trendingFallback);
  }
};

export const getTrendingSongs = async (
  req,
  res,
  next,
  returnInternal = false,
  limit = 12,
) => {
  try {
    const sevenDaysAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);

    const trendingSongIdsResult = await ListenHistory.aggregate([
      { $match: { listenedAt: { $gte: sevenDaysAgo } } },
      { $group: { _id: "$song", listenCount: { $sum: 1 } } },
      { $sort: { listenCount: -1 } },
      { $limit: limit * 2 },
      { $project: { _id: 1 } },
    ]);

    const orderedSongIds = trendingSongIdsResult
      .map((item) => item._id)
      .filter((id) => id);
    let finalSongs;

    if (orderedSongIds.length === 0) {
      finalSongs = await Song.find()
        .sort({ playCount: -1 })
        .limit(limit)
        .select(SONG_MINIMAL_SELECT)
        .populate("artist", "name images");
    } else {
      const unorderedSongs = await Song.find({ _id: { $in: orderedSongIds } })
        .select(SONG_MINIMAL_SELECT)
        .populate("artist", "name images");

      const songMap = new Map(
        unorderedSongs.map((song) => [song._id.toString(), song]),
      );
      finalSongs = orderedSongIds
        .map((id) => songMap.get(id.toString()))
        .filter(Boolean)
        .slice(0, limit);
    }

    if (returnInternal) return finalSongs;
    return res.json(finalSongs);
  } catch (error) {
    if (returnInternal) return [];
    next(error);
  }
};

export const recordListen = async (req, res, next) => {
  try {
    const { id: songId } = req.params;
    const { playbackContext } = req.body;
    const userId = req.user.id;
    const user = await User.findById(userId).select("isAnonymous");

    if (user && user.isAnonymous) {
      return res.status(200).json({
        success: true,
        message: "Listen not recorded due to anonymous mode.",
      });
    }

    if (!songId || !userId)
      return res
        .status(400)
        .json({ message: "Song ID and User ID are required." });
    const songExists = await Song.findById(songId);
    if (!songExists)
      return res.status(404).json({ message: "Song not found." });

    const legacyToPlaylist = {
      mix: "playlist",
      "generated-playlist": "playlist",
      "personal-mix": "playlist",
    };

    const validContextTypes = ["album", "playlist", "artist"];
    if (playbackContext) {
      const normalizedType =
        legacyToPlaylist[playbackContext.type] || playbackContext.type;
      if (!validContextTypes.includes(normalizedType)) {
        return res.status(400).json({
          message: "Invalid playback context type.",
          validTypes: [...validContextTypes, ...Object.keys(legacyToPlaylist)],
        });
      }
    }

    const listenData = { user: userId, song: songId };
    if (playbackContext) {
      const normalizedType =
        legacyToPlaylist[playbackContext.type] || playbackContext.type;
      listenData.playbackContext = {
        type: normalizedType,
        entityId: coercePlaybackEntityId(playbackContext.entityId),
        entityTitle: playbackContext.entityTitle || null,
      };
    }

    const listen = new ListenHistory(listenData);
    await listen.save();
    await Song.updateOne({ _id: songId }, { $inc: { playCount: 1 } });

    if (listenData.playbackContext?.entityId) {
      recordRecentActivity(userId, listenData.playbackContext).catch((err) => {
        console.error("Failed to record recent activity:", err);
      });
    }

    res
      .status(200)
      .json({ success: true, message: "Listen recorded successfully." });
  } catch (error) {
    next(error);
  }
};

export const recordPlayEvent = async (req, res, next) => {
  try {
    const { id: songId } = req.params;
    if (!mongoose.Types.ObjectId.isValid(songId)) {
      return res.status(400).json({ message: "Invalid song ID." });
    }
    const user = await User.findById(req.user.id).select("isAnonymous");
    if (user?.isAnonymous) return res.status(204).end();

    const song = await Song.findById(songId).select("duration");
    if (!song) return res.status(404).json({ message: "Song not found." });

    const event = buildPlayEvent(req.user.id, song, req.body);
    if (!event) return res.status(400).json({ message: "Invalid play event." });
    await PlayEvent.create(event);
    res.status(204).end();
  } catch (error) {
    next(error);
  }
};

export const getListenHistory = async (
  req,
  res,
  next,
  returnInternal = false,
  limit = 12,
) => {
  try {
    const userId = req.user.id;
    const entities = await getRecentActivityEntities(userId, limit);
    const result = { entities };

    if (returnInternal) return result;
    return res.status(200).json(result);
  } catch (error) {
    if (returnInternal) return { entities: [] };
    next(error);
  }
};

export const getSongById = async (req, res, next) => {
  try {
    const { id } = req.params;
    if (
      !id ||
      id === "undefined" ||
      !mongoose.Types.ObjectId.isValid(id)
    ) {
      return res.status(400).json({ message: "Invalid song id" });
    }
    const song = await Song.findById(id);
    if (!song) return res.status(404).json({ message: "Song not found" });
    // The player header names the album: send it with the track, so it neither
    // appears late nor goes missing from downloads.
    const album =
      song.albumId && (await Album.findById(song.albumId).select("title").lean());
    res.status(200).json({ ...song.toJSON(), albumTitle: album?.title });
  } catch (error) {
    next(error);
  }
};

/**
 * AutoMix analysis (beat grid, phrases, sections, energy; see analyzer/mix.py)
 * with the song's key. 404 until the song has been analysed.
 */
export const getSongMix = async (req, res, next) => {
  try {
    const { id } = req.params;
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ message: "Invalid song id" });
    }
    const [row, song] = await Promise.all([
      SongMix.findOne({ song: id }).select("version mix").lean(),
      Song.findById(id).select("audioFeatures.bpm audioFeatures.camelot").lean(),
    ]);
    if (!row || !song) return res.status(404).json({ message: "No mix analysis" });
    res.status(200).json({
      ...row.mix,
      songId: id,
      version: row.version,
      camelot: song.audioFeatures?.camelot ?? null,
    });
  } catch (error) {
    next(error);
  }
};

/** Most songs one GET /songs/mix?ids= returns (the app asks for a handful). */
const MAX_MIX_BATCH = 20;

/**
 * AutoMix analyses of several songs in one request: { mixes: [...] }, same
 * shape as GET /songs/:id/mix each; songs with no analysis are left out.
 */
export const getSongMixes = async (req, res, next) => {
  try {
    const ids = [
      ...new Set(
        String(req.query.ids ?? "")
          .split(",")
          .map((id) => id.trim())
          .filter((id) => mongoose.Types.ObjectId.isValid(id)),
      ),
    ];
    if (ids.length === 0) return res.status(400).json({ message: "No valid song ids" });
    if (ids.length > MAX_MIX_BATCH) {
      return res.status(400).json({ message: `At most ${MAX_MIX_BATCH} ids` });
    }
    const [rows, songs] = await Promise.all([
      SongMix.find({ song: { $in: ids } }).select("song version mix").lean(),
      Song.find({ _id: { $in: ids } }).select("audioFeatures.camelot").lean(),
    ]);
    const camelot = new Map(songs.map((s) => [s._id.toString(), s.audioFeatures?.camelot ?? null]));
    const mixes = rows
      .filter((row) => camelot.has(row.song.toString()))
      .map((row) => {
        const songId = row.song.toString();
        return { ...row.mix, songId, version: row.version, camelot: camelot.get(songId) };
      });
    res.status(200).json({ mixes });
  } catch (error) {
    next(error);
  }
};

export const getSongLyrics = async (req, res, next) => {
  try {
    const { id } = req.params;
    if (
      !id ||
      id === "undefined" ||
      !mongoose.Types.ObjectId.isValid(id)
    ) {
      return res.status(400).json({ message: "Invalid song id" });
    }
    const song = await Song.findById(id).select("lyrics");
    if (!song) return res.status(404).json({ message: "Song not found" });
    res.status(200).json({ lyrics: song.lyrics });
  } catch (error) {
    next(error);
  }
};

export const getRecommendedSongs = async (req, res) => {
  try {
    const { id } = req.params;
    const { limit = 10, exclude, repeatMode: repeatModeQuery, mixAfter } = req.query;

    const excludeIds =
      typeof exclude === "string" && exclude.length > 0
        ? exclude.split(",").map((s) => s.trim()).filter(Boolean)
        : [];

    const repeatMode =
      repeatModeQuery === "fewerRepeats" && req.user?.id
        ? "fewerRepeats"
        : "default";

    const recommendations = await getVibeMatchTracks(id, parseInt(limit), {
      excludeIds,
      repeatMode,
      userId: req.user?.id ?? null,
      mixAfterId:
        typeof mixAfter === "string" && mongoose.Types.ObjectId.isValid(mixAfter)
          ? mixAfter
          : null,
    });
    if (!recommendations || recommendations.length === 0) {
      return res.status(404).json({ message: "No similar tracks found" });
    }
    res.json(recommendations);
  } catch (error) {
    res
      .status(500)
      .json({ message: "Server error while fetching recommendations" });
  }
};

export const getSongInstrumental = async (req, res, next) => {
  try {
    const { id } = req.params;
    if (!id || !mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ message: "Invalid song id" });
    }

    const song = await Song.findById(id).select("instrumentalAudioUrl");
    if (!song) return res.status(404).json({ message: "Song not found" });

    res.status(200).json(await instrumentalPayload(song));
  } catch (error) {
    next(error);
  }
};

export const requestSongInstrumental = async (req, res, next) => {
  try {
    const { id } = req.params;
    if (!id || !mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ message: "Invalid song id" });
    }

    const song = await Song.findById(id).select("audioUrl instrumentalAudioUrl");
    if (!song) return res.status(404).json({ message: "Song not found" });
    if (!song.audioUrl) {
      return res.status(400).json({ message: "Song has no audio" });
    }

    if (song.instrumentalAudioUrl) {
      return res.status(200).json(await instrumentalPayload(song));
    }

    if (await hasActiveInstrumentalJob(id)) {
      return res.status(200).json({ status: "pending", instrumentalAudioUrl: null });
    }

    // Only a new separation costs a slot: ready and in-progress tracks return above.
    const slot = await takeInstrumentalSlot(req.user.id);
    if (!slot.allowed) {
      res.set("Retry-After", String(slot.retryAfterSeconds));
      return res.status(429).json({
        code: "RATE_LIMIT",
        retryAfterSeconds: slot.retryAfterSeconds,
        message: "Too many instrumental requests, try again later",
      });
    }

    try {
      const { enqueued } = await enqueueInstrumentalJob(id);
      if (!enqueued) await slot.release();
    } catch (error) {
      await slot.release();
      throw error;
    }
    return res.status(202).json({ status: "pending", instrumentalAudioUrl: null });
  } catch (error) {
    next(error);
  }
};
