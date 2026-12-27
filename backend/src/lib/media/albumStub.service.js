import { Song } from "../../models/song.model.js";
import { Album } from "../../models/album.model.js";
import { Artist } from "../../models/artist.model.js";
import {
  deleteFromBunny,
  getPathFromUrl,
} from "../media/bunny.service.js";
import {
  deleteSongAudioMedia,
  deleteSongInstrumentalMedia,
} from "./songUpload.service.js";
import {
  getAlbumDataFromSpotify,
  getArtistDataFromSpotify,
} from "../integrations/spotifyService.js";
import {
  extractCoverAccentHexFromBuffer,
  extractCoverAccentHexFromUrl,
  isSkippableCoverImageUrl,
} from "../media/coverAccent.service.js";
import {
  CDN_DEFAULT_ALBUM_COVER,
  CDN_DEFAULT_ARTIST_IMAGE,
} from "../../constants/cdn.js";
import {
  deleteImageVariants,
  toImageFields,
  uploadImageVariantsFromSource,
} from "../media/imageVariants.service.js";
import axios from "axios";

const DOWNLOAD_OPTS = {
  responseType: "arraybuffer",
  timeout: 20000,
  maxContentLength: 8 * 1024 * 1024,
};

const albumTypeFromTrackCount = (totalTracks) => {
  if (totalTracks === 1) return "Single";
  if (totalTracks >= 2 && totalTracks <= 6) return "EP";
  return "Album";
};

const resolveOrCreateArtists = async (spotifyArtists) => {
  const DEFAULT_ARTIST_IMAGE_URL = CDN_DEFAULT_ARTIST_IMAGE;
  const artistIds = [];
  const uploadedBunnyPaths = [];

  for (const spotifyArtist of spotifyArtists || []) {
    let artist = await Artist.findOne({ name: spotifyArtist.name });
    if (!artist) {
      const artistDetails = await getArtistDataFromSpotify(spotifyArtist.id);
      const artistImageUrl =
        artistDetails?.images?.[0]?.url || DEFAULT_ARTIST_IMAGE_URL;
      const imageUploadResult = await uploadImageVariantsFromSource(
        artistImageUrl,
        "artists",
      );
      for (const img of imageUploadResult.images) {
        uploadedBunnyPaths.push(getPathFromUrl(img.url));
      }
      artist = new Artist({
        name: spotifyArtist.name,
        coverAccentHex: await extractCoverAccentHexFromUrl(artistImageUrl),
        ...toImageFields(imageUploadResult),
      });
      await artist.save();
    }
    artistIds.push(artist._id);
  }

  return { artistIds, uploadedBunnyPaths };
};

/**
 * Create a queued album stub from Spotify metadata (visible in admin table immediately).
 */
export const createQueuedAlbumStubFromSpotify = async (
  spotifyAlbumUrl,
  addedBy,
) => {
  const spotifyAlbumData = await getAlbumDataFromSpotify(spotifyAlbumUrl);
  if (!spotifyAlbumData) {
    const err = new Error("Could not get album data from Spotify.");
    err.isSpotifyAlbumMissing = true;
    throw err;
  }

  // Different artists may have albums with the same title.
  const artistNames = new Set(
    (spotifyAlbumData.artists || []).map((a) => a.name.toLowerCase()),
  );
  const sameTitle = await Album.find({ title: spotifyAlbumData.name })
    .populate("artist", "name")
    .setOptions({ includeQueued: true });
  const existingAlbum = sameTitle.find((album) =>
    album.artist.some((a) => artistNames.has(a.name.toLowerCase())),
  );
  if (existingAlbum) {
    const err = new Error(
      `Альбом с названием "${spotifyAlbumData.name}" уже существует.`,
    );
    err.statusCode = 409;
    err.existingAlbum = existingAlbum;
    throw err;
  }

  const DEFAULT_ALBUM_IMAGE_URL = CDN_DEFAULT_ALBUM_COVER;
  const uploadedBunnyPaths = [];

  try {
    const { artistIds, uploadedBunnyPaths: artistPaths } =
      await resolveOrCreateArtists(spotifyAlbumData.artists);
    uploadedBunnyPaths.push(...artistPaths);

    if (artistIds.length === 0) {
      throw new Error("Spotify album has no artists.");
    }

    const tracks =
      spotifyAlbumData.tracks?.items || spotifyAlbumData.tracks || [];
    const tracksTotal =
      spotifyAlbumData.total_tracks || tracks.length || 0;

    const albumImageUrl =
      spotifyAlbumData.images?.[0]?.url || DEFAULT_ALBUM_IMAGE_URL;
    let albumCoverAccentHex = null;
    let albumImageUpload;

    if (!isSkippableCoverImageUrl(albumImageUrl)) {
      const imgRes = await axios.get(albumImageUrl, DOWNLOAD_OPTS);
      const imgBuf = Buffer.from(imgRes.data);
      albumCoverAccentHex = await extractCoverAccentHexFromBuffer(imgBuf);
      albumImageUpload = await uploadImageVariantsFromSource(imgBuf, "albums");
    } else {
      albumImageUpload = await uploadImageVariantsFromSource(
        albumImageUrl,
        "albums",
      );
    }
    for (const img of albumImageUpload.images) {
      uploadedBunnyPaths.push(getPathFromUrl(img.url));
    }

    const album = new Album({
      title: spotifyAlbumData.name,
      artist: artistIds,
      ...toImageFields(albumImageUpload),
      releaseYear: parseInt(
        String(spotifyAlbumData.release_date || "").split("-")[0],
        10,
      ),
      type: albumTypeFromTrackCount(tracksTotal),
      coverAccentHex: albumCoverAccentHex,
      status: "queued",
      addedBy,
      spotifyAlbumUrl,
      upload: {
        phase: "queued",
        tracksDone: 0,
        tracksTotal,
        percent: 0,
      },
    });
    await album.save();

    return { album, spotifyAlbumData };
  } catch (error) {
    await Promise.allSettled(
      uploadedBunnyPaths.map((bunnyPath) => {
        if (!bunnyPath) return Promise.resolve();
        return deleteFromBunny(bunnyPath);
      }),
    );
    throw error;
  }
};

/** Delete all songs for an album (audio + non-shared covers). Exported for idempotent re-ingest. */
export const deleteAlbumSongsAndMedia = async (album) => {
  const songsInAlbum = await Song.find({ albumId: album._id });
  for (const song of songsInAlbum) {
    await deleteSongAudioMedia(song);
    await deleteSongInstrumentalMedia(song);
    const sameCover =
      song.imagePublicId &&
      album.imagePublicId &&
      song.imagePublicId === album.imagePublicId;
    if (!sameCover) {
      await deleteImageVariants(song);
    }
  }
  await Song.deleteMany({ albumId: album._id });
};

/**
 * Wipe partial ingest (songs + audio) but keep the queued album stub.
 * Resets upload progress so recovery can restart from scratch.
 * @returns {boolean} false if stub missing or not queued
 */
export const purgePartialAlbumIngest = async (albumId) => {
  const album = await Album.findById(albumId).setOptions({
    includeQueued: true,
  });
  if (!album || album.status !== "queued") return false;

  await deleteAlbumSongsAndMedia(album);

  const tracksTotal = album.upload?.tracksTotal ?? 0;
  await Album.findByIdAndUpdate(albumId, {
    $set: {
      ingestJobId: null,
      upload: {
        phase: "queued",
        tracksDone: 0,
        tracksTotal,
        percent: 0,
      },
    },
  }).setOptions({ includeQueued: true });

  return true;
};

/**
 * Delete a queued/partial album and its songs + media (cancel or failed ingest).
 */
export const deleteAlbumStubAndMedia = async (albumId) => {
  const album = await Album.findById(albumId).setOptions({
    includeQueued: true,
  });
  if (!album) return;

  await deleteImageVariants(album);
  await deleteAlbumSongsAndMedia(album);
  await Album.deleteOne({ _id: albumId });
};
