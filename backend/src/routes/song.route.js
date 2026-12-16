import { Router } from "express";
import { protectRoute, attachUserIfPresent } from "../middleware/auth.middleware.js";
import {
  getAllSongs,
  getListenHistory,
  getTrendingSongs,
  recordListen,
  recordPlayEvent,
  getQuickPicks,
  getSongById,
  getSongLyrics,
  getSongMix,
  getSongMixes,
  getRecommendedSongs,
  getSongInstrumental,
  requestSongInstrumental,
} from "../controller/song.controller.js";
import {
  addTrackFeedback,
  removeTrackFeedback,
} from "../controller/trackFeedback.controller.js";

const router = Router();

router.get("/", protectRoute, getAllSongs);
router.get("/featured", protectRoute, getQuickPicks);
router.get("/trending", getTrendingSongs);
router.get("/mix", getSongMixes);
router.get("/:id/lyrics", getSongLyrics);
router.get("/:id/mix", getSongMix);
router.get("/:id/instrumental", protectRoute, getSongInstrumental);
router.post("/:id/instrumental", protectRoute, requestSongInstrumental);
router.post("/:id/listen", protectRoute, recordListen);
router.post("/:id/play-event", protectRoute, recordPlayEvent);
router.post("/:id/feedback", protectRoute, addTrackFeedback);
router.delete("/:id/feedback", protectRoute, removeTrackFeedback);
router.get("/:id/radio", attachUserIfPresent, getRecommendedSongs);
router.get("/history", protectRoute, getListenHistory);
router.get("/:id", getSongById);

export default router;
