import { Album } from "../../models/album.model.js";
import { AlbumRequest } from "../../models/albumRequest.model.js";
import {
  cancelAlbumIngest,
  enqueueAlbumIngest,
} from "./albumIngestQueue.service.js";
import { getAlbumRequestsGate } from "./albumRequestsGate.service.js";
import { createQueuedAlbumStubFromSpotify } from "./albumStub.service.js";
import { parseSpotifyAlbumId } from "./spotifyAlbumLink.js";
import { takeRateLimitSlot } from "../core/rateLimit.js";

const MAX_PROCESSING = 3;
const MAX_PER_DAY = 10;
/** All users of one address together, so a second account adds little. */
const MAX_PER_DAY_PER_IP = 15;
/** The queue downloads one album at a time: requests stop while it is this long. */
const MAX_QUEUED = 30;
/** Every attempt counts, failed ones too: each one calls Spotify, and a 429
 * from Spotify pauses the ingest queue for everyone. */
const ATTEMPTS = { limit: 5, windowMs: 10 * 60 * 1000 };
const LIST_LIMIT = 50;
const DAY_MS = 24 * 60 * 60 * 1000;
/** A request with no album after this long was cut off by a restart. */
const NO_ALBUM_TIMEOUT_MS = 10 * 60 * 1000;

/** `code` is what clients translate. */
const requestError = (statusCode, code, extra) =>
  Object.assign(new Error(code), { statusCode, code, ...extra });

const findAlbums = (ids) =>
  Album.find({ _id: { $in: ids } })
    .select("_id status images upload")
    .setOptions({ includeQueued: true })
    .lean();

/**
 * Close the user's requests whose ingest has ended. The album itself tells the
 * outcome: completed on success, deleted on failure or cancel.
 */
const settleRequests = async (userId) => {
  const open = await AlbumRequest.find({
    user: userId,
    status: "processing",
  }).lean();
  if (!open.length) return;

  const albums = await findAlbums(open.map((r) => r.album).filter(Boolean));
  const statusById = new Map(albums.map((a) => [String(a._id), a.status]));
  const succeeded = [];
  const failed = [];
  for (const request of open) {
    if (!request.album) {
      if (Date.now() - request.createdAt.getTime() > NO_ALBUM_TIMEOUT_MS) {
        failed.push(request._id);
      }
      continue;
    }
    const status = statusById.get(String(request.album));
    if (!status) failed.push(request._id);
    else if (status === "completed") succeeded.push(request._id);
  }

  await Promise.all(
    [
      [succeeded, "success"],
      [failed, "failed"],
    ].map(
      ([ids, status]) =>
        ids.length &&
        AlbumRequest.updateMany({ _id: { $in: ids } }, { $set: { status } }),
    ),
  );
};

const queueAlbum = async (spotifyAlbumId, userId) => {
  const spotifyAlbumUrl = `https://open.spotify.com/album/${spotifyAlbumId}`;
  let album;
  let spotifyAlbumData;
  try {
    ({ album, spotifyAlbumData } =
      await createQueuedAlbumStubFromSpotify(spotifyAlbumUrl, userId));
  } catch (error) {
    // Already in the catalog, or on its way there.
    if (error.existingAlbum) return { album: error.existingAlbum };
    throw error;
  }
  try {
    await enqueueAlbumIngest({
      albumId: album._id.toString(),
      spotifyAlbumUrl,
    });
  } catch (error) {
    await cancelAlbumIngest(album._id.toString()).catch(() => {});
    throw error;
  }
  return { album, coverUrl: spotifyAlbumData.images?.[0]?.url ?? null };
};

/** Spotify album id -> its queueAlbum() in flight, so two users asking for one
 * album at the same moment do not create it twice. */
const inFlight = new Map();

const queueAlbumOnce = (spotifyAlbumId, userId) => {
  let promise = inFlight.get(spotifyAlbumId);
  if (!promise) {
    promise = queueAlbum(spotifyAlbumId, userId).finally(() =>
      inFlight.delete(spotifyAlbumId),
    );
    inFlight.set(spotifyAlbumId, promise);
  }
  return promise;
};

const assertWithinLimits = async (userId) => {
  const [processing, today] = await Promise.all([
    AlbumRequest.countDocuments({ user: userId, status: "processing" }),
    AlbumRequest.countDocuments({
      user: userId,
      status: { $ne: "failed" },
      createdAt: { $gt: new Date(Date.now() - DAY_MS) },
    }),
  ]);
  if (processing > MAX_PROCESSING) throw requestError(429, "tooManyProcessing");
  if (today > MAX_PER_DAY) throw requestError(429, "dailyLimit");
};

const assertQueueHasRoom = async () => {
  const queued = await Album.countDocuments({ status: "queued" }).setOptions({
    includeQueued: true,
  });
  if (queued >= MAX_QUEUED) throw requestError(429, "busy");
};

const takeIpDaySlot = async (ip) => {
  const slot = await takeRateLimitSlot(`ratelimit:album-request-ip:${ip}`, {
    limit: MAX_PER_DAY_PER_IP,
    windowMs: DAY_MS,
  });
  if (!slot.allowed) throw requestError(429, "dailyLimit");
  return slot;
};

export const createAlbumRequest = async (user, link, ip) => {
  const spotifyAlbumId = parseSpotifyAlbumId(link);
  if (!spotifyAlbumId) throw requestError(400, "invalidLink");
  if (!(await getAlbumRequestsGate()).open) throw requestError(503, "disabled");

  await settleRequests(user.id);
  if (
    await AlbumRequest.exists({
      user: user.id,
      spotifyAlbumId,
      status: "processing",
    })
  ) {
    throw requestError(409, "alreadyRequested");
  }

  if (!user.isAdmin) {
    const slot = await takeRateLimitSlot(
      `ratelimit:album-request:${user.id}`,
      ATTEMPTS,
    );
    if (!slot.allowed) {
      throw requestError(429, "tooManyAttempts", {
        retryAfterSeconds: slot.retryAfterSeconds,
      });
    }
  }

  // Saved before the limits are counted, so parallel calls cannot pass them.
  const request = await AlbumRequest.create({ user: user.id, spotifyAlbumId });
  let ipSlot;
  try {
    if (!user.isAdmin) {
      await assertWithinLimits(user.id);
      await assertQueueHasRoom();
      ipSlot = await takeIpDaySlot(ip);
    }

    const { album, coverUrl } = await queueAlbumOnce(
      spotifyAlbumId,
      user.id,
    );
    if (album.status !== "queued") {
      // Nothing to add, so nothing to list. `status` is for older clients.
      await AlbumRequest.deleteOne({ _id: request._id });
      await ipSlot?.release();
      return {
        status: "success",
        existing: { albumId: album._id, title: album.title },
      };
    }
    await album.populate("artist", "name");
    request.set({
      album: album._id,
      title: album.title,
      artistName: album.artist.map((a) => a.name).join(", "),
      coverUrl,
    });
    await request.save();
  } catch (error) {
    await AlbumRequest.deleteOne({ _id: request._id }).catch(() => {});
    await ipSlot?.release().catch(() => {});
    if (error.isSpotifyRateLimit) throw requestError(429, "busy");
    if (error.isSpotifyAlbumMissing) throw requestError(404, "notFound");
    throw error;
  }
  return { _id: request._id, status: request.status };
};

/** Take finished requests off the user's list: all, or one with its earlier
 * tries, which would show up in its place. */
export const hideAlbumRequests = async (userId, requestId) => {
  const filter = { user: userId, status: { $ne: "processing" } };
  if (requestId) {
    const request = await AlbumRequest.findOne({ ...filter, _id: requestId });
    if (!request) return;
    filter.spotifyAlbumId = request.spotifyAlbumId;
  }
  await AlbumRequest.updateMany(filter, { $set: { hidden: true } });
};

/** The album is downloaded first, then ingested: half of the bar each. Null
 * while it waits in the queue. */
const ingestPercent = ({ phase = "queued", percent = 0 } = {}) => {
  if (phase === "queued") return null;
  if (phase === "downloading") return Math.round(percent / 2);
  if (phase === "ingesting") return Math.round(50 + percent / 2);
  return 0;
};

export const listAlbumRequests = async (userId) => {
  await settleRequests(userId);
  const all = await AlbumRequest.find({ user: userId, hidden: { $ne: true } })
    .sort({ createdAt: -1 })
    .limit(LIST_LIMIT)
    .lean();
  // A retry makes a new request: only the last one for each album is shown.
  const seen = new Set();
  const requests = all.filter(
    (r) => !seen.has(r.spotifyAlbumId) && seen.add(r.spotifyAlbumId),
  );
  const albums = await findAlbums(requests.map((r) => r.album).filter(Boolean));
  const albumById = new Map(albums.map((a) => [String(a._id), a]));

  return requests.map((r) => {
    const album = albumById.get(String(r.album));
    return {
      _id: r._id,
      status: r.status,
      title: r.title,
      artistName: r.artistName,
      // Spotify's cover for a failed one: its ingest has deleted ours.
      images:
        album?.images ?? (r.coverUrl ? [{ size: 640, url: r.coverUrl }] : []),
      percent: r.status === "processing" ? ingestPercent(album?.upload) : null,
      missingTracks: r.missingTracks ?? [],
      /** Only an album that can be opened. */
      albumId: album?.status === "completed" ? album._id : null,
      spotifyUrl: `https://open.spotify.com/album/${r.spotifyAlbumId}`,
      createdAt: r.createdAt,
    };
  });
};
