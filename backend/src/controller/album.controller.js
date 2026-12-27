import { Album } from "../models/album.model.js";
import { Song } from "../models/song.model.js";
import { getTrendingAlbums as findTrendingAlbums } from "../lib/home/trending.service.js";

const SONG_MINIMAL_SELECT =
  "_id title images coverAccentHex duration playCount albumId createdAt discNumber trackNumber explicit";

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

export const getAllAlbums = async (req, res, next) => {
  try {
    const albums = await Album.find()
      .populate("artist", "name images")
      .lean();

    res.status(200).json(await attachSongsToAlbums(albums));
  } catch (error) {
    next(error);
  }
};

export const getAlbumById = async (req, res, next) => {
  try {
    const { id } = req.params;

    const album = await Album.findById(id)
      .populate("artist", "name images")
      .lean();

    if (!album) {
      return res
        .status(404)
        .json({ success: false, message: "Album not found" });
    }

    const [albumWithSongs] = await attachSongsToAlbums([album]);
    res.status(200).json({ album: albumWithSongs });
  } catch (error) {
    next(error);
  }
};

export const getTrendingAlbums = async (req, res, next) => {
  try {
    res.json(await findTrendingAlbums());
  } catch (error) {
    next(error);
  }
};
