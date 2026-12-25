import { Router } from "express";
import { protectRoute } from "../middleware/auth.middleware.js";
import {
  clearRequests,
  createRequest,
  getRequests,
  getRequestsStatus,
} from "../controller/albumRequest.controller.js";

const router = Router();

router.get("/", protectRoute, getRequests);
router.get("/status", protectRoute, getRequestsStatus);
router.post("/", protectRoute, createRequest);
router.delete("/", protectRoute, clearRequests);
router.delete("/:id", protectRoute, clearRequests);

export default router;
