import mongoose from "mongoose";
import { User } from "../models/user.model.js";
import { ListenHistory } from "../models/listenHistory.model.js";
import { LikedSong } from "../models/likedSong.model.js";
import { Playlist } from "../models/playlist.model.js";
import {
  deleteUserAccount,
  DeleteAccountError,
} from "../lib/users/deleteAccount.service.js";
import { getSmallImageUrl } from "../lib/media/imageVariants.service.js";

const DAY_MS = 24 * 60 * 60 * 1000;

const escapeRegex = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Signs the user's open apps out of the socket and drops them from "online". */
const disconnectUser = (req, userId) => {
  req.userSockets?.delete(userId);
  req.userActivities?.delete(userId);
  req.io?.in(userId).disconnectSockets(true);
};

/** userId → how many documents of this model point at them. */
const countByUser = async (Model, field, ids) => {
  const rows = await Model.aggregate([
    { $match: { [field]: { $in: ids } } },
    { $group: { _id: `$${field}`, count: { $sum: 1 } } },
  ]);
  return new Map(rows.map(({ _id, count }) => [String(_id), count]));
};

export const getUserStats = async (req, res, next) => {
  try {
    const now = Date.now();
    const week = new Date(now - 7 * DAY_MS);
    const month = new Date(now - 30 * DAY_MS);
    const [total, new7, new30, active7, active30, blocked] = await Promise.all([
      User.countDocuments(),
      User.countDocuments({ createdAt: { $gte: week } }),
      User.countDocuments({ createdAt: { $gte: month } }),
      User.countDocuments({ "lastListeningActivity.updatedAt": { $gte: week } }),
      User.countDocuments({ "lastListeningActivity.updatedAt": { $gte: month } }),
      User.countDocuments({ blockedAt: { $ne: null } }),
    ]);
    res.status(200).json({ total, new7, new30, active7, active30, blocked });
  } catch (error) {
    next(error);
  }
};

export const getPaginatedUsers = async (req, res, next) => {
  try {
    const page = Math.max(parseInt(req.query.page) || 1, 1);
    const limit = Math.min(Math.max(parseInt(req.query.limit) || 50, 1), 100);
    const q =
      typeof req.query.q === "string" ? req.query.q.trim().slice(0, 100) : "";
    const regex = q && new RegExp(escapeRegex(q), "i");
    const filter = q ? { $or: [{ fullName: regex }, { email: regex }] } : {};

    const [users, totalUsers] = await Promise.all([
      User.find(filter)
        .select(
          "fullName email role images blockedAt createdAt lastListeningActivity.updatedAt",
        )
        .sort({ createdAt: -1, _id: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .lean(),
      User.countDocuments(filter),
    ]);

    const ids = users.map((user) => user._id);
    const [plays, likes, playlists] = await Promise.all([
      countByUser(ListenHistory, "user", ids),
      countByUser(LikedSong, "user", ids),
      countByUser(Playlist, "owner", ids),
    ]);

    res.status(200).json({
      users: users.map((user) => ({
        _id: user._id,
        fullName: user.fullName,
        email: user.email,
        role: user.role,
        imageUrl: getSmallImageUrl(user.images),
        createdAt: user.createdAt,
        lastActiveAt: user.lastListeningActivity?.updatedAt ?? null,
        blockedAt: user.blockedAt ?? null,
        plays: plays.get(String(user._id)) ?? 0,
        likes: likes.get(String(user._id)) ?? 0,
        playlists: playlists.get(String(user._id)) ?? 0,
      })),
      totalPages: Math.ceil(totalUsers / limit),
      currentPage: page,
    });
  } catch (error) {
    next(error);
  }
};

export const setUserBlocked = async (req, res, next) => {
  try {
    const { id } = req.params;
    const { blocked } = req.body ?? {};
    if (!mongoose.isValidObjectId(id) || typeof blocked !== "boolean") {
      return res.status(400).json({ message: "Invalid request" });
    }
    const user = await User.findById(id).select("role").lean();
    if (!user) {
      return res.status(404).json({ message: "User not found" });
    }
    if (user.role === "admin") {
      return res.status(403).json({ message: "Admin accounts cannot be blocked" });
    }

    const blockedAt = blocked ? new Date() : null;
    await User.updateOne({ _id: id }, { blockedAt });
    if (blocked) disconnectUser(req, String(user._id));

    res.status(200).json({ blockedAt });
  } catch (error) {
    next(error);
  }
};

export const deleteUser = async (req, res, next) => {
  try {
    const { id } = req.params;
    if (!mongoose.isValidObjectId(id)) {
      return res.status(400).json({ message: "Invalid request" });
    }
    await deleteUserAccount(id);
    disconnectUser(req, id);
    res.status(204).send();
  } catch (error) {
    if (error instanceof DeleteAccountError) {
      return res.status(error.status).json({ message: error.message });
    }
    next(error);
  }
};
