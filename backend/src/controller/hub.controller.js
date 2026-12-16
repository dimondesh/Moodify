import mongoose from "mongoose";
import { Hub } from "../models/hub.model.js";
import { Album } from "../models/album.model.js";
import { Artist } from "../models/artist.model.js";
import { Playlist } from "../models/playlist.model.js";
import { Song } from "../models/song.model.js";
import { orderByIds } from "../lib/home/homeFeedGenerator.service.js";
import {
  attachPreviewCoversToHubs,
  composeFilteredHub,
} from "../lib/recommendations/hubGenerator.service.js";
import {
  loadMixCatalog,
  loadTasteSignals,
  toSeeds,
} from "../lib/recommendations/mixBuilder.service.js";
import { seedWeights } from "../lib/recommendations/tasteClusters.js";
import { rootGroups } from "../lib/recommendations/recommendV2.js";
import { HUB_SECTION_LIMIT } from "../constants/hub.js";

const HUB_LIST_SELECT =
  "_id slug name localizedNames categoryType accentColor previewCovers albumIds artistIds";

const toPublicHub = (hub) => ({
  _id: hub._id,
  slug: hub.slug,
  name: hub.name,
  localizedNames: hub.localizedNames,
  categoryType: hub.categoryType,
  accentColor: hub.accentColor,
});

const ARTIST_LIST_SELECT = "_id name images createdAt updatedAt";
const ALBUM_LIST_SELECT =
  "_id title artist images coverAccentHex releaseYear type createdAt updatedAt";

const SONG_MINIMAL_SELECT =
  "_id title images coverAccentHex duration playCount albumId createdAt trackNumber discNumber explicit";

const attachSongsToAlbums = async (albums) => {
  if (!albums.length) return albums;

  const albumIds = albums.map((album) => album._id);
  const songs = await Song.find({ albumId: { $in: albumIds } })
    .select(SONG_MINIMAL_SELECT)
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

const toSectionPayload = (preview, items) => ({
  preview,
  total: items.length,
  items,
});

const buildAlbumSection = async (albumIds = []) => {
  if (!albumIds.length) {
    return toSectionPayload([], []);
  }

  const rawAlbums = await Album.find({ _id: { $in: albumIds } })
    .select(ALBUM_LIST_SELECT)
    .populate("artist", "name images")
    .lean();
  const ordered = orderByIds(rawAlbums, albumIds);
  // Only preview cards need tracks for hover-play; show-all items stay light.
  const previewBase = ordered.slice(0, HUB_SECTION_LIMIT);
  const preview = await attachSongsToAlbums(previewBase);
  const previewById = new Map(
    preview.map((album) => [album._id.toString(), album]),
  );
  const items = ordered.map((album) => {
    const enriched = previewById.get(album._id.toString());
    return enriched ?? { ...album, songs: [] };
  });

  return toSectionPayload(preview, items);
};

const buildArtistSection = async (artistIds = []) => {
  if (!artistIds.length) {
    return toSectionPayload([], []);
  }

  const rawArtists = await Artist.find({ _id: { $in: artistIds } })
    .select(ARTIST_LIST_SELECT)
    .lean();
  const items = orderByIds(rawArtists, artistIds);
  const preview = items.slice(0, HUB_SECTION_LIMIT);

  return toSectionPayload(preview, items);
};

const buildSongSection = async (songIds = []) => {
  if (!songIds.length) {
    return toSectionPayload([], []);
  }

  const rawSongs = await Song.find({ _id: { $in: songIds } })
    .select(SONG_MINIMAL_SELECT)
    .populate({ path: "artist", model: "Artist", select: "name images" })
    .lean();
  const items = orderByIds(rawSongs, songIds);

  return toSectionPayload(items.slice(0, HUB_SECTION_LIMIT), items);
};

const buildStyleSections = async (hub) =>
  Promise.all(
    (hub.styleSections ?? []).map(async ({ slug, albumIds }) => ({
      slug,
      localizedNames: hub.styles?.find((s) => s.slug === slug)?.localizedNames,
      // Only the shelf: "show all" of a style is its chip.
      albums: (await buildAlbumSection(albumIds.slice(0, HUB_SECTION_LIMIT))).preview,
    })),
  );

const buildPlaylistSection = async (playlistIds = []) => {
  if (!playlistIds.length) {
    return toSectionPayload([], []);
  }

  // List cards don't need embedded tracks — UniversalPlayButton lazy-loads.
  const rawPlaylists = await Playlist.find({ _id: { $in: playlistIds } })
    .select(
      "_id title description images coverAccentHex isPublic owner sourceName localizedNames type createdAt updatedAt",
    )
    .populate("owner", "fullName images")
    .lean();
  const items = orderByIds(rawPlaylists, playlistIds).map((playlist) => ({
    ...playlist,
    songs: [],
  }));
  const preview = items.slice(0, HUB_SECTION_LIMIT);

  return toSectionPayload(preview, items);
};

export const getHubs = async (req, res, next) => {
  try {
    const hubs = await Hub.find({})
      .select(HUB_LIST_SELECT)
      .sort({ categoryType: 1, order: 1, trackCount: -1 })
      .lean();

    const publicHubs = await attachPreviewCoversToHubs(hubs);

    res.status(200).json({ hubs: publicHubs });
  } catch (error) {
    next(error);
  }
};

export const getHubTree = async (req, res, next) => {
  try {
    const hubs = await Hub.find({ slug: { $ne: null } })
      .select("_id slug name localizedNames categoryType accentColor previewCovers trackCount styles languages")
      .sort({ order: 1, trackCount: -1 })
      .lean();

    const toNode = (hub) => ({
      ...toPublicHub(hub),
      previewCovers: hub.previewCovers,
      trackCount: hub.trackCount,
      languages: hub.languages,
      ...(hub.categoryType === "Genre" && { styles: hub.styles }),
    });

    res.status(200).json({
      genres: hubs.filter((h) => h.categoryType === "Genre").map(toNode),
      contexts: hubs.filter((h) => h.categoryType === "Mood").map(toNode),
    });
  } catch (error) {
    next(error);
  }
};

/** Genre hubs in the order of the user's taste; empty without any. */
export const getHubsForUser = async (req, res, next) => {
  try {
    const [catalog, signals, hubs] = await Promise.all([
      loadMixCatalog(),
      loadTasteSignals(req.user.id),
      Hub.find({ categoryType: "Genre" }).select("_id slug").lean(),
    ]);
    const { seeds } = toSeeds(catalog, seedWeights(signals), signals);
    const bySlug = new Map(hubs.map((h) => [h.slug, h._id]));
    const ids = rootGroups(seeds)
      .map((g) => bySlug.get(g.root))
      .filter(Boolean);

    res.status(200).json({ ids });
  } catch (error) {
    next(error);
  }
};

const fail = (res, status, message) => {
  // cacheRoute keeps whatever goes through res.json.
  res.locals.skipCache = true;
  return res.status(status).json({ message });
};

export const getHubById = async (req, res, next) => {
  try {
    const { id } = req.params;
    const hub = mongoose.isValidObjectId(id) ? await Hub.findById(id).lean() : null;

    if (!hub) {
      return fail(res, 404, "Hub not found");
    }

    const style = req.query.style || null;
    const language = req.query.language || null;
    if (style && !hub.styles?.some((s) => s.slug === style)) {
      return fail(res, 400, "Unknown style for this hub");
    }
    if (language && !hub.languages?.some((l) => l.code === language)) {
      return fail(res, 400, "Unknown language for this hub");
    }

    const filtered = style || language;
    const content = filtered ? await composeFilteredHub(hub, { style, language }) : hub;
    const styleNames = new Map((hub.styles ?? []).map((s) => [s.slug, s.localizedNames]));

    const [songs, albums, artists, playlists, styleSections] = await Promise.all([
      buildSongSection(content.songIds),
      buildAlbumSection(content.albumIds),
      buildArtistSection(content.artistIds),
      buildPlaylistSection(content.playlistIds),
      filtered ? [] : buildStyleSections(hub),
    ]);

    res.status(200).json({
      hub: {
        ...toPublicHub(hub),
        trackCount: content.trackCount,
        styles: (content.styles ?? []).map((s) => ({
          slug: s.slug,
          localizedNames: styleNames.get(s.slug),
          trackCount: s.trackCount,
        })),
        languages: content.languages ?? [],
      },
      filters: { style, language },
      songs,
      albums,
      artists,
      playlists,
      styleSections,
    });
  } catch (error) {
    next(error);
  }
};
