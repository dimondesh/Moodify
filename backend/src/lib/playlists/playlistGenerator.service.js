// backend/src/lib/playlistGenerator.service.js
import mongoose from "mongoose";
import { ListenHistory } from "../../models/listenHistory.model.js";
import { Song } from "../../models/song.model.js";
import { Playlist } from "../../models/playlist.model.js";
import { Artist } from "../../models/artist.model.js";
import { GenreNode } from "../../models/genreNode.model.js";
import { SavedPlaylist } from "../../models/savedPlaylist.model.js";
import { MoodContext } from "../../models/moodContext.model.js";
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
  getSmartPlaylistLabels,
} from "./labels.js";
import { updatePlaylistEmbedding } from "../recommendations/recommendation.service.js";
import {
  loadMixCatalog,
  loadTasteSignals,
  planDailyMixes,
  toSeeds,
} from "../recommendations/mixBuilder.service.js";
import { seedWeights } from "../recommendations/tasteClusters.js";
import { planContextMix, planDiscover, planGenreMix } from "../recommendations/recommendV2.js";

const ON_REPEAT_SONG_COUNT = 30;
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

/**
 * Global mixes (owner === null, isPublic): GENRE_MIX per node of the genre tree, MOOD_MIX per
 * context, built by mixBuilder. dryRun writes nothing and returns [{ type, sourceId, songs }].
 */
export const generateGlobalGenreAndMoodMixes = async ({ dryRun = false } = {}) => {
  const today = getTodayStart();
  const day = today.toISOString().slice(0, 10);
  const [catalog, nodes, contexts] = await Promise.all([
    loadMixCatalog(),
    GenreNode.find().sort({ level: 1, slug: 1 }).lean(),
    MoodContext.find().sort({ order: 1 }).lean(),
  ]);

  const sources = [
    ...nodes.map((source) => ({ source, type: "GENRE_MIX", plan: planGenreMix })),
    ...contexts.map((source) => ({ source, type: "MOOD_MIX", plan: planContextMix })),
  ];

  const planned = [];
  let updatedCount = 0;
  for (const { source, type, plan } of sources) {
    const mix = plan(source, catalog, { day });
    if (!mix) continue;
    const songIds = mix.songs.map((s) => toObjectId(s.id));
    const sourceName = source.localizedNames?.en ?? source.slug;

    if (dryRun) {
      planned.push({ type, sourceId: source._id, sourceKey: source.slug, sourceName, songs: songIds });
      continue;
    }

    const { title, localizedNames } = buildMixPlaylistLabels({
      name: sourceName,
      localizedNames: source.localizedNames,
    });
    const mixCover = await pickMixCover({ artist: [mix.songs[0].artists[0]] });
    await upsertSystemPlaylist(
      { owner: null, type, sourceId: source._id },
      {
        owner: null,
        type,
        title,
        description: "",
        sourceName,
        sourceId: source._id,
        sourceKey: source.slug,
        localizedNames,
        songs: songIds,
        images: mixCover.images,
        coverAccentHex: mixCover.coverAccentHex,
        isPublic: true,
        lastGeneratedAt: today,
      },
    );
    updatedCount += 1;
    // Upserting and embedding go to the database song by song; the builder is CPU-bound, so
    // let the event loop breathe between mixes.
    await new Promise((resolve) => setImmediate(resolve));
  }

  if (dryRun) return planned;
  console.log(`[PlaylistGenerator] v2 global mixes updated: ${updatedCount} of ${sources.length} sources.`);
  return updatedCount;
};

/**
 * Daily mixes: one per taste cluster, built by mixBuilder. Replaces the user's
 * old PERSONAL_MIX: a mix of the same cluster keeps its document, other old documents are
 * reused (their ids may be in libraries and recent activity), the rest are deleted unless
 * someone saved them.
 */
const generateDailyMixes = async (userId, { dryRun = false } = {}) => {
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
    return await generateDailyMixes(userId, { dryRun });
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

/** Discover Weekly: unknown songs around the user's taste clusters. */
const planDiscoverWeekly = async (userId) => {
  const [catalog, signals] = await Promise.all([loadMixCatalog(), loadTasteSignals(userId)]);
  const { seeds, known, disliked } = toSeeds(catalog, seedWeights(signals), signals);
  return planDiscover(seeds, catalog, { known: new Set([...known, ...disliked]) }).map((s) => toObjectId(s.id));
};

export const generateDiscoverWeeklyForUser = async (userId, { dryRun = false } = {}) => {
  try {
    console.log(`[PlaylistGenerator] Generating Discover Weekly for user: ${userId}`);
    const ownerId = toObjectId(userId);

    const listenHistory = await ListenHistory.find({ user: ownerId }).select(
      "song -_id",
    );
    const listenedSongIds = listenHistory.map((item) => item.song);
    if (listenedSongIds.length < DISCOVER_WEEKLY_MIN_HISTORY) {
      console.log(
        `[PlaylistGenerator] User ${userId} has insufficient listen history. Skipping Discover Weekly.`,
      );
      return null;
    }

    const finalTracks = await planDiscoverWeekly(userId);

    if (finalTracks.length < DISCOVER_WEEKLY_MIN_TRACKS) {
      console.log(
        `[PlaylistGenerator] Not enough new tracks for user ${userId}. Skipping Discover Weekly.`,
      );
      return null;
    }

    if (dryRun) return finalTracks;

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
        songs: finalTracks,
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
