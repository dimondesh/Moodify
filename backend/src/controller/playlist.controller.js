import { Playlist } from "../models/playlist.model.js";
import { LikedSong } from "../models/likedSong.model.js";
import { User } from "../models/user.model.js";
import { Song } from "../models/song.model.js";
import { SavedPlaylist } from "../models/savedPlaylist.model.js";
import {
  TrackFeedback,
  isSystemPlaylist,
  withoutRejected,
} from "../models/trackFeedback.model.js";
import { getPlaylistEmbeddingRecommendations, getSmartShuffleTracks } from "../lib/recommendations/recommendation.service.js";
import { deletePlaylistCoverFromCdn } from "../lib/playlists/playlistCover.service.js";
import {
  buildStaticCdnImages,
  toImageFields,
  replaceEntityImageVariants,
  uploadImageVariantsFromSource,
} from "../lib/media/imageVariants.service.js";
import fs from "fs/promises";
import mongoose from "mongoose";
import {
  extractCoverAccentHexFromBuffer,
} from "../lib/media/coverAccent.service.js";
import {
  CDN_DEFAULT_ALBUM_COVER,
  CDN_LIKED_PLAYLIST_IMAGES,
  CDN_SYSTEM_PLAYLIST_ACCENT_BY_TYPE,
  applySystemPlaylistCoverAccent,
} from "../constants/cdn.js";
import { USER_CREATED_PLAYLIST_TYPE, LIKED_PLAYLIST_ID } from "../constants/playlistTypes.js";
import {
  canEditPlaylistTracks,
  canUserViewPlaylist,
  isPlaylistOwner,
} from "../lib/playlists/playlistAccess.js";
import {
  SONG_MINIMAL_SELECT,
  populateTrackAuthors,
  populateTracks,
  toTracks,
  withFlatSongs,
} from "../lib/playlists/playlistTracks.js";
import {
  findPlaylistByInvite,
  getOrCreateInvite,
  joinByInvite,
  notifyPlaylistUpdated,
  removeCollaborator,
} from "../lib/playlists/playlistCollab.service.js";
import { invalidatePersonalizedHomeCache } from "../lib/home/homeFeedQueue.service.js";

import { openRadio, refreshRadioIfStale } from "../lib/playlists/radio.service.js";

export { LIKED_PLAYLIST_ID };

/** A playlist with its people and songs, ready for the client. */
const loadPlaylist = async (playlistId) =>
  withFlatSongs(
    await Playlist.findById(playlistId)
      .populate("owner", "fullName images")
      .populate("madeFor", "fullName images")
      .populate("collaborators", "fullName images")
      .populate(populateTracks())
      .populate(populateTrackAuthors)
      .lean(),
  );

const PRIVATE_PLAYLIST = "Access denied. This is a private playlist.";
const NOT_OWNER = "Access denied. You are not the owner of this playlist.";

const likedSongPopulate = {
  path: "song",
  select: SONG_MINIMAL_SELECT,
  populate: {
    path: "artist",
    model: "Artist",
    select: "name images",
  },
};

export async function buildVirtualLikedPlaylist(
  userId,
  { populateSongs = false } = {},
) {
  let query = LikedSong.find({ user: userId }).sort({ likedAt: -1 });
  if (populateSongs) {
    query = query.populate(likedSongPopulate);
  }

  const likedDocs = await query.lean();
  if (likedDocs.length === 0) {
    return null;
  }

  const owner = await User.findById(userId)
    .select("fullName images")
    .lean();

  const songs = populateSongs
    ? likedDocs
        .filter((d) => d.song)
        .map((d) => ({ ...d.song, likedAt: d.likedAt }))
    : likedDocs.map((d) => d.song).filter(Boolean);

  const latestLikedAt = likedDocs[0]?.likedAt;
  const now = new Date();

  return {
    _id: LIKED_PLAYLIST_ID,
    title: "Liked Songs",
    images: CDN_LIKED_PLAYLIST_IMAGES,
    coverAccentHex: CDN_SYSTEM_PLAYLIST_ACCENT_BY_TYPE.LIKED_SONGS,
    type: "LIKED_SONGS",
    isSystem: true,
    isPublic: false,
    owner: owner ?? { _id: userId },
    songs,
    createdAt: latestLikedAt ?? now,
    updatedAt: latestLikedAt ?? now,
  };
}

function rejectVirtualLikedPlaylistMutation(playlistId, res) {
  if (playlistId === LIKED_PLAYLIST_ID) {
    return res
      .status(400)
      .json({ message: "This playlist cannot be modified." });
  }
  return null;
}

export const createPlaylist = async (req, res, next) => {
  try {
    const { title, description, isPublic } = req.body;
    const ownerId = req.user.id;

    if (!title) {
      return res.status(400).json({ message: "Playlist title is required" });
    }

    let imageFields = {
      imagePublicId: null,
      images: buildStaticCdnImages(CDN_DEFAULT_ALBUM_COVER),
    };
    let coverAccentHex = null;

    if (req.files && req.files.image) {
      const coverBuf = await fs.readFile(req.files.image.tempFilePath);
      coverAccentHex = await extractCoverAccentHexFromBuffer(coverBuf);
      const imageUpload = await uploadImageVariantsFromSource(
        req.files.image,
        "playlist_covers",
      );
      imageFields = toImageFields(imageUpload);
    }

    const playlist = new Playlist({
      title,
      description,
      ...imageFields,
      coverAccentHex,
      owner: ownerId,
      isPublic: isPublic === "true",
    });

    await playlist.save();

    res.status(201).json(withFlatSongs(playlist.toObject()));
  } catch (error) {
    console.error("Error in createPlaylist:", error);
    next(error);
  }
};

export const getMyPlaylists = async (req, res, next) => {
  try {
    const userId = req.user.id;

    // Only user-created playlists; generated mixes/smart lists stay out until saved to library.
    const createdPlaylists = await Playlist.find({
      owner: userId,
      type: USER_CREATED_PLAYLIST_TYPE,
    })
      .populate("owner", "fullName images")
      .populate(populateTracks())
      .lean();

    const savedRows = await SavedPlaylist.find({ user: userId })
      .sort({ addedAt: -1 })
      .populate({
        path: "playlist",
        populate: [
          { path: "owner", select: "fullName images" },
          populateTracks(),
        ],
      })
      .lean();

    const addedPlaylists = savedRows
      .filter((row) => row.playlist)
      .map((row) => ({
        ...row.playlist,
        addedAt: row.addedAt,
      }));

    const combinedPlaylistsMap = new Map();

    createdPlaylists.forEach((p) => {
      combinedPlaylistsMap.set(p._id.toString(), p);
    });

    addedPlaylists.forEach((p) => {
      combinedPlaylistsMap.set(p._id.toString(), p);
    });

    const allMyPlaylists = Array.from(combinedPlaylistsMap.values()).map(
      (playlist) => applySystemPlaylistCoverAccent(withFlatSongs(playlist)),
    );
    const likedVirtual = await buildVirtualLikedPlaylist(userId, {
      populateSongs: false,
    });
    if (likedVirtual) {
      allMyPlaylists.unshift(likedVirtual);
    }

    res.status(200).json(allMyPlaylists);
  } catch (error) {
    console.error("Error in getMyPlaylists:", error);
    next(error);
  }
};

export const getPlaylistById = async (req, res, next) => {
  try {
    const playlistId = req.params.id;

    if (playlistId === LIKED_PLAYLIST_ID) {
      if (!req.user?.id) {
        return res.status(401).json({ message: "Authentication required" });
      }
      const payload = await buildVirtualLikedPlaylist(req.user.id, {
        populateSongs: true,
      });
      if (!payload) {
        return res.status(404).json({ message: "Playlist not found" });
      }
      return res.status(200).json(payload);
    }

    let playlist = await loadPlaylist(playlistId);
    if (playlist && (await refreshRadioIfStale(playlist, req.user?.id))) {
      playlist = await loadPlaylist(playlistId);
    }

    if (!playlist) {
      return res.status(404).json({ message: "Playlist not found" });
    }

    if (!canUserViewPlaylist(playlist, req.user?.id)) {
      return res
        .status(403)
        .json({ message: PRIVATE_PLAYLIST });
    }

    applySystemPlaylistCoverAccent(playlist);

    if (req.user?.id && isSystemPlaylist(playlist)) {
      const feedback = await TrackFeedback.find({
        user: req.user.id,
        // null = disliked everywhere, the id = hidden from this mix.
        playlist: { $in: [null, playlist._id] },
      })
        .select("song")
        .lean();
      playlist.songs = withoutRejected(playlist.songs, feedback);
    }

    res.status(200).json(playlist);
  } catch (error) {
    console.error("Error in getPlaylistById:", error);
    next(error);
  }
};

/** Body: { kind: "song" | "artist", id }. The user's radio of it, made on the first request. */
export const openRadioPlaylist = async (req, res, next) => {
  try {
    const { kind, id } = req.body ?? {};
    if (!["song", "artist"].includes(kind) || !mongoose.isObjectIdOrHexString(id)) {
      return res.status(400).json({ message: "Invalid radio." });
    }
    const playlistId = await openRadio(req.user.id, kind, String(id));
    if (!playlistId) {
      return res.status(404).json({ message: "No radio for this yet." });
    }
    res.status(200).json({ playlistId });
  } catch (error) {
    console.error("Error in openRadioPlaylist:", error);
    next(error);
  }
};

export const updatePlaylist = async (req, res, next) => {
  try {
    const playlistId = req.params.id;
    const rejected = rejectVirtualLikedPlaylistMutation(playlistId, res);
    if (rejected) return rejected;

    const { title, description, isPublic } = req.body;

    const playlist = await Playlist.findById(playlistId);

    if (!playlist) {
      return res.status(404).json({ message: "Playlist not found" });
    }

    if (!isPlaylistOwner(playlist, req.user.id)) {
      return res.status(403).json({ message: NOT_OWNER });
    }

    if (title) playlist.title = title;
    if (description !== undefined) playlist.description = description;
    if (isPublic !== undefined) playlist.isPublic = isPublic === "true";

    if (req.files && req.files.image) {
      const previousCover = {
        imagePublicId: playlist.imagePublicId,
        images: playlist.images,
      };
      const coverBuf = await fs.readFile(req.files.image.tempFilePath);
      playlist.coverAccentHex =
        await extractCoverAccentHexFromBuffer(coverBuf);
      await replaceEntityImageVariants(
        playlist,
        req.files.image,
        "playlist_covers",
      );
    } else if (req.body.removeImage === "true") {
      const previousCover = {
        imagePublicId: playlist.imagePublicId,
        images: playlist.images,
      };
      playlist.imagePublicId = null;
      playlist.images = buildStaticCdnImages(CDN_DEFAULT_ALBUM_COVER);
      playlist.coverAccentHex = null;
      await deletePlaylistCoverFromCdn(previousCover);
    }

    await playlist.save();
    notifyPlaylistUpdated(playlist);

    const updatedPlaylist = await loadPlaylist(playlistId);

    res.status(200).json(updatedPlaylist);
  } catch (error) {
    console.error("Error in updatePlaylist:", error);
    next(error);
  }
};

export const deletePlaylist = async (req, res, next) => {
  try {
    const playlistId = req.params.id;
    const rejected = rejectVirtualLikedPlaylistMutation(playlistId, res);
    if (rejected) return rejected;

    const playlist = await Playlist.findById(playlistId);

    if (!playlist) {
      return res.status(404).json({ message: "Playlist not found" });
    }

    if (!isPlaylistOwner(playlist, req.user.id)) {
      return res.status(403).json({ message: NOT_OWNER });
    }

    await deletePlaylistCoverFromCdn(playlist);

    await Playlist.findByIdAndDelete(playlistId);
    notifyPlaylistUpdated(playlist);
    // The cached home still lists it under "recently listened".
    await invalidatePersonalizedHomeCache(req.user.id);

    res.status(200).json({ message: "Playlist deleted successfully" });
  } catch (error) {
    console.error("Error in deletePlaylist:", error);
    next(error);
  }
};

export const addSongToPlaylist = async (req, res, next) => {
  try {
    const playlistId = req.params.id;
    const rejected = rejectVirtualLikedPlaylistMutation(playlistId, res);
    if (rejected) return rejected;

    const { songId, allowDuplicate } = req.body;

    const [playlist, song] = await Promise.all([
      Playlist.findById(playlistId).select("owner collaborators").lean(),
      Song.exists({ _id: songId }),
    ]);

    if (!playlist) {
      return res.status(404).json({ message: "Playlist not found" });
    }
    if (!song) {
      return res.status(404).json({ message: "Song not found" });
    }
    if (!canEditPlaylistTracks(playlist, req.user.id)) {
      return res.status(403).json({
        message: "Access denied. You cannot add songs to this playlist.",
      });
    }

    // $push, not save(): two people may be adding at the same moment.
    const changed = await Playlist.findOneAndUpdate(
      {
        _id: playlistId,
        ...(allowDuplicate ? {} : { "tracks.song": { $ne: songId } }),
      },
      { $push: { tracks: toTracks([songId], req.user.id, new Date())[0] } },
      { returnDocument: "after" },
    ).lean();
    if (!changed) {
      return res.status(409).json({ message: "Song already in playlist" });
    }
    notifyPlaylistUpdated(changed);

    res.status(200).json({
      message: "Song added to playlist",
      playlist: await loadPlaylist(playlistId),
    });
  } catch (error) {
    console.error("Error in addSongToPlaylist:", error);
    next(error);
  }
};

export const removeSongFromPlaylist = async (req, res, next) => {
  try {
    const { playlistId, songId } = req.params;
    const rejected = rejectVirtualLikedPlaylistMutation(playlistId, res);
    if (rejected) return rejected;

    const playlist = await Playlist.findById(playlistId)
      .select("owner collaborators")
      .lean();

    if (!playlist) {
      return res.status(404).json({ message: "Playlist not found" });
    }
    if (!canEditPlaylistTracks(playlist, req.user.id)) {
      return res.status(403).json({
        message: "Access denied. You cannot remove songs from this playlist.",
      });
    }

    const changed = await Playlist.findOneAndUpdate(
      { _id: playlistId, "tracks.song": songId },
      { $pull: { tracks: { song: songId } } },
      { returnDocument: "after" },
    ).lean();
    if (!changed) {
      return res.status(404).json({ message: "Song not found in playlist" });
    }
    notifyPlaylistUpdated(changed);

    res.status(200).json({
      message: "Song removed from playlist",
      playlist: await loadPlaylist(playlistId),
    });
  } catch (error) {
    console.error("Error in removeSongFromPlaylist:", error);
    next(error);
  }
};

export const createPlaylistInvite = async (req, res, next) => {
  try {
    const playlistId = req.params.id;
    const rejected = rejectVirtualLikedPlaylistMutation(playlistId, res);
    if (rejected) return rejected;

    const playlist = await Playlist.findById(playlistId)
      .select("owner type")
      .lean();
    if (!playlist) {
      return res.status(404).json({ message: "Playlist not found" });
    }
    if (
      !isPlaylistOwner(playlist, req.user.id) ||
      playlist.type !== USER_CREATED_PLAYLIST_TYPE
    ) {
      return res.status(403).json({ message: NOT_OWNER });
    }

    res.status(200).json(
      await getOrCreateInvite(playlistId, { reset: req.body?.reset === true }),
    );
  } catch (error) {
    next(error);
  }
};

export const getPlaylistInvite = async (req, res, next) => {
  try {
    const playlist = await findPlaylistByInvite(req.params.code)
      .select("title images coverAccentHex owner collaborators tracks.song")
      .populate("owner", "fullName images")
      .lean();
    if (!playlist) {
      return res.status(404).json({ message: "This invite no longer works." });
    }

    res.status(200).json({
      _id: playlist._id,
      title: playlist.title,
      images: playlist.images,
      coverAccentHex: playlist.coverAccentHex,
      owner: playlist.owner,
      songCount: playlist.tracks?.length ?? 0,
      collaboratorCount: playlist.collaborators?.length ?? 0,
      isMember: canEditPlaylistTracks(playlist, req.user.id),
    });
  } catch (error) {
    next(error);
  }
};

export const joinPlaylist = async (req, res, next) => {
  try {
    const { playlistId, error } = await joinByInvite(
      req.params.code,
      req.user.id,
    );
    if (error === "full") {
      return res
        .status(409)
        .json({ message: "This playlist has no room for more people." });
    }
    if (error) {
      return res.status(404).json({ message: "This invite no longer works." });
    }
    res.status(200).json({ playlistId });
  } catch (error) {
    next(error);
  }
};

/** The owner removes someone, or a collaborator leaves. */
export const deleteCollaborator = async (req, res, next) => {
  try {
    const { id: playlistId, userId } = req.params;
    const rejected = rejectVirtualLikedPlaylistMutation(playlistId, res);
    if (rejected) return rejected;
    if (!mongoose.isValidObjectId(userId)) {
      return res.status(400).json({ message: "Invalid user" });
    }

    const playlist = await Playlist.findById(playlistId).select("owner").lean();
    if (!playlist) {
      return res.status(404).json({ message: "Playlist not found" });
    }
    if (
      userId !== String(req.user.id) &&
      !isPlaylistOwner(playlist, req.user.id)
    ) {
      return res.status(403).json({ message: NOT_OWNER });
    }
    const closeInvite = userId !== String(req.user.id);
    if (!(await removeCollaborator(playlistId, userId, { closeInvite }))) {
      return res.status(404).json({ message: "Not a collaborator" });
    }
    res.status(200).json({ success: true });
  } catch (error) {
    next(error);
  }
};

export const likePlaylist = async (req, res, next) => {
  try {
    const playlistId = req.params.id;
    const userId = req.user.id;

    const playlist = await Playlist.findById(playlistId);

    if (!playlist) {
      return res.status(404).json({ message: "Playlist not found" });
    }

    if (playlist.likes.includes(userId)) {
      return res
        .status(400)
        .json({ message: "Playlist already liked by this user" });
    }

    playlist.likes.push(userId);
    await playlist.save();

    res.status(200).json({ message: "Playlist liked successfully", playlist });
  } catch (error) {
    console.error("Error in likePlaylist:", error);
    next(error);
  }
};

export const unlikePlaylist = async (req, res, next) => {
  try {
    const playlistId = req.params.id;
    const userId = req.user.id;

    const playlist = await Playlist.findById(playlistId);

    if (!playlist) {
      return res.status(404).json({ message: "Playlist not found" });
    }

    const initialLikeCount = playlist.likes.length;
    playlist.likes = playlist.likes.filter((id) => id.toString() !== userId);

    if (playlist.likes.length === initialLikeCount) {
      return res
        .status(400)
        .json({ message: "Playlist was not liked by this user" });
    }

    await playlist.save();

    res
      .status(200)
      .json({ message: "Playlist unliked successfully", playlist });
  } catch (error) {
    console.error("Error in unlikePlaylist:", error);
    next(error);
  }
};

export const getPublicPlaylists = async (
  req,
  res,
  next,
  returnInternal = false,
) => {
  try {
    const found = await Playlist.find({ isPublic: true })
      .populate("owner", "fullName images")
      .populate(populateTracks())
      .limit(18)
      .lean();
    const publicPlaylists = found.map(withFlatSongs);

    if (returnInternal) {
      return publicPlaylists;
    }
    return res.status(200).json(publicPlaylists);
  } catch (error) {
    console.error("Error in getPublicPlaylists:", error);
    if (returnInternal) {
      return [];
    }
    next(error);
  }
};

export const createPlaylistFromSong = async (req, res, next) => {
  try {
    const { title, initialSongId } = req.body;
    const ownerId = req.user.id;

    if (!title || !initialSongId) {
      return res
        .status(400)
        .json({ message: "Title and initial song ID are required." });
    }

    const song = await Song.findById(initialSongId)
      .select("images coverAccentHex albumId")
      .populate({ path: "albumId", select: "images coverAccentHex" })
      .lean();

    const sourceImages =
      song?.images?.length > 0
        ? song.images
        : song?.albumId?.images?.length > 0
          ? song.albumId.images
          : buildStaticCdnImages(CDN_DEFAULT_ALBUM_COVER);

    const coverAccentHex =
      song?.coverAccentHex ?? song?.albumId?.coverAccentHex ?? null;

    const newPlaylist = new Playlist({
      title,
      description: ``,
      isPublic: true,
      owner: ownerId,
      imagePublicId: null,
      images: sourceImages,
      coverAccentHex,
      tracks: toTracks([initialSongId], ownerId, new Date()),
    });

    await newPlaylist.save();

    res.status(201).json(withFlatSongs(newPlaylist.toObject()));
  } catch (error) {
    console.error("Error creating playlist from song:", error);
    next(error);
  }
};

export const getPlaylistRecommendations = async (req, res) => {
  try {
    const { id: playlistId } = req.params;

    if (playlistId === LIKED_PLAYLIST_ID) {
      return res.status(404).json({ message: "Playlist not found" });
    }

    const playlist = await Playlist.findById(playlistId)
        .select("owner madeFor collaborators isPublic type")
        .lean();
    if (!playlist) {
      return res.status(404).json({ message: "Playlist not found" });
    }
    if (!canUserViewPlaylist(playlist, req.user.id)) {
      return res.status(403).json({ message: PRIVATE_PLAYLIST });
    }

    const result = await getPlaylistEmbeddingRecommendations(playlistId, 10);
    res.status(200).json(result);
  } catch (error) {
    console.error("Error getting playlist recommendations:", error);
    res.status(200).json(null);
  }
};

export const getSmartShuffle = async (req, res) => {
  try {
    const { id: playlistId } = req.params;
    const { limit: limitQuery, exclude, repeatMode: repeatModeQuery } =
      req.query;

    if (playlistId === LIKED_PLAYLIST_ID && !req.user?.id) {
      return res.status(401).json({ message: "Authentication required" });
    }

    if (playlistId !== LIKED_PLAYLIST_ID) {
      const playlist = await Playlist.findById(playlistId)
        .select("owner madeFor collaborators isPublic type")
        .lean();
      if (!playlist) {
        return res.status(404).json({ message: "Playlist not found" });
      }
      if (!canUserViewPlaylist(playlist, req.user?.id)) {
        return res.status(403).json({ message: PRIVATE_PLAYLIST });
      }
    }

    const excludeIds =
      typeof exclude === "string" && exclude.length > 0
        ? exclude
            .split(",")
            .map((s) => s.trim())
            .filter(Boolean)
        : [];

    const repeatMode =
      repeatModeQuery === "fewerRepeats" && req.user?.id
        ? "fewerRepeats"
        : "default";

    const parsedLimit = Number.parseInt(String(limitQuery ?? "10"), 10);
    const limit =
      Number.isFinite(parsedLimit) && parsedLimit > 0
        ? Math.min(parsedLimit, 50)
        : 10;

    const tracks = await getSmartShuffleTracks(playlistId, {
      limit,
      excludeIds,
      repeatMode,
      userId: req.user?.id ?? null,
    });

    res.status(200).json(tracks);
  } catch (error) {
    console.error("Error getting smart shuffle tracks:", error);
    res.status(200).json([]);
  }
};
