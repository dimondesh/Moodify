import {
  TrackFeedback,
  buildFeedbackKey,
  isSystemPlaylist,
} from "../models/trackFeedback.model.js";
import { Song } from "../models/song.model.js";
import { Playlist } from "../models/playlist.model.js";
import { canUserViewPlaylist } from "../lib/playlists/playlistAccess.js";

export const addTrackFeedback = async (req, res, next) => {
  try {
    const key = buildFeedbackKey(req.user.id, req.params.id, req.body);
    if (!key) return res.status(400).json({ message: "Invalid feedback." });

    if (!(await Song.exists({ _id: key.song }))) {
      return res.status(404).json({ message: "Song not found." });
    }
    if (key.playlist) {
      const playlist = await Playlist.findById(key.playlist).select("type owner madeFor isPublic").lean();
      if (!isSystemPlaylist(playlist) || !canUserViewPlaylist(playlist, req.user.id)) {
        return res.status(404).json({ message: "Playlist not found." });
      }
    }

    await TrackFeedback.updateOne(key, { $setOnInsert: key }, { upsert: true });
    res.status(204).end();
  } catch (error) {
    next(error);
  }
};

/** Undo. Query: kind, playlistId. */
export const removeTrackFeedback = async (req, res, next) => {
  try {
    const key = buildFeedbackKey(req.user.id, req.params.id, req.query);
    if (!key) return res.status(400).json({ message: "Invalid feedback." });
    await TrackFeedback.deleteOne(key);
    res.status(204).end();
  } catch (error) {
    next(error);
  }
};
