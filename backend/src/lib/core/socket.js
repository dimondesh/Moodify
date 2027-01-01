// backend/src/lib/socket.js
import { Server } from "socket.io";
import { Message } from "../../models/message.model.js";
import { User } from "../../models/user.model.js";
import { FollowedUser } from "../../models/followedUser.model.js";
import { Playlist } from "../../models/playlist.model.js";
import { Song } from "../../models/song.model.js";
import { Artist } from "../../models/artist.model.js";
import { verifyAccessToken } from "./jwt.js";
import { isPlaylistOpenByLink } from "../playlists/playlistAccess.js";
import {
  isTrackActivity,
  persistOnDisconnect,
  rememberTrackActivity,
  setSessionActivity,
  touchLastKnownAt,
} from "../activity/activityPersistence.service.js";
import {
  initializeConnect,
  registerConnectHandlers,
} from "../connect/connect.socket.js";
import {
  initializeJam,
  jamConnectHooks,
  registerJamHandlers,
} from "../jam/jam.socket.js";
export let io;

export const initializeSocket = (server) => {
  const allowedOrigins = [
    process.env.CLIENT_ORIGIN_URL,
    process.env.SITE_ORIGIN_URL,
  ].filter(Boolean);

  io = new Server(server, {
    cors: {
      origin: allowedOrigins,
      credentials: true,
    },
    connectTimeout: 10000,
    // A device's whole queue travels in one message (connect:claim).
    maxHttpBufferSize: 5e6,
  });
  initializeJam(io, initializeConnect(io, jamConnectHooks));

  // One account can hold several sockets (phone and web, two tabs, a reconnect
  // before the old socket timed out). Each joins the room named by the user id:
  // events for a user go to the room, and the user is offline when it empties.
  // userSockets keeps one of their socket ids for the HTTP controllers.
  const userSockets = new Map();
  const userActivities = new Map();

  const socketsOf = (userId) =>
    [...(io.sockets.adapter.rooms.get(userId) ?? [])]
      .map((id) => io.sockets.sockets.get(id))
      .filter(Boolean);

  /** The song any of their devices plays, else "Idle". */
  const playingActivity = (userId) =>
    socketsOf(userId)
      .map((s) => s.data.activity)
      .find(isTrackActivity) ?? "Idle";

  io.use(async (socket, next) => {
    const token = socket.handshake.auth.token;

    if (!token) {
      const error = new Error("Authentication error: Token required.");
      error.data = { message: "No access token provided." };
      console.error("Socket.IO Auth Error: No token provided.");
      return next(error);
    }

    try {
      const decoded = verifyAccessToken(token);
      const user = await User.findById(decoded.sub);
      console.log(
        "Socket.IO Middleware: JWT decoded for user id:",
        decoded.sub
      );

      if (!user) {
        const error = new Error("Authentication error: User not found.");
        error.data = {
          message: `User not found in DB for id: ${decoded.sub}`,
        };
        console.error(
          "Socket.IO Auth Error: User not found in DB for id:",
          decoded.sub
        );
        return next(error);
      }

      if (user.blockedAt) {
        const error = new Error("Authentication error: Account blocked.");
        error.data = { message: "This account is blocked" };
        return next(error);
      }

      socket.userId = user._id.toString();
      socket.data.isAnonymous = Boolean(user.isAnonymous);
      socket.data.profile = {
        id: socket.userId,
        name: user.fullName,
        images: user.images ?? [],
      };
      console.log(
        `Socket.IO Middleware: User ${socket.userId} (MongoDB _id) authenticated.`
      );
      next();
    } catch (error) {
      const authError = new Error("Authentication error: Invalid token.");
      authError.data = { message: error.message };
      console.error("Socket.IO Auth Error: Invalid token", error.message);
      next(authError);
    }
  });

  io.on("connection", async (socket) => {
    const userId = socket.userId;
    if (!userId) {
      console.error(
        "Socket connection established without a valid userId. Disconnecting."
      );
      socket.disconnect(true);
      return;
    }
    // No await before the handlers below: events the client sends right after
    // connecting would be dropped.
    socket.join(userId);
    registerConnectHandlers(socket);
    if (!socket.data.isAnonymous) {
      registerJamHandlers(socket);
      userSockets.set(userId, socket.id);
      if (!userActivities.has(userId)) userActivities.set(userId, "Idle");
    }

    socket.on("update_activity", async ({ songId }) => {
      const userId = socket.userId;
      const user = await User.findById(userId).select("isAnonymous").lean();
      if (user?.isAnonymous) {
        if (userActivities.get(userId) !== "Idle") {
          userActivities.set(userId, "Idle");
          io.emit("activity_updated", { userId, activity: "Idle" });
        }
        return;
      }
      console.log(
        `[Socket] Received update_activity for userId: ${userId}, songId: ${songId}`
      );
      let activityData = "Idle";

      if (songId) {
        try {
          const song = await Song.findById(songId).populate({
            path: "artist",
            model: "Artist",
            select: "name _id",
          });

          if (song) {
            const artistsData = Array.isArray(song.artist)
              ? song.artist.map((a) => ({
                  artistId: a._id,
                  artistName: a.name,
                }))
              : [];

            activityData = {
              songId: song._id,
              songTitle: song.title,
              artists: artistsData,
              albumId: song.albumId,
            };
            console.log(`[Socket] Formatted activity object:`, activityData);
          }
        } catch (error) {
            console.error("Activity song lookup failed:", error);
          activityData = "Idle";
        }
      }

      const previous = socket.data.activity;
      socket.data.activity = activityData;
      // A paused device must not hide what another one plays.
      const visible = isTrackActivity(activityData)
        ? activityData
        : playingActivity(userId);
      userActivities.set(userId, visible);

      if (isTrackActivity(activityData)) {
        rememberTrackActivity(userId, activityData);
        setSessionActivity(userId, activityData);
      } else if (isTrackActivity(previous)) {
        // Just paused or stopped: they listened until now. Later idle
        // updates must not move that time.
        touchLastKnownAt(userId);
      }

      io.emit("activity_updated", { userId, activity: visible });
      console.log(`[Socket] Emitting activity_updated: ${userId}`, visible);
    });

    socket.on("send_message", async (data, ack) => {
      // Sharing waits for the answer; a plain message listens to the events.
      const answers = typeof ack === "function";
      const fail = (reason) =>
        answers ? ack({ error: reason }) : socket.emit("message_error", reason);
      try {
        const { receiverId, content, type, shareDetails } = data;

        const senderId = userId;

        if (!receiverId || !content) {
          console.error("send_message error: receiverId or content missing.");
          fail("Receiver ID or message content missing.");
          return;
        }
        const [sender, receiver, senderFollowsReceiver, receiverFollowsSender] =
          await Promise.all([
            User.findById(senderId).select("_id").lean(),
            User.findById(receiverId).select("_id").lean(),
            FollowedUser.exists({
              follower: senderId,
              following: receiverId,
            }),
            FollowedUser.exists({
              follower: receiverId,
              following: senderId,
            }),
          ]);

        if (!sender || !receiver) {
          fail("User not found.");
          return;
        }

        if (!senderFollowsReceiver || !receiverFollowsSender) {
          console.log(
            `Message blocked: User ${senderId} and ${receiverId} are not mutual followers.`
          );
          fail("You can only message mutual followers.");
          return;
        }

        const messageData = {
          senderId,
          receiverId,
          content,
          type: type || "text",
        };

        if (type === "share" && shareDetails) {
          if (shareDetails.entityType === "playlist") {
            const playlist = await Playlist.findById(shareDetails.entityId)
              .select("isPublic type")
              .lean();
            if (!playlist) {
              fail("Entity not found.");
              return;
            }
            if (!isPlaylistOpenByLink(playlist)) {
              fail("This playlist is private and cannot be shared.");
              return;
            }
          }
          messageData.shareDetails = {
            entityType: shareDetails.entityType,
            entityId: shareDetails.entityId,
          };
        }

        const message = await Message.create(messageData);

        io.to(String(receiverId)).emit("receive_message", message);

        socket.emit("message_sent", message);
        if (answers) ack({ ok: true });
      } catch (error) {
        console.error("Message error:", error);
        fail(error.message);
      }
    });
    socket.on("typing_started", ({ receiverId }) => {
      if (receiverId) {
        io.to(String(receiverId)).emit("typing_started", { senderId: userId });
      }
    });

    socket.on("typing_stopped", ({ receiverId }) => {
      if (receiverId) {
        io.to(String(receiverId)).emit("typing_stopped", { senderId: userId });
      }
    });

    socket.on("mark_messages_as_read", async ({ chatPartnerId }) => {
      try {
        await Message.updateMany(
          { senderId: chatPartnerId, receiverId: userId, isRead: false },
          { $set: { isRead: true } }
        );

        if (chatPartnerId) {
          io.to(String(chatPartnerId)).emit("messages_marked_read", {
            chatPartnerId: userId,
          });
        }
      } catch (error) {
        console.error("Error marking messages as read:", error);
      }
    });

    socket.on("disconnect", async (reason) => {
      console.log(
        `User ${userId} (MongoDB _id) disconnected from Socket.IO. Reason: ${reason}`
      );

      // Another device or a newer connection keeps the user online.
      const keepOnline = () => {
        const [other] = socketsOf(userId);
        if (!other) return false;
        if (userSockets.has(userId)) {
          userSockets.set(userId, other.id);
          const visible = playingActivity(userId);
          userActivities.set(userId, visible);
          io.emit("activity_updated", { userId, activity: visible });
        }
        return true;
      };
      if (keepOnline()) return;

      if (userSockets.has(userId)) {
        const activity = userActivities.get(userId);
        try {
          await persistOnDisconnect(userId, activity);
        } catch (err) {
          console.error(
            `[Socket] Failed to persist activity on disconnect for ${userId}:`,
            err
          );
        }
        // They may have reconnected while the activity was being saved.
        if (keepOnline()) return;
        userSockets.delete(userId);
        userActivities.delete(userId);
        io.emit("user_disconnected", userId);
      }
    });

    if (!socket.data.isAnonymous) io.emit("user_connected", userId);
    const visibleOnlineUsers = await User.find({
      _id: { $in: Array.from(userSockets.keys()) },
      isAnonymous: false,
    }).select("_id");
    io.emit(
      "users_online",
      visibleOnlineUsers.map((u) => u._id.toString())
    );
    io.emit("activities", Array.from(userActivities.entries()));
    console.log(`User ${userId} (MongoDB _id) connected via Socket.IO`);
  });

  return { userSockets, userActivities };
};
