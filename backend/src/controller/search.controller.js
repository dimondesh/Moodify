import { Song } from "../models/song.model.js";
import { Album } from "../models/album.model.js";
import { Playlist } from "../models/playlist.model.js";
import { Artist } from "../models/artist.model.js";
import { User } from "../models/user.model.js";
import { searchCatalog } from "../lib/search/searchIndex.service.js";

const SONG_MINIMAL_SELECT =
  "_id title artist albumId images coverAccentHex duration playCount explicit";
const ARTIST_LIST_SELECT =
  "_id name images coverAccentHex createdAt updatedAt";
const ALBUM_LIST_SELECT =
  "_id title artist images coverAccentHex releaseYear type createdAt updatedAt";
const PLAYLIST_LIST_SELECT =
  "_id title description images coverAccentHex isPublic owner sourceName localizedNames type createdAt updatedAt";

const TOP_RESULTS_LIMIT = 4;
const PREVIEW_MAX_LIMIT = 8;
const CATEGORY_DEFAULT_LIMIT = 10;
const CATEGORY_MAX_LIMIT = 50;
const ARTISTS_LIMIT = 20;

const formatSong = (song) => ({
  ...song,
  _id: song._id.toString(),
  albumId: song.albumId?._id
    ? song.albumId._id.toString()
    : song.albumId
      ? song.albumId.toString()
      : null,
  artist: song.artist
    ? song.artist.map((a) => ({ ...a, _id: a._id.toString() }))
    : [],
  genres: [],
  moods: [],
});

const formatSongWithAlbum = (song) => ({
  ...formatSong(song),
  albumTitle: song.albumId?.title || null,
  albumImages: song.albumId?.images || [],
});

const formatAlbum = (album) => ({
  ...album,
  _id: album._id.toString(),
  // Play button lazy-loads tracks — don't embed full track lists in search.
  songs: [],
});

const formatArtist = (artist) => ({
  ...artist,
  _id: artist._id.toString(),
  songs: [],
});

/** Load docs for ranked ids, keeping the ranking order. */
async function findRanked(query, ids) {
  if (!ids.length) return [];
  const docs = await query.where({ _id: { $in: ids } }).lean();
  const byId = new Map(docs.map((doc) => [doc._id.toString(), doc]));
  return ids.map((id) => byId.get(id)).filter(Boolean);
}

async function findSongs(result, limit) {
  const songs = await findRanked(
    Song.find()
      .select(SONG_MINIMAL_SELECT)
      .populate("artist", "name images")
      .populate("albumId", "title images"),
    result.songs.slice(0, limit),
  );
  return songs.map((song) => {
    const lyricsMatch = result.lyricsLines.get(song._id.toString());
    return { ...song, ...(lyricsMatch ? { lyricsMatch } : {}) };
  });
}

const findAlbums = (result, limit) =>
  findRanked(
    Album.find().select(ALBUM_LIST_SELECT).populate("artist", "name images"),
    result.albums.slice(0, limit),
  );

const findArtists = (result, limit) =>
  findRanked(
    Artist.find().select(ARTIST_LIST_SELECT),
    result.artists.slice(0, limit),
  );

/** Mix songs, albums, and artists, starting with the best match's kind. */
function buildTopResults(songs, albums, artists, topKind, limit) {
  const pools = [
    { kind: "song", items: [...songs] },
    { kind: "album", items: [...albums] },
    { kind: "artist", items: [...artists] },
  ]
    .filter((pool) => pool.items.length > 0)
    .sort((a, b) => Number(b.kind === topKind) - Number(a.kind === topKind));

  const topResults = [];
  let poolIndex = 0;
  let guard = 0;

  while (
    topResults.length < limit &&
    pools.some((pool) => pool.items.length > 0) &&
    guard < limit * pools.length
  ) {
    const pool = pools[poolIndex % pools.length];
    if (pool.items.length > 0) {
      const item = pool.items.shift();
      if (pool.kind === "song") {
        topResults.push({ kind: "song", ...formatSongWithAlbum(item) });
      } else if (pool.kind === "album") {
        topResults.push({ kind: "album", ...formatAlbum(item) });
      } else {
        topResults.push({ kind: "artist", ...formatArtist(item) });
      }
    }
    poolIndex += 1;
    guard += 1;
  }

  return topResults;
}

async function handleSearchPreview(q, limit, res) {
  const result = await searchCatalog(q);
  const [songs, albums, artists] = await Promise.all([
    findSongs(result, limit),
    findAlbums(result, limit),
    findArtists(result, limit),
  ]);

  return res.json({
    topResults: buildTopResults(
      songs,
      albums,
      artists,
      result.top?.kind,
      limit,
    ),
    counts: {
      songs: result.songs.length,
      albums: result.albums.length,
      artists: result.artists.length,
    },
  });
}

async function handleSearchByType(q, type, limit, res) {
  const result = await searchCatalog(q);

  if (type === "songs") {
    const songs = await findSongs(result, limit);
    return res.json({ songs: songs.map(formatSongWithAlbum) });
  }

  if (type === "albums") {
    const albums = await findAlbums(result, limit);
    return res.json({ albums: albums.map(formatAlbum) });
  }

  if (type === "artists") {
    const artists = await findArtists(result, limit);
    return res.json({ artists: artists.map(formatArtist) });
  }

  return res.status(400).json({ message: "Invalid search type" });
}

export const searchSongs = async (req, res, next) => {
  try {
    const { q, preview, type, limit: limitParam } = req.query;

    if (!q || q.trim() === "") {
      if (preview === "1" || preview === "true") {
        return res.json({
          topResults: [],
          counts: { songs: 0, albums: 0, artists: 0 },
        });
      }
      if (type) {
        const empty = { songs: [], albums: [], artists: [] };
        return res.json(empty);
      }
      return res.json({
        songs: [],
        albums: [],
        playlists: [],
        artists: [],
        users: [],
      });
    }

    if (preview === "1" || preview === "true") {
      const previewLimit = Math.min(
        Math.max(parseInt(limitParam, 10) || TOP_RESULTS_LIMIT, 1),
        PREVIEW_MAX_LIMIT,
      );
      return handleSearchPreview(q, previewLimit, res);
    }

    if (type) {
      const parsedLimit = Math.min(
        Math.max(parseInt(limitParam, 10) || CATEGORY_DEFAULT_LIMIT, 1),
        CATEGORY_MAX_LIMIT,
      );
      return handleSearchByType(q, type, parsedLimit, res);
    }

    const result = await searchCatalog(q);

    const [songsRaw, albumsRaw, artistsRaw, playlistsRaw, usersRaw] =
      await Promise.all([
        findSongs(result, CATEGORY_MAX_LIMIT),
        findAlbums(result, CATEGORY_MAX_LIMIT),
        findArtists(result, ARTISTS_LIMIT),
        findRanked(
          // isPublic again: the index may be a minute behind.
          Playlist.find({ isPublic: true })
            .select(PLAYLIST_LIST_SELECT)
            .populate("owner", "fullName"),
          result.playlists.slice(0, CATEGORY_MAX_LIMIT),
        ),
        findRanked(
          User.find().select("fullName images"),
          result.users.slice(0, CATEGORY_MAX_LIMIT),
        ),
      ]);

    const songs = songsRaw.map(formatSongWithAlbum);
    const albums = albumsRaw.map(formatAlbum);
    const playlists = playlistsRaw.map((playlist) => ({
      ...playlist,
      _id: playlist._id.toString(),
      owner: playlist.owner
        ? {
            _id: playlist.owner._id.toString(),
            fullName: playlist.owner.fullName,
          }
        : null,
      songs: [],
    }));
    const artists = artistsRaw.map(formatArtist);
    const users = usersRaw.map((user) => ({
      _id: user._id.toString(),
      fullName: user.fullName,
      images: user.images || [],
      type: "user",
    }));

    const { top } = result;
    return res.json({ top, songs, albums, playlists, artists, users });
  } catch (error) {
    next(error);
  }
};
