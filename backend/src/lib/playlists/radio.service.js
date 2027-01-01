// Radios: a playlist of what sounds like one song or one artist, each user's own. Made when it is
// first opened and rebuilt in place, so its id can be saved, downloaded and shared.
import mongoose from "mongoose";
import { Artist } from "../../models/artist.model.js";
import { Playlist } from "../../models/playlist.model.js";
import { SavedPlaylist } from "../../models/savedPlaylist.model.js";
import { Song } from "../../models/song.model.js";
import { CDN_DEFAULT_ALBUM_COVER, CDN_DEFAULT_ARTIST_IMAGE } from "../../constants/cdn.js";
import { buildStaticCdnImages, getLargeImageUrl } from "../media/imageVariants.service.js";
import {
  loadMixCatalog,
  loadTasteSignals,
  toCatalogSong,
  toSeeds,
} from "../recommendations/mixBuilder.service.js";
import { artistSeeds, planRadio } from "../recommendations/radio.js";
import { toTracks, trackSongIds } from "./playlistTracks.js";
import { getPlaylistMadeForId } from "./playlistAccess.js";
import { createRadioCover, deleteRadioCover } from "./radioCover.service.js";

const DAY_MS = 86_400_000;
const STALE_MS = 7 * DAY_MS;
/** Opening a stale radio rebuilds it, so one built this long ago has not been opened for a month. */
const ABANDONED_MS = STALE_MS + 30 * DAY_MS;
/** Fewer songs than this is not a radio. */
const MIN_SONGS = 5;

const toObjectId = (id) => new mongoose.Types.ObjectId(String(id));

export const radioLabels = (name) => ({
  title: `${name} Radio`,
  localizedNames: { en: `${name} Radio`, ru: `Радио «${name}»`, uk: `Радіо «${name}»` },
});

/** What the radio is of: its name and picture, the seeds and the first song. Null when it's gone. */
const loadSource = async (kind, id, catalog) => {
  if (kind === "artist") {
    const artist = await Artist.findById(id).select("name images").lean();
    if (!artist) return null;
    const seeds = artistSeeds(id, catalog);
    return { name: artist.name, images: artist.images, artistIds: [id], seeds, first: seeds[0]?.song };
  }
  const song = await Song.findById(id).select("title artist albumId duration images tagsV2").lean();
  if (!song) return null;
  const known = catalog.find((s) => s.id === id);
  const first = known ?? toCatalogSong(song, null, null);
  return {
    name: song.title,
    images: song.images,
    artistIds: first.artists,
    first,
    // A fresh upload has no vector yet: its artist's other songs speak for it.
    seeds: known ? [{ song: known, w: 1 }] : artistSeeds(first.artists[0], catalog),
  };
};

const makeCover = async (source, songs) => {
  const images = source.images?.length
    ? source.images
    : buildStaticCdnImages(CDN_DEFAULT_ALBUM_COVER);
  try {
    const own = new Set(source.artistIds);
    const ids = [...new Set(songs.flatMap((s) => s.artists.slice(0, 1)))].filter((a) => !own.has(a));
    const artists = await Artist.find({ _id: { $in: ids } }).select("images").lean();
    const urlOf = new Map(artists.map((a) => [String(a._id), getLargeImageUrl(a.images)]));
    const sides = ids.map((a) => urlOf.get(a)).filter((url) => url && url !== CDN_DEFAULT_ARTIST_IMAGE);
    return await createRadioCover(getLargeImageUrl(images), sides);
  } catch (error) {
    console.error("[radio] cover failed, using the source's picture:", error.message);
    return { images, imagePublicId: null, coverAccentHex: null };
  }
};

/** Builds the radio, or rebuilds `current`. Returns its id, null when there is nothing to play. */
const buildRadio = async (userId, kind, id, current) => {
  const [catalog, signals] = await Promise.all([
    loadMixCatalog({ allowStale: true }),
    loadTasteSignals(userId),
  ]);
  const source = await loadSource(kind, id, catalog);
  if (!source?.first) return null;

  const { disliked, dislikes } = toSeeds(catalog, signals);
  const hidden = signals.feedback
    .filter((f) => f.kind === "hide" && current && String(f.playlist) === String(current._id))
    .map((f) => String(f.song));
  const songs = planRadio(source, catalog, {
    exclude: new Set([...disliked, ...hidden]),
    dislikes,
    recent: current ? new Set(trackSongIds(current).map(String)) : null,
  });
  if (songs.length < MIN_SONGS) return null;

  const playlist = await Playlist.findOneAndUpdate(
    { madeFor: toObjectId(userId), type: "RADIO", sourceKey: `${kind}:${id}` },
    {
      $set: {
        ...radioLabels(source.name),
        description: "",
        sourceId: toObjectId(id),
        sourceName: source.name,
        tracks: toTracks(songs.map((s) => toObjectId(s.id))),
        owner: null,
        isSystem: true,
        isPublic: false,
        lastGeneratedAt: new Date(),
        // The picture stays the same on a rebuild: library and recent lists keep pointing at it.
        ...(current?.imagePublicId ? {} : await makeCover(source, songs)),
      },
    },
    { upsert: true, returnDocument: "after" },
  );
  return String(playlist._id);
};

/** Builds in progress: a double click must not make two radios. */
const pending = new Map();

const buildOnce = (userId, kind, id, current) => {
  const key = `${userId}:${kind}:${id}`;
  if (!pending.has(key)) {
    pending.set(
      key,
      buildRadio(String(userId), kind, id, current).finally(() => pending.delete(key)),
    );
  }
  return pending.get(key);
};

/** @returns {Promise<string | null>} the id of the user's radio, made if there is none yet */
export const openRadio = async (userId, kind, id) => {
  const existing = await Playlist.findOne({
    madeFor: toObjectId(userId),
    type: "RADIO",
    sourceKey: `${kind}:${id}`,
  })
    .select("_id")
    .lean();
  // A stale one is rebuilt when the playlist itself is read.
  return existing ? String(existing._id) : buildOnce(userId, kind, id, null);
};

/** Rebuilds a radio its owner opens after a week. Says whether it changed. */
export const refreshRadioIfStale = async (playlist, viewerId) => {
  if (playlist.type !== "RADIO" || !viewerId) return false;
  if (getPlaylistMadeForId(playlist.madeFor) !== String(viewerId)) return false;
  if (Date.now() - new Date(playlist.lastGeneratedAt).getTime() < STALE_MS) return false;
  try {
    const [kind, id] = playlist.sourceKey.split(":");
    const current = await Playlist.findById(playlist._id).select("tracks imagePublicId").lean();
    return Boolean(await buildOnce(viewerId, kind, id, current));
  } catch (error) {
    // Last week's songs are better than an error.
    console.error("[radio] refresh failed:", error);
    return false;
  }
};

/** Cron: radios nobody saved and their owner has not opened for a month. */
export const deleteAbandonedRadios = async ({ now = Date.now() } = {}) => {
  const old = await Playlist.find({
    type: "RADIO",
    lastGeneratedAt: { $lt: new Date(now - ABANDONED_MS) },
  })
    .select("images imagePublicId")
    .lean();
  const saved = new Set(
    (await SavedPlaylist.distinct("playlist", { playlist: { $in: old.map((p) => p._id) } })).map(String),
  );
  let deleted = 0;
  for (const radio of old) {
    if (saved.has(String(radio._id))) continue;
    await Playlist.deleteOne({ _id: radio._id });
    await deleteRadioCover(radio).catch((error) => console.error("[radio] cover delete failed:", error.message));
    deleted += 1;
  }
  return deleted;
};
