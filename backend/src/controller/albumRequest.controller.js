import { User } from "../models/user.model.js";
import mongoose from "mongoose";
import { clientIp } from "../lib/core/clientIp.js";
import {
  createAlbumRequest,
  hideAlbumRequests,
  listAlbumRequests,
} from "../lib/media/albumRequests.service.js";
import {
  checkIngestServices,
  getAlbumRequestsGate,
  setAlbumRequestsEnabled,
} from "../lib/media/albumRequestsGate.service.js";

export const createRequest = async (req, res, next) => {
  try {
    res.status(201).json(await createAlbumRequest(req.user, req.body?.link, clientIp(req)));
  } catch (error) {
    if (error.statusCode && error.code) {
      const { code, retryAfterSeconds } = error;
      if (retryAfterSeconds) res.set("Retry-After", String(retryAfterSeconds));
      return res.status(error.statusCode).json({ code, retryAfterSeconds });
    }
    next(error);
  }
};

/** One request by id, or every finished one. */
export const clearRequests = async (req, res, next) => {
  try {
    const { id } = req.params;
    if (id && !mongoose.isValidObjectId(id)) return res.sendStatus(404);
    await hideAlbumRequests(req.user.id, id);
    res.sendStatus(204);
  } catch (error) {
    next(error);
  }
};

export const getRequests = async (req, res, next) => {
  try {
    res.json(await listAlbumRequests(req.user.id));
  } catch (error) {
    next(error);
  }
};

/** For users: only whether they can add albums, not why. */
export const getRequestsStatus = async (req, res, next) => {
  try {
    const { open } = await getAlbumRequestsGate();
    res.json({ open });
  } catch (error) {
    next(error);
  }
};

export const getRequestsGate = async (req, res, next) => {
  try {
    res.json(await getAlbumRequestsGate());
  } catch (error) {
    next(error);
  }
};

export const updateRequestsGate = async (req, res, next) => {
  try {
    const enabled = req.body?.enabled;
    if (typeof enabled !== "boolean") {
      return res.status(400).json({ message: "enabled must be a boolean." });
    }
    await setAlbumRequestsEnabled(enabled);
    res.json(await getAlbumRequestsGate());
  } catch (error) {
    next(error);
  }
};

/** Check Deezer and Gemini now, e.g. after topping up. */
export const checkRequestsGate = async (req, res, next) => {
  try {
    await checkIngestServices();
    res.json(await getAlbumRequestsGate());
  } catch (error) {
    next(error);
  }
};

/** The signed-in admin's own "email me about outages" switch. */
export const getServiceAlerts = async (req, res, next) => {
  try {
    const user = await User.findById(req.user.id).select("serviceAlerts").lean();
    res.json({ enabled: Boolean(user?.serviceAlerts) });
  } catch (error) {
    next(error);
  }
};

export const updateServiceAlerts = async (req, res, next) => {
  try {
    const { enabled } = req.body;
    if (typeof enabled !== "boolean") {
      return res.status(400).json({ message: "enabled must be a boolean" });
    }
    await User.updateOne({ _id: req.user.id }, { $set: { serviceAlerts: enabled } });
    res.json({ enabled });
  } catch (error) {
    next(error);
  }
};
