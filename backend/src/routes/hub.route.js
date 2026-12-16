import { Router } from "express";
import {
  getHubs,
  getHubById,
  getHubsForUser,
  getHubTree,
} from "../controller/hub.controller.js";
import { cacheRoute } from "../middleware/cache.middleware.js";
import { protectRoute } from "../middleware/auth.middleware.js";
import { GUEST_HOME_CACHE_TTL } from "../constants/cache.js";

const router = Router();

router.get("/", cacheRoute(GUEST_HOME_CACHE_TTL), getHubs);
router.get("/tree", cacheRoute(GUEST_HOME_CACHE_TTL), getHubTree);
router.get("/for-you", protectRoute, getHubsForUser);
router.get("/:id", cacheRoute(GUEST_HOME_CACHE_TTL), getHubById);

export default router;
