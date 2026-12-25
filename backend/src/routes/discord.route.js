import { Router } from "express";
import { protectRoute } from "../middleware/auth.middleware.js";
import {
  disconnect,
  finishConnect,
  getStatus,
  startConnect,
} from "../controller/discord.controller.js";

const router = Router();

router.get("/", protectRoute, getStatus);
router.post("/connect", protectRoute, startConnect);
router.post("/callback", protectRoute, finishConnect);
router.delete("/", protectRoute, disconnect);

export default router;
