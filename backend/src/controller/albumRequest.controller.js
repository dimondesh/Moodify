import {
  createAlbumRequest,
  listAlbumRequests,
} from "../lib/media/albumRequests.service.js";

export const createRequest = async (req, res, next) => {
  try {
    res.status(201).json(await createAlbumRequest(req.user, req.body?.link));
  } catch (error) {
    if (error.statusCode && error.code) {
      return res.status(error.statusCode).json({ code: error.code });
    }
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
