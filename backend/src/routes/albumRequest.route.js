import { Router } from "express";
import { protectRoute } from "../middleware/auth.middleware.js";
import {
  createRequest,
  getRequests,
} from "../controller/albumRequest.controller.js";

const router = Router();

router.get("/", protectRoute, getRequests);
router.post("/", protectRoute, createRequest);

export default router;
