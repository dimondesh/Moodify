import { Album } from "../../models/album.model.js";
import { AlbumRequest } from "../../models/albumRequest.model.js";
import {
  cancelAlbumIngest,
  enqueueAlbumIngest,
} from "./albumIngestQueue.service.js";
import { createQueuedAlbumStubFromSpotify } from "./albumStub.service.js";
import { parseSpotifyAlbumId } from "./spotifyAlbumLink.js";

const MAX_PROCESSING = 5;
const MAX_PER_DAY = 20;
const LIST_LIMIT = 50;
const DAY_MS = 24 * 60 * 60 * 1000;
/** A request with no album after this long was cut off by a restart. */
const NO_ALBUM_TIMEOUT_MS = 10 * 60 * 1000;

/** `code` is what clients translate. */
const requestError = (statusCode, code) =>
  Object.assign(new Error(code), { statusCode, code });

const findAlbums = (ids) =>
  Album.find({ _id: { $in: ids } })
    .select("_id status images")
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

const queueAlbum = async (spotifyAlbumId) => {
  const spotifyAlbumUrl = `https://open.spotify.com/album/${spotifyAlbumId}`;
  let album;
  try {
    ({ album } = await createQueuedAlbumStubFromSpotify(spotifyAlbumUrl));
  } catch (error) {
    // Already in the catalog, or on its way there.
    if (error.existingAlbum) return error.existingAlbum;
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
  return album;
};

/** Spotify album id -> its queueAlbum() in flight, so two users asking for one
 * album at the same moment do not create it twice. */
const inFlight = new Map();

const queueAlbumOnce = (spotifyAlbumId) => {
  let promise = inFlight.get(spotifyAlbumId);
  if (!promise) {
    promise = queueAlbum(spotifyAlbumId).finally(() =>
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
      createdAt: { $gt: new Date(Date.now() - DAY_MS) },
    }),
  ]);
  if (processing > MAX_PROCESSING) throw requestError(429, "tooManyProcessing");
  if (today > MAX_PER_DAY) throw requestError(429, "dailyLimit");
};

export const createAlbumRequest = async (user, link) => {
  const spotifyAlbumId = parseSpotifyAlbumId(link);
  if (!spotifyAlbumId) throw requestError(400, "invalidLink");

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

  // Saved before the limits are counted, so parallel calls cannot pass them.
  const request = await AlbumRequest.create({ user: user.id, spotifyAlbumId });
  try {
    if (!user.isAdmin) await assertWithinLimits(user.id);

    const album = await queueAlbumOnce(spotifyAlbumId);
    await album.populate("artist", "name");
    request.set({
      album: album._id,
      title: album.title,
      artistName: album.artist.map((a) => a.name).join(", "),
      status: album.status === "completed" ? "success" : "processing",
    });
    await request.save();
  } catch (error) {
    await AlbumRequest.deleteOne({ _id: request._id }).catch(() => {});
    if (error.isSpotifyRateLimit) throw requestError(429, "busy");
    if (error.isSpotifyAlbumMissing) throw requestError(404, "notFound");
    throw error;
  }
  return { _id: request._id, status: request.status };
};

export const listAlbumRequests = async (userId) => {
  await settleRequests(userId);
  const requests = await AlbumRequest.find({ user: userId })
    .sort({ createdAt: -1 })
    .limit(LIST_LIMIT)
    .lean();
  const albums = await findAlbums(requests.map((r) => r.album).filter(Boolean));
  const albumById = new Map(albums.map((a) => [String(a._id), a]));

  return requests.map((r) => {
    const album = albumById.get(String(r.album));
    return {
      _id: r._id,
      status: r.status,
      title: r.title,
      artistName: r.artistName,
      images: album?.images ?? [],
      /** Only an album that can be opened. */
      albumId: album?.status === "completed" ? album._id : null,
      spotifyUrl: `https://open.spotify.com/album/${r.spotifyAlbumId}`,
      createdAt: r.createdAt,
    };
  });
};
