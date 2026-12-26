// Hubs of the genre roots and mood contexts (docs/recs/phase-5.md, 5A): generation, and the
// same composition on request for a hub narrowed by style or language.
import crypto from "crypto";
import { Album } from "../../models/album.model.js";
import { Artist } from "../../models/artist.model.js";
import { Playlist } from "../../models/playlist.model.js";
import { Hub } from "../../models/hub.model.js";
import { GenreNode } from "../../models/genreNode.model.js";
import { MoodContext } from "../../models/moodContext.model.js";
import { trackSongIds } from "../playlists/playlistTracks.js";
import {
  HUB_MIN_TRACKS,
  HUB_STORE_LIMIT,
  HUB_PREVIEW_COUNT,
  HUB_STYLE_SECTIONS,
} from "../../constants/hub.js";
import redisClient from "../core/redis.js";
import { loadMixCatalog } from "./mixBuilder.service.js";
import { hubFacets, hubPool, mixesInLanguage, rankHub } from "./hubBuilder.js";

/** Every cached hubs response (list, tree, pages with their filters). */
export const invalidateHubsCache = async () => {
  try {
    if (!redisClient.isOpen) return;
    for await (const found of redisClient.scanIterator({ MATCH: "cache:/api/hubs*", COUNT: 200 })) {
      // node-redis 4 yields keys one by one, 5 in batches.
      const keys = [found].flat();
      if (keys.length) await redisClient.del(keys);
    }
  } catch (error) {
    console.error("[invalidateHubsCache]:", error);
  }
};

const COVER_SELECT = "images imagePublicId coverAccentHex";

const HUB_ACCENT_COLORS = [
  "#E13300",
  "#1E3264",
  "#8D67AB",
  "#27856A",
  "#509BF5",
  "#E8115B",
  "#148A08",
  "#777777",
  "#DC148C",
  "#E91429",
];

const pickAccentColor = (categoryId) => {
  const hash = crypto
    .createHash("md5")
    .update(categoryId.toString())
    .digest();
  const index = hash.readUInt32BE(0) % HUB_ACCENT_COLORS.length;
  return HUB_ACCENT_COLORS[index];
};

const toPreviewCover = (entity, entityType) => {
  if (!entity?.images?.length) return null;
  return {
    entityType,
    images: entity.images,
    imagePublicId: entity.imagePublicId ?? null,
    coverAccentHex: entity.coverAccentHex ?? null,
  };
};

const buildPreviewCoversFromMaps = (
  albumIds = [],
  artistIds = [],
  albumsById,
  artistsById,
) => {
  const covers = [];

  for (const id of albumIds.slice(0, HUB_PREVIEW_COUNT)) {
    const cover = toPreviewCover(albumsById.get(id.toString()), "album");
    if (cover) covers.push(cover);
  }

  if (covers.length < HUB_PREVIEW_COUNT) {
    const needed = HUB_PREVIEW_COUNT - covers.length;
    for (const id of artistIds.slice(0, needed)) {
      const cover = toPreviewCover(artistsById.get(id.toString()), "artist");
      if (cover) covers.push(cover);
    }
  }

  return covers.slice(0, HUB_PREVIEW_COUNT);
};

const buildPreviewCovers = async (albumIds = [], artistIds = []) => {
  const albumSlice = albumIds.slice(0, HUB_PREVIEW_COUNT);
  const neededArtists = Math.max(0, HUB_PREVIEW_COUNT - albumSlice.length);
  const artistSlice = artistIds.slice(0, neededArtists);

  const [albumDocs, artistDocs] = await Promise.all([
    albumSlice.length
      ? Album.find({ _id: { $in: albumSlice } }).select(COVER_SELECT).lean()
      : [],
    artistSlice.length
      ? Artist.find({ _id: { $in: artistSlice } }).select(COVER_SELECT).lean()
      : [],
  ]);

  const albumsById = new Map(
    albumDocs.map((album) => [album._id.toString(), album]),
  );
  const artistsById = new Map(
    artistDocs.map((artist) => [artist._id.toString(), artist]),
  );

  return buildPreviewCoversFromMaps(
    albumIds,
    artistIds,
    albumsById,
    artistsById,
  );
};

export const attachPreviewCoversToHubs = async (hubs) => {
  const albumsById = new Map();
  const artistsById = new Map();
  const albumIds = new Set();
  const artistIds = new Set();

  for (const hub of hubs) {
    if (hub.previewCovers?.length) continue;

    const albumSlice = hub.albumIds?.slice(0, HUB_PREVIEW_COUNT) || [];
    albumSlice.forEach((id) => albumIds.add(id.toString()));

    const neededArtists = Math.max(0, HUB_PREVIEW_COUNT - albumSlice.length);
    if (neededArtists > 0) {
      hub.artistIds
        ?.slice(0, neededArtists)
        .forEach((id) => artistIds.add(id.toString()));
    }
  }

  const [albumDocs, artistDocs] = await Promise.all([
    albumIds.size
      ? Album.find({ _id: { $in: [...albumIds] } }).select(COVER_SELECT).lean()
      : [],
    artistIds.size
      ? Artist.find({ _id: { $in: [...artistIds] } })
          .select(COVER_SELECT)
          .lean()
      : [],
  ]);

  albumDocs.forEach((album) => albumsById.set(album._id.toString(), album));
  artistDocs.forEach((artist) =>
    artistsById.set(artist._id.toString(), artist),
  );

  return hubs.map((hub) => {
    const previewCovers = hub.previewCovers?.length
      ? hub.previewCovers
      : buildPreviewCoversFromMaps(
          hub.albumIds,
          hub.artistIds,
          albumsById,
          artistsById,
        );

    const {
      albumIds: _albumIds,
      artistIds: _artistIds,
      songIds: _songIds,
      playlistIds: _playlistIds,
      styles: _styles,
      languages: _languages,
      styleSections: _styleSections,
      order: _order,
      trackCount: _trackCount,
      categoryId: _categoryId,
      generatedAt: _generatedAt,
      ...publicHub
    } = hub;

    return { ...publicHub, previewCovers };
  });
};

const toSource = (hub, context) =>
  hub.categoryType === "Genre"
    ? { kind: "genre", slug: hub.slug }
    : { kind: "context", context };

/** The mixes of a hub: the root's and its styles' (or one style's), or the context's. */
const findMixes = async (categoryType, ids) => {
  const mixes = await Playlist.find({
    owner: null,
    type: categoryType === "Genre" ? "GENRE_MIX" : "MOOD_MIX",
    sourceId: { $in: ids },
  })
    .select("_id sourceId tracks")
    .lean();
  const order = ids.map(String);
  return mixes.sort((a, b) => order.indexOf(String(a.sourceId)) - order.indexOf(String(b.sourceId)));
};

const styleNodesOf = (slug) => GenreNode.find({ parent: slug }).lean();

/**
 * The contents of a hub under filters, computed now. Unfiltered pages are stored by
 * generateHubs, this serves the chips.
 */
export const composeFilteredHub = async (hub, { style, language }) => {
  const [catalog, context, styleNodes] = await Promise.all([
    loadMixCatalog(),
    hub.categoryType === "Mood" ? MoodContext.findById(hub.categoryId).lean() : null,
    hub.categoryType === "Genre" ? styleNodesOf(hub.slug) : [],
  ]);
  const source = toSource(hub, context);
  const ranked = rankHub(catalog, hubPool(catalog, source, { style, language }), {
    limit: HUB_STORE_LIMIT,
    kind: source.kind,
  });

  const styleIds = styleNodes.map((n) => n._id);
  const chosen = style ? styleNodes.filter((n) => n.slug === style).map((n) => n._id) : null;
  let mixes = await findMixes(hub.categoryType, chosen ?? [hub.categoryId, ...styleIds]);
  if (language) {
    mixes = mixesInLanguage(
      mixes.map((m) => ({ ...m, songs: trackSongIds(m) })),
      catalog,
      language,
    );
  }

  return {
    ...ranked,
    playlistIds: mixes.map((m) => m._id),
    ...hubFacets(catalog, source, styleNodes, { style, language }),
  };
};

/** What generateHubs would store, without writing. */
export const planHubs = async () => {
  const [catalog, nodes, contexts] = await Promise.all([
    loadMixCatalog({ fresh: true }),
    GenreNode.find().lean(),
    MoodContext.find().sort({ order: 1 }).lean(),
  ]);

  const sources = [
    ...nodes
      .filter((n) => n.level === 0)
      .map((node) => ({
        node,
        categoryType: "Genre",
        source: { kind: "genre", slug: node.slug },
        styleNodes: nodes.filter((n) => n.parent === node.slug),
      })),
    ...contexts.map((context) => ({
      node: context,
      categoryType: "Mood",
      source: { kind: "context", context },
      styleNodes: [],
    })),
  ];

  const plans = [];
  for (const { node, categoryType, source, styleNodes } of sources) {
    const pool = hubPool(catalog, source);
    if (pool.length < (node.minTracks ?? HUB_MIN_TRACKS)) continue;

    const ranked = rankHub(catalog, pool, { limit: HUB_STORE_LIMIT, kind: source.kind });
    const facets = hubFacets(catalog, source, styleNodes);
    const namesBySlug = new Map(styleNodes.map((n) => [n.slug, n.localizedNames]));
    const styles = facets.styles.map((s) => ({ ...s, localizedNames: namesBySlug.get(s.slug) }));
    const mixes = await findMixes(categoryType, [node._id, ...styleNodes.map((n) => n._id)]);

    plans.push({
      categoryType,
      categoryId: node._id,
      slug: node.slug,
      name: node.localizedNames?.en ?? node.slug,
      localizedNames: node.localizedNames,
      order: node.order ?? 0,
      ...ranked,
      playlistIds: mixes.map((m) => m._id),
      styles,
      languages: facets.languages,
      styleSections: styles.slice(0, HUB_STYLE_SECTIONS).map(({ slug }) => ({
        slug,
        albumIds: rankHub(catalog, hubPool(catalog, source, { style: slug }), {
          limit: HUB_STORE_LIMIT,
          kind: source.kind,
        }).albumIds,
      })),
    });
    await new Promise((resolve) => setImmediate(resolve));
  }
  return plans;
};

export const generateHubs = async () => {
  const plans = await planHubs();
  // An empty catalog or taxonomy must not wipe the hubs there are.
  if (!plans.length) {
    console.warn("[generateHubs] Nothing to build, existing hubs kept");
    return 0;
  }

  const generatedAt = new Date();
  const kept = [];
  for (const plan of plans) {
    const previewCovers = await buildPreviewCovers(plan.albumIds, plan.artistIds);
    const hub = await Hub.findOneAndUpdate(
      { categoryType: plan.categoryType, categoryId: plan.categoryId },
      { $set: { ...plan, accentColor: pickAccentColor(plan.categoryId), previewCovers, generatedAt } },
      { upsert: true, setDefaultsOnInsert: true, returnDocument: "after" },
    );
    kept.push(hub._id);
  }

  const { deletedCount } = await Hub.deleteMany({ _id: { $nin: kept } });
  console.log(`[generateHubs] Upserted ${kept.length} hub(s), removed ${deletedCount} stale`);
  await invalidateHubsCache();
  return kept.length;
};
