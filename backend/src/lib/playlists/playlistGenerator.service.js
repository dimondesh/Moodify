// backend/src/lib/playlistGenerator.service.js
import mongoose from "mongoose";
import { ListenHistory } from "../../models/listenHistory.model.js";
import { Song } from "../../models/song.model.js";
import { LikedSong } from "../../models/likedSong.model.js";
import { Playlist } from "../../models/playlist.model.js";
import { Artist } from "../../models/artist.model.js";
import { Genre } from "../../models/genre.model.js";
import { Mood } from "../../models/mood.model.js";
import { GenreNode } from "../../models/genreNode.model.js";
import { SavedPlaylist } from "../../models/savedPlaylist.model.js";
import {
  CDN_ON_REPEAT_IMAGES,
  CDN_DISCOVER_WEEKLY_IMAGES,
  CDN_ON_REPEAT_REWIND_IMAGES,
  CDN_DEFAULT_ALBUM_COVER,
  CDN_SYSTEM_PLAYLIST_ACCENT_BY_TYPE,
} from "../../constants/cdn.js";
import {
  buildStaticCdnImages,
  getLargeImageUrl,
} from "../media/imageVariants.service.js";
import {
  extractCoverAccentHexFromUrl,
  isSkippableCoverImageUrl,
} from "../media/coverAccent.service.js";
import {
  buildClusterMixLabels,
  buildMixPlaylistLabels,
  buildPersonalMixLabels,
  getSmartPlaylistLabels,
} from "./labels.js";
import { ensureGenreAndMoodLocalizedNames } from "./mixLocale.service.js";
import { updatePlaylistEmbedding } from "../recommendations/recommendation.service.js";
import { MIN_SONGS_FOR_MIX, selectMixSongs } from "./mixSelection.js";
import {
  loadMixCatalog,
  loadTasteSignals,
  planDailyMixes,
} from "../recommendations/mixBuilder.service.js";

const ON_REPEAT_SONG_COUNT = 30;
const PERSONAL_MIX_MIN_HISTORY = 10;
const DISCOVER_WEEKLY_MIN_HISTORY = 20;
const DISCOVER_WEEKLY_MIN_TRACKS = 10;

const toObjectId = (id) => new mongoose.Types.ObjectId(id);

const getTodayStart = () => {
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  return today;
};

const pickMixCoverImages = async (song) => {
  const artist = await Artist.findById(song.artist?.[0]).select("images").lean();
  if (artist?.images?.length) return artist.images;
  return buildStaticCdnImages(CDN_DEFAULT_ALBUM_COVER);
};

const pickMixCover = async (song) => {
  const images = await pickMixCoverImages(song);
  const coverUrl = getLargeImageUrl(images);
  const coverAccentHex = isSkippableCoverImageUrl(coverUrl)
    ? null
    : await extractCoverAccentHexFromUrl(coverUrl);
  return { images, coverAccentHex };
};

const upsertSystemPlaylist = async (filter, data) => {
  const playlist = await Playlist.findOneAndUpdate(
    filter,
    {
      $set: {
        ...data,
        owner: data.owner ?? null,
        madeFor: data.madeFor ?? null,
        isSystem: true,
        lastGeneratedAt: data.lastGeneratedAt ?? new Date(),
      },
    },
    { upsert: true, new: true },
  );

  if (playlist && data.songs?.length) {
    await updatePlaylistEmbedding(playlist._id);
  }

  return playlist;
};

/** Songs with what selectMixSongs needs. */
const loadMixCandidates = (filter) =>
  Song.find(filter)
    .select("title artist duration genres moods audioFeatures.embedding")
    .lean();

/** Map of genre / mood id -> its songs. */
const groupSongsByTag = (songs, field) => {
  const byTag = new Map();
  for (const song of songs) {
    for (const tagId of song[field] || []) {
      const key = tagId.toString();
      if (!byTag.has(key)) byTag.set(key, []);
      byTag.get(key).push(song);
    }
  }
  return byTag;
};

/** The seed goes first in a mix, so the previous one is read off the saved playlist. */
const findPreviousSeedId = async (filter) => {
  const previous = await Playlist.findOne(filter)
    .select({ songs: { $slice: 1 } })
    .lean();
  return previous?.songs?.[0] ?? null;
};

/**
 * Глобальные GENRE_MIX и MOOD_MIX (owner === null, isPublic).
 * dryRun: ничего не пишет, возвращает составы [{ type, sourceId, songs }].
 */
export const generateGlobalGenreAndMoodMixes = async ({ dryRun = false } = {}) => {
  console.log("[PlaylistGenerator] Starting global genre and mood mixes...");
  const today = getTodayStart();

  if (!dryRun) await ensureGenreAndMoodLocalizedNames();

  const [genres, moods] = await Promise.all([
    Genre.find().lean(),
    Mood.find().lean(),
  ]);

  const sources = [
    ...genres.map((g) => ({ ...g, mixType: "GENRE_MIX" })),
    ...moods.map((m) => ({ ...m, mixType: "MOOD_MIX" })),
  ];

  // One read of the whole catalog: a query per genre / mood fetches each song many times over.
  const songs = await loadMixCandidates({});
  const songsByTag = {
    genres: groupSongsByTag(songs, "genres"),
    moods: groupSongsByTag(songs, "moods"),
  };

  let updatedCount = 0;
  const planned = [];

  for (const source of sources) {
    const queryField = source.mixType === "GENRE_MIX" ? "genres" : "moods";
    const candidates = songsByTag[queryField].get(source._id.toString()) ?? [];
    if (candidates.length < MIN_SONGS_FOR_MIX) continue;

    const filter = { owner: null, type: source.mixType, sourceId: source._id };
    const mixSongs = selectMixSongs(candidates, {
      previousSeedId: await findPreviousSeedId(filter),
    });
    if (!mixSongs) continue;

    if (dryRun) {
      planned.push({
        type: source.mixType,
        sourceId: source._id,
        songs: mixSongs.map((s) => s._id),
      });
      continue;
    }

    const { title, localizedNames } = buildMixPlaylistLabels(source);
    const mixCover = await pickMixCover(mixSongs[0]);

    await upsertSystemPlaylist(
      filter,
      {
        owner: null,
        type: source.mixType,
        title,
        description: "",
        sourceName: source.name,
        sourceId: source._id,
        localizedNames,
        songs: mixSongs.map((s) => s._id),
        images: mixCover.images,
        coverAccentHex: mixCover.coverAccentHex,
        isPublic: true,
        lastGeneratedAt: today,
      },
    );

    updatedCount += 1;
  }

  if (dryRun) return planned;

  console.log(
    `[PlaylistGenerator] Global mixes updated: ${updatedCount} of ${sources.length} sources.`,
  );

  return updatedCount;
};

/**
 * v2 daily mixes (RECS_V2=1): one per taste cluster, built by mixBuilder. Replaces the user's
 * old PERSONAL_MIX: a mix of the same cluster keeps its document, other old documents are
 * reused (their ids may be in libraries and recent activity), the rest are deleted unless
 * someone saved them.
 */
const generateDailyMixesV2 = async (userId, { dryRun = false } = {}) => {
  const ownerId = toObjectId(userId);
  const [catalog, signals] = await Promise.all([loadMixCatalog(), loadTasteSignals(userId)]);
  const plans = planDailyMixes(catalog, signals);

  const nodes = await GenreNode.find({ slug: { $in: plans.map((p) => p.node) } })
    .select("slug localizedNames")
    .lean();
  const nodeBySlug = new Map(nodes.map((n) => [n.slug, n]));
  const artists = await Artist.find({ _id: { $in: plans.flatMap((p) => p.artistIds) } })
    .select("name")
    .lean();
  const artistName = new Map(artists.map((a) => [String(a._id), a.name]));

  const labelled = plans.map((plan) => {
    const node = nodeBySlug.get(plan.node);
    const names = plan.artistIds.map((id) => artistName.get(id)).filter(Boolean);
    return {
      ...plan,
      sourceId: node?._id ?? null,
      sourceName: node?.localizedNames?.en ?? plan.node,
      ...buildClusterMixLabels(node?.localizedNames ?? { en: plan.node }, names),
    };
  });

  if (dryRun) {
    return labelled.map((p) => ({
      type: "PERSONAL_MIX",
      madeFor: ownerId,
      sourceId: p.sourceId,
      sourceKey: p.key,
      sourceName: p.sourceName,
      title: p.title,
      localizedNames: p.localizedNames,
      seeds: p.seeds,
      songs: p.songs.map((s) => toObjectId(s.id)),
    }));
  }

  // Too little taste for one precise mix: keep what the user has rather than empty the shelf.
  if (!labelled.length) {
    console.log(`[PlaylistGenerator] v2 daily mixes for user ${userId}: no cluster, kept as is`);
    return [];
  }

  const existing = await Playlist.find({ madeFor: ownerId, type: "PERSONAL_MIX" })
    .select("_id sourceKey")
    .sort({ createdAt: 1 })
    .lean();
  const byKey = new Map(existing.filter((d) => d.sourceKey).map((d) => [d.sourceKey, d]));
  const free = existing.filter((d) => !labelled.some((p) => p.key === d.sourceKey));
  const today = getTodayStart();
  const written = [];

  for (const plan of labelled) {
    const reuse = byKey.get(plan.key) ?? free.shift();
    const mixCover = await pickMixCover({ artist: [plan.songs[0].artists[0]] });
    const playlist = await upsertSystemPlaylist(
      reuse ? { _id: reuse._id } : { madeFor: ownerId, type: "PERSONAL_MIX", sourceKey: plan.key },
      {
        owner: null,
        madeFor: ownerId,
        type: "PERSONAL_MIX",
        title: plan.title,
        localizedNames: plan.localizedNames,
        description: "",
        sourceName: plan.sourceName,
        sourceId: plan.sourceId,
        sourceKey: plan.key,
        songs: plan.songs.map((s) => toObjectId(s.id)),
        images: mixCover.images,
        coverAccentHex: mixCover.coverAccentHex,
        isPublic: false,
        lastGeneratedAt: today,
      },
    );
    written.push(playlist);
  }

  for (const leftover of free) {
    if (await SavedPlaylist.exists({ playlist: leftover._id })) continue;
    await Playlist.deleteOne({ _id: leftover._id });
  }

  console.log(
    `[PlaylistGenerator] v2 daily mixes for user ${userId}: ${written.length} written, ` +
      `${existing.length} existed before`,
  );
  return written;
};

/**
 * PERSONAL_MIX для конкретного пользователя (Daily Mix).
 * dryRun: ничего не пишет, возвращает составы [{ type, madeFor, sourceId, songs }].
 */
export const generatePersonalMixesForUser = async (userId, { dryRun = false } = {}) => {
  try {
    if (process.env.RECS_V2 === "1") return await generateDailyMixesV2(userId, { dryRun });
    console.log(`[PlaylistGenerator] Generating personal mixes for user: ${userId}`);
    const ownerId = toObjectId(userId);
    const today = getTodayStart();

    const listenHistory = await ListenHistory.find({ user: ownerId })
      .sort({ listenedAt: -1 })
      .limit(200)
      .populate({ path: "song", select: "genres moods artist" })
      .lean();

    const validHistory = listenHistory.filter((item) => item.song);
    if (validHistory.length < PERSONAL_MIX_MIN_HISTORY) {
      console.log(
        `[PlaylistGenerator] Not enough listen history for user ${userId}: ${validHistory.length}`,
      );
      return [];
    }

    const genreCounts = {};
    const moodCounts = {};

    validHistory.forEach((item) => {
      const song = item.song;
      (song.genres || []).forEach((genreId) => {
        const key = genreId.toString();
        genreCounts[key] = (genreCounts[key] || 0) + 1;
      });
      (song.moods || []).forEach((moodId) => {
        const key = moodId.toString();
        moodCounts[key] = (moodCounts[key] || 0) + 1;
      });
    });

    const topGenreIds = Object.entries(genreCounts)
      .sort(([, a], [, b]) => b - a)
      .slice(0, 3)
      .map(([id]) => toObjectId(id));

    const topMoodIds = Object.entries(moodCounts)
      .sort(([, a], [, b]) => b - a)
      .slice(0, 2)
      .map(([id]) => toObjectId(id));

    const likedSongIds = await LikedSong.find({ user: ownerId }).distinct("song");
    const seedIds = [...likedSongIds, ...validHistory.map((item) => item.song._id)];
    // The top genres and moods overlap: without this the mixes of a day repeat songs.
    const usedSongIds = [];

    const mixes = [];
    let mixIndex = 0;

    const createPersonalMix = async (sourceDoc, queryField) => {
      const filter = {
        madeFor: ownerId,
        type: "PERSONAL_MIX",
        sourceId: sourceDoc._id,
      };
      const candidates = await loadMixCandidates({ [queryField]: sourceDoc._id });
      const mixSongs = selectMixSongs(candidates, {
        seedIds,
        excludeIds: usedSongIds,
        previousSeedId: await findPreviousSeedId(filter),
      });
      if (!mixSongs) return;
      usedSongIds.push(...mixSongs.map((s) => s._id));

      if (dryRun) {
        mixes.push({ ...filter, songs: mixSongs.map((s) => s._id) });
        return;
      }

      mixIndex += 1;
      const { title, localizedNames } = buildPersonalMixLabels(mixIndex);
      const mixCover = await pickMixCover(mixSongs[0]);

      const personalMix = await upsertSystemPlaylist(
        filter,
        {
          owner: null,
          madeFor: ownerId,
          type: "PERSONAL_MIX",
          title,
          localizedNames,
          description: "",
          sourceName: sourceDoc.name,
          sourceId: sourceDoc._id,
          songs: mixSongs.map((s) => s._id),
          images: mixCover.images,
          coverAccentHex: mixCover.coverAccentHex,
          isPublic: false,
          lastGeneratedAt: today,
        },
      );

      mixes.push(personalMix);
    };

    for (const genreId of topGenreIds) {
      const genre = await Genre.findById(genreId).lean();
      if (!genre) continue;
      await createPersonalMix(genre, "genres");
    }

    for (const moodId of topMoodIds) {
      const mood = await Mood.findById(moodId).lean();
      if (!mood) continue;
      await createPersonalMix(mood, "moods");
    }

    console.log(
      `[PlaylistGenerator] Generated ${mixes.length} personal mixes for user ${userId}`,
    );
    return mixes;
  } catch (error) {
    console.error(
      `[PlaylistGenerator] Error generating personal mixes for user ${userId}:`,
      error,
    );
    return [];
  }
};

export const generateOnRepeatPlaylistForUser = async (userId) => {
  console.log(`[PlaylistGenerator] Generating On Repeat for user: ${userId}`);
  const ownerId = toObjectId(userId);

  const listenHistory = await ListenHistory.aggregate([
    { $match: { user: ownerId } },
    { $group: { _id: "$song", listenCount: { $sum: 1 } } },
    { $sort: { listenCount: -1 } },
    { $limit: ON_REPEAT_SONG_COUNT },
  ]);

  if (listenHistory.length === 0) {
    await Playlist.deleteOne({ madeFor: ownerId, type: "ON_REPEAT" });
    console.log(
      `[PlaylistGenerator] No listen history for user ${userId}. Removed stale On Repeat.`,
    );
    return null;
  }

  const songIds = listenHistory.map((item) => item._id);
  const { title, localizedNames } = getSmartPlaylistLabels("ON_REPEAT");

  const onRepeatPlaylist = await upsertSystemPlaylist(
    { madeFor: ownerId, type: "ON_REPEAT" },
    {
      owner: null,
      madeFor: ownerId,
      type: "ON_REPEAT",
      title,
      localizedNames,
      description: "",
      songs: songIds,
      images: CDN_ON_REPEAT_IMAGES,
      coverAccentHex: CDN_SYSTEM_PLAYLIST_ACCENT_BY_TYPE.ON_REPEAT,
      isPublic: false,
    },
  );

  console.log(
    `[PlaylistGenerator] On Repeat for user ${userId}: ${songIds.length} songs.`,
  );
  return onRepeatPlaylist;
};

export const generateDiscoverWeeklyForUser = async (userId) => {
  try {
    console.log(`[PlaylistGenerator] Generating Discover Weekly for user: ${userId}`);
    const ownerId = toObjectId(userId);

    const listenHistory = await ListenHistory.find({ user: ownerId }).select(
      "song -_id",
    );
    const listenedSongIds = listenHistory.map((item) => item.song);
    const likedSongIds = await LikedSong.find({ user: ownerId }).distinct("song");
    const excludedSongIds = [...new Set([...listenedSongIds, ...likedSongIds])];

    if (listenedSongIds.length < DISCOVER_WEEKLY_MIN_HISTORY) {
      console.log(
        `[PlaylistGenerator] User ${userId} has insufficient listen history. Skipping Discover Weekly.`,
      );
      return null;
    }

    const tasteProfile = await ListenHistory.aggregate([
      { $match: { user: ownerId } },
      { $limit: 200 },
      {
        $lookup: {
          from: "songs",
          localField: "song",
          foreignField: "_id",
          as: "songDetails",
        },
      },
      { $unwind: "$songDetails" },
      {
        $project: {
          genres: "$songDetails.genres",
          artists: "$songDetails.artist",
        },
      },
      {
        $facet: {
          topGenres: [
            { $unwind: "$genres" },
            { $group: { _id: "$genres", count: { $sum: 1 } } },
            { $sort: { count: -1 } },
            { $limit: 5 },
          ],
          topArtists: [
            { $unwind: "$artists" },
            { $group: { _id: "$artists", count: { $sum: 1 } } },
            { $sort: { count: -1 } },
            { $limit: 10 },
          ],
        },
      },
    ]);

    const topGenreIds = tasteProfile[0]?.topGenres?.map((g) => g._id) ?? [];
    const topArtistIds = tasteProfile[0]?.topArtists?.map((a) => a._id) ?? [];

    if (topGenreIds.length === 0 && topArtistIds.length === 0) {
      console.log(
        `[PlaylistGenerator] No taste signals for user ${userId}. Skipping Discover Weekly.`,
      );
      return null;
    }

    const candidates = await Song.find({
      _id: { $nin: excludedSongIds },
      $or: [
        ...(topGenreIds.length ? [{ genres: { $in: topGenreIds } }] : []),
        ...(topArtistIds.length ? [{ artist: { $in: topArtistIds } }] : []),
      ],
    })
      .select("_id")
      .sort({ playCount: -1 })
      .limit(200)
      .lean();

    const finalTracks = candidates.sort(() => 0.5 - Math.random()).slice(0, 30);

    if (finalTracks.length < DISCOVER_WEEKLY_MIN_TRACKS) {
      console.log(
        `[PlaylistGenerator] Not enough new tracks for user ${userId}. Skipping Discover Weekly.`,
      );
      return null;
    }

    const { title, localizedNames } = getSmartPlaylistLabels("DISCOVER_WEEKLY");
    const playlist = await upsertSystemPlaylist(
      { madeFor: ownerId, type: "DISCOVER_WEEKLY" },
      {
        owner: null,
        madeFor: ownerId,
        type: "DISCOVER_WEEKLY",
        title,
        localizedNames,
        description: "",
        images: CDN_DISCOVER_WEEKLY_IMAGES,
        coverAccentHex: CDN_SYSTEM_PLAYLIST_ACCENT_BY_TYPE.DISCOVER_WEEKLY,
        songs: finalTracks.map((song) => song._id),
        isPublic: false,
      },
    );

    console.log(
      `[PlaylistGenerator] Discover Weekly for user ${userId}: ${finalTracks.length} tracks.`,
    );
    return playlist;
  } catch (error) {
    console.error(
      `[PlaylistGenerator] Error generating Discover Weekly for user ${userId}:`,
      error,
    );
    return null;
  }
};

export const generateOnRepeatRewindForUser = async (userId) => {
  try {
    console.log(`[PlaylistGenerator] Generating On Repeat Rewind for user: ${userId}`);
    const ownerId = toObjectId(userId);

    const now = new Date();
    const oneMonthAgo = new Date(now);
    oneMonthAgo.setMonth(oneMonthAgo.getMonth() - 1);
    const sixMonthsAgo = new Date(now);
    sixMonthsAgo.setMonth(sixMonthsAgo.getMonth() - 6);

    const pastFavorites = await ListenHistory.aggregate([
      {
        $match: {
          user: ownerId,
          listenedAt: { $gte: sixMonthsAgo, $lt: oneMonthAgo },
        },
      },
      { $group: { _id: "$song", count: { $sum: 1 } } },
      { $match: { count: { $gt: 3 } } },
      { $sort: { count: -1 } },
      { $limit: 100 },
    ]);

    const pastFavoriteSongIds = pastFavorites.map((item) => item._id);

    if (pastFavoriteSongIds.length < DISCOVER_WEEKLY_MIN_TRACKS) {
      console.log(
        `[PlaylistGenerator] Not enough past favorites for user ${userId}. Skipping On Repeat Rewind.`,
      );
      return null;
    }

    const recentListens = await ListenHistory.find({
      user: ownerId,
      listenedAt: { $gte: oneMonthAgo },
    }).select("song -_id");
    const recentSongIdSet = new Set(
      recentListens.map((item) => item.song.toString()),
    );

    const rewindSongIds = pastFavoriteSongIds.filter(
      (id) => !recentSongIdSet.has(id.toString()),
    );

    if (rewindSongIds.length < DISCOVER_WEEKLY_MIN_TRACKS) {
      console.log(
        `[PlaylistGenerator] Not enough forgotten tracks for user ${userId}. Skipping On Repeat Rewind.`,
      );
      return null;
    }

    const finalTracks = await Song.find({
      _id: { $in: rewindSongIds.slice(0, 30) },
    });

    const { title, localizedNames } =
      getSmartPlaylistLabels("ON_REPEAT_REWIND");
    const playlist = await upsertSystemPlaylist(
      { madeFor: ownerId, type: "ON_REPEAT_REWIND" },
      {
        owner: null,
        madeFor: ownerId,
        type: "ON_REPEAT_REWIND",
        title,
        localizedNames,
        description: "",
        images: CDN_ON_REPEAT_REWIND_IMAGES,
        coverAccentHex: CDN_SYSTEM_PLAYLIST_ACCENT_BY_TYPE.ON_REPEAT_REWIND,
        songs: finalTracks.map((song) => song._id),
        isPublic: false,
      },
    );

    console.log(
      `[PlaylistGenerator] On Repeat Rewind for user ${userId}: ${finalTracks.length} tracks.`,
    );
    return playlist;
  } catch (error) {
    console.error(
      `[PlaylistGenerator] Error generating On Repeat Rewind for user ${userId}:`,
      error,
    );
    return null;
  }
};
