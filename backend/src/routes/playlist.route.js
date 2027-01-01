// backend/src/routes/playlist.route.js
import express from "express";
import {
  protectRoute,
  attachUserIfPresent,
} from "../middleware/auth.middleware.js";
import {
  createPlaylist,
  getPlaylistById,
  updatePlaylist,
  deletePlaylist,
  addSongToPlaylist,
  removeSongFromPlaylist,
  getMyPlaylists,
  getPublicPlaylists,
  createPlaylistFromSong,
  getPlaylistRecommendations,
  getSmartShuffle,
  createPlaylistInvite,
  getPlaylistInvite,
  joinPlaylist,
  deleteCollaborator,
  openRadioPlaylist,
} from "../controller/playlist.controller.js";

const router = express.Router();

router.get("/public", getPublicPlaylists);

router.get("/my", protectRoute, getMyPlaylists);
router.get("/:id/recommendations", protectRoute, getPlaylistRecommendations);
router.get("/:id/smart-shuffle", attachUserIfPresent, getSmartShuffle);
router.get("/:id", attachUserIfPresent, getPlaylistById);

router.use(protectRoute);

router.get("/invites/:code", getPlaylistInvite);
router.post("/invites/:code/join", joinPlaylist);
router.post("/:id/invite", createPlaylistInvite);
router.delete("/:id/collaborators/:userId", deleteCollaborator);

router.post("/radio", openRadioPlaylist);
router.post("/", createPlaylist);
router.put("/:id", updatePlaylist);
router.delete("/:id", deletePlaylist);

router.post("/:id/songs", addSongToPlaylist);
router.delete("/:playlistId/songs/:songId", removeSongFromPlaylist);
router.post("/from-song", createPlaylistFromSong);

export default router;
