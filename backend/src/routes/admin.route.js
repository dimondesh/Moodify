import { Router } from "express";
import {
  createSong,
  updateSong,
  deleteSong,
  createAlbum,
  updateAlbum,
  deleteAlbum,
  createArtist,
  updateArtist,
  deleteArtist,
  uploadFullAlbumAuto,
  uploadAlbumFromSpotifyUrl,
  cancelAlbumUpload,
  getAlbumUploadJobStatus,
  getGenres,
  getMoods,
  getPaginatedSongs,
  getPaginatedAlbums,
  getPaginatedArtists,
  analyzeSongAudio,
  getSongAudioFeatures,
  uploadChunk,
  getEmbeddingMap,
} from "../controller/admin.controller.js";
import {
  deleteUser,
  getPaginatedUsers,
  getUserStats,
  setUserBlocked,
} from "../controller/adminUsers.controller.js";
import { protectRoute } from "../middleware/auth.middleware.js";
import {
  checkRequestsGate,
  getRequestsGate,
  getServiceAlerts,
  updateRequestsGate,
  updateServiceAlerts,
} from "../controller/albumRequest.controller.js";
import { requireAdmin } from "../middleware/requireAdmin.middleware.js";

const router = Router();

router.use(protectRoute);
router.use(requireAdmin);


router.post("/songs", createSong);
router.put("/songs/:id", updateSong);
router.delete("/songs/:id", deleteSong);

router.post("/albums", createAlbum);
router.put("/albums/:id", updateAlbum);
router.delete("/albums/:id", deleteAlbum);
router.post("/albums/upload-chunk", uploadChunk);
router.post("/albums/upload-full-album", uploadFullAlbumAuto);
router.post("/albums/upload-from-url", uploadAlbumFromSpotifyUrl);
router.post("/albums/:id/cancel-upload", cancelAlbumUpload);
router.get("/albums/upload-jobs/:jobId", getAlbumUploadJobStatus);

router.get("/album-requests", getRequestsGate);
router.put("/album-requests", updateRequestsGate);
router.post("/album-requests/check", checkRequestsGate);
router.get("/service-alerts", getServiceAlerts);
router.put("/service-alerts", updateServiceAlerts);

router.post("/artists", createArtist);
router.put("/artists/:id", updateArtist);
router.delete("/artists/:id", deleteArtist);

router.get("/genres", getGenres);
router.get("/moods", getMoods);

router.get("/songs/paginated", getPaginatedSongs);
router.get("/albums/paginated", getPaginatedAlbums);
router.get("/artists/paginated", getPaginatedArtists);

// Audio analysis routes
router.post("/songs/:songId/analyze", analyzeSongAudio);
router.get("/songs/:songId/audio-features", getSongAudioFeatures);
router.get("/embeddings/map", getEmbeddingMap);

router.get("/users/stats", getUserStats);
router.get("/users/paginated", getPaginatedUsers);
router.put("/users/:id/block", setUserBlocked);
router.delete("/users/:id", deleteUser);

export default router;
