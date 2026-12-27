import { Queue, UnrecoverableError, Worker } from "bullmq";
import { v4 as uuidv4 } from "uuid";
import fs from "fs/promises";
import fsSync from "fs";
import path from "path";
import {
  downloadAlbumWithDeemix,
  cleanupDeemixJob,
  killDeemixJob,
  DEEMIX_ARL_INVALID,
} from "../integrations/deemixDownload.service.js";
import { ingestAlbumFromSpotify } from "./albumIngest.service.js";
import {
  tryAcquireUploadLock,
  clearUploadInProgress,
  touchUploadLock,
} from "./activeUploads.service.js";
import { Album } from "../../models/album.model.js";
import { AlbumRequest } from "../../models/albumRequest.model.js";
import {
  deleteAlbumStubAndMedia,
  purgePartialAlbumIngest,
} from "./albumStub.service.js";
import {
  markAlbumUploadComplete,
  setAlbumUploadProgress,
} from "./albumUploadProgress.service.js";
import { onSpotifyRateLimit } from "../integrations/spotifyService.js";

const QUEUE_NAME = "album-ingest-from-url";
const LOCK_HEARTBEAT_MS = 60 * 1000;
/** @type {ReturnType<typeof setTimeout> | null} */
let spotifyRateLimitResumeTimer = null;
/**
 * BullMQ checks the wait list before the prioritized set, so numeric
 * `priority` cannot jump ahead of already-waiting jobs. LIFO pushes to the
 * front of wait — use that for crash-recovery requeues.
 */
const RECOVERY_JOB_OPTS = { lifo: true };

/** Tries of one job after failures that may pass: network, CDN, Deezer. */
const RETRY_OPTS = {
  attempts: 3,
  backoff: { type: "exponential", delay: 2 * 60 * 1000 },
};
/**
 * An album that was active this many times when the process died is given up:
 * it may be what kills the process, and it would be first again after each boot.
 * A deploy counts too, as it cannot be told from a crash.
 */
const MAX_INTERRUPTIONS = 3;

const getRedisConnection = () => ({
  url: process.env.REDIS_URL || "redis://localhost:6379",
});

let queueInstance = null;
let workerInstance = null;

/** albumId -> true when cancel requested for active job */
const cancelRequested = new Map();

const getQueue = () => {
  if (!queueInstance) {
    queueInstance = new Queue(QUEUE_NAME, {
      connection: getRedisConnection(),
    });
  }
  return queueInstance;
};

/** Fail the album's open requests and delete its stub. */
const giveUpOnAlbum = async (albumId, missingTracks = []) => {
  await AlbumRequest.updateMany(
    { album: albumId },
    { $set: { status: "failed", missingTracks } },
  ).catch((err) =>
    console.error(
      "[albumIngestQueue] Failed to close requests:",
      err?.message || err,
    ),
  );
  await deleteAlbumStubAndMedia(albumId);
};

const isPermanentFailure = (error) =>
  Boolean(
    error?.isPermanent ||
      error?.isBinaryMissing ||
      error?.code === DEEMIX_ARL_INVALID,
  );

const zipPathForAlbum = (albumId) =>
  path.join(process.cwd(), "temp", "album-ingest", String(albumId), "album.zip");

/** Waiting/delayed only — stale `active` after a process crash is not healthy. */
const findHealthyJobForAlbum = async (queue, albumId) => {
  const jobs = await queue.getJobs([
    "waiting",
    "delayed",
    "paused",
    "waiting-children",
  ]);
  return (
    jobs.find((j) => String(j.data?.albumId) === String(albumId)) || null
  );
};

/** Blocks a second enqueue while a job is queued or actively running. */
const findBlockingJobForAlbum = async (queue, albumId) => {
  const jobs = await queue.getJobs([
    "waiting",
    "delayed",
    "paused",
    "waiting-children",
    "active",
  ]);
  return (
    jobs.find((j) => String(j.data?.albumId) === String(albumId)) || null
  );
};

/** Failed jobs stay in Redis this long; an older stub without a job has lost its queue. */
const ABANDONED_STUB_MS = 24 * 60 * 60 * 1000;

/**
 * Several backends (production, a developer's machine) share one Mongo, each with its own
 * Redis. A stub without a job in our queue is being ingested by another one: requeueing it
 * would wipe the tracks that backend is writing.
 */
const isIngestedElsewhere = async (queue, album) => {
  const jobs = await queue.getJobs(["active", "failed", "completed"]);
  const ours = jobs.some((j) => String(j.data?.albumId) === String(album._id));
  return !ours && Date.now() - new Date(album.updatedAt).getTime() < ABANDONED_STUB_MS;
};

// UnrecoverableError below: with a plain one BullMQ would schedule a retry of the dead
// job, and recovery would take that for a healthy one and not count the interruption.
/** Drop zombie active/failed/completed jobs left after a process crash. */
const clearUnhealthyJobsForAlbum = async (queue, albumId) => {
  const jobs = await queue.getJobs(["active", "failed", "completed"]);
  for (const job of jobs) {
    if (String(job.data?.albumId) !== String(albumId)) continue;
    try {
      const state = await job.getState();
      if (state === "active") {
        await job.moveToFailed(
          new UnrecoverableError("API restarted while job was active"),
          "0",
        );
      }
      await job.remove().catch(() => {});
    } catch (err) {
      console.warn(
        `[albumIngestQueue] Recovery: could not clear job ${job.id}:`,
        err?.message || err,
      );
    }
  }
};

/**
 * @param {{ albumId: string, spotifyAlbumUrl: string, zipPath?: string|null, lifo?: boolean, interruptions?: number }} data
 */
/**
 * Pause album-ingest on Spotify 429; auto-resume after Retry-After.
 * @param {number} [retryAfterSec=30]
 */
export const pauseAlbumIngestForSpotifyRateLimit = async (
  retryAfterSec = 30,
) => {
  const queue = getQueue();
  const sec = Math.max(1, Number(retryAfterSec) || 30);
  await queue.pause();
  console.warn(
    `[albumIngestQueue] Paused due to Spotify 429 (resume in ${sec}s)`,
  );
  if (spotifyRateLimitResumeTimer) clearTimeout(spotifyRateLimitResumeTimer);
  spotifyRateLimitResumeTimer = setTimeout(() => {
    spotifyRateLimitResumeTimer = null;
    queue
      .resume()
      .then(() =>
        console.log("[albumIngestQueue] Resumed after Spotify rate limit"),
      )
      .catch((err) =>
        console.error(
          "[albumIngestQueue] Resume after Spotify 429 failed:",
          err?.message || err,
        ),
      );
  }, sec * 1000);
  spotifyRateLimitResumeTimer.unref?.();
};

export const enqueueAlbumIngest = async ({
  albumId,
  spotifyAlbumUrl,
  zipPath = null,
  lifo = false,
  interruptions = 0,
}) => {
  const queue = getQueue();
  const existing = await findBlockingJobForAlbum(queue, albumId);
  if (existing) {
    console.log(
      `[albumIngestQueue] Skip enqueue for ${albumId}: job ${existing.id} already ${await existing.getState()}`,
    );
    await Album.findByIdAndUpdate(albumId, {
      $set: { ingestJobId: existing.id },
    }).setOptions({ includeQueued: true });
    return existing.id;
  }

  const jobId = uuidv4();
  await queue.add(
    "ingest",
    { albumId, spotifyAlbumUrl, zipPath, interruptions },
    {
      jobId,
      ...(lifo ? RECOVERY_JOB_OPTS : {}),
      removeOnComplete: { age: 3600, count: 50 },
      removeOnFail: { age: 86400, count: 100 },
      ...RETRY_OPTS,
    },
  );

  await Album.findByIdAndUpdate(albumId, {
    $set: { ingestJobId: jobId },
  }).setOptions({ includeQueued: true });

  return jobId;
};

export const getAlbumIngestJobStatus = async (jobId) => {
  const queue = getQueue();
  const job = await queue.getJob(jobId);
  if (!job) return null;

  const state = await job.getState();
  const progress = job.progress;
  const result = job.returnvalue;
  const failedReason = job.failedReason;

  const base = {
    jobId,
    status: state,
    progress: typeof progress === "object" ? progress : { step: progress },
    albumId: job.data?.albumId,
  };

  if (state === "completed" && result) {
    return {
      ...base,
      status: "completed",
      message: result.message,
      albumId: result.albumId,
      albumTitle: result.albumTitle,
      trackCount: result.trackCount,
    };
  }

  if (state === "failed") {
    return {
      ...base,
      status: "failed",
      message: failedReason || "Album ingest failed.",
    };
  }

  if (state === "active") {
    return {
      ...base,
      status: "active",
      message:
        (typeof progress === "object" && progress?.message) ||
        "Processing album...",
    };
  }

  return {
    ...base,
    status: state === "waiting" || state === "delayed" ? "queued" : state,
    message: "Queued for download and ingest.",
  };
};

/**
 * Cancel queued or active ingest for an album. Deletes the album stub.
 * @returns {{ cancelled: boolean, reason: string }}
 */
export const cancelAlbumIngest = async (albumId) => {
  const album = await Album.findById(albumId).setOptions({
    includeQueued: true,
  });
  if (!album) {
    return { cancelled: false, reason: "not_found" };
  }
  if (album.status !== "queued") {
    return { cancelled: false, reason: "not_queued" };
  }

  const jobId = album.ingestJobId;
  const queue = getQueue();
  let job = jobId ? await queue.getJob(jobId) : null;

  if (!job) {
    const jobs = await queue.getJobs([
      "waiting",
      "delayed",
      "active",
      "paused",
    ]);
    job = jobs.find((j) => String(j.data?.albumId) === String(albumId)) || null;
  }

  if (job) {
    const state = await job.getState();
    if (state === "waiting" || state === "delayed" || state === "paused") {
      await job.remove();
      await deleteAlbumStubAndMedia(albumId);
      return { cancelled: true, reason: "removed_from_queue" };
    }
    if (state === "active") {
      cancelRequested.set(String(albumId), true);
      killDeemixJob(job.id);
      // Worker will delete stub on cancel/fail path
      return { cancelled: true, reason: "cancel_requested" };
    }
  }

  // No job (orphan stub)
  await deleteAlbumStubAndMedia(albumId);
  return { cancelled: true, reason: "stub_deleted" };
};

const requeueQueuedStubAfterPartialWipe = async (
  albumId,
  { lifo = true, interruptions = 0 } = {},
) => {
  const album = await Album.findById(albumId).setOptions({
    includeQueued: true,
  });
  if (!album || album.status !== "queued") return false;

  const queue = getQueue();
  const existing = await findHealthyJobForAlbum(queue, albumId);
  if (existing) return false;

  if (!album.spotifyAlbumUrl) {
    await deleteAlbumStubAndMedia(albumId);
    return false;
  }

  await purgePartialAlbumIngest(albumId);

  const zipCandidate = zipPathForAlbum(albumId);
  const hasZip = fsSync.existsSync(zipCandidate);

  await enqueueAlbumIngest({
    albumId,
    spotifyAlbumUrl: album.spotifyAlbumUrl,
    zipPath: hasZip ? zipCandidate : null,
    lifo,
    interruptions,
  });
  return true;
};

/**
 * After API crash/restart: re-enqueue queued stubs whose BullMQ job is gone
 * or terminal (failed/completed), so they are not stuck forever.
 */
export const recoverOrphanedAlbumIngests = async () => {
  // A Spotify 429 pause is stored in Redis, but the timer that ends it dies with
  // the process. If the limit still holds, the next job pauses the queue again.
  await getQueue()
    .resume()
    .catch((err) =>
      console.error(
        "[albumIngestQueue] Recovery: resume failed:",
        err?.message || err,
      ),
    );

  const deemixTemp = path.join(process.cwd(), "temp", "deemix");
  try {
    const entries = await fs.readdir(deemixTemp);
    await Promise.all(
      entries.map((entry) =>
        fs.rm(path.join(deemixTemp, entry), { recursive: true, force: true }),
      ),
    );
  } catch (err) {
    if (err.code !== "ENOENT") {
      console.warn(
        "[albumIngestQueue] Recovery: deemix temp cleanup failed:",
        err?.message || err,
      );
    }
  }

  const queued = await Album.find({ status: "queued" })
    .setOptions({ includeQueued: true })
    .lean();

  if (!queued.length) {
    console.log("[albumIngestQueue] Recovery: no queued stubs");
    return { requeued: 0, cleaned: 0 };
  }

  const queue = getQueue();
  let requeued = 0;
  let cleaned = 0;
  /** @type {{ albumId: string, interruptions: number }[]} */
  const toRequeue = [];

  for (const album of queued) {
    const albumId = album._id.toString();
    const spotifyAlbumUrl = album.spotifyAlbumUrl;
    let preferFront = false;
    let interruptions = 0;

    let job = album.ingestJobId
      ? await queue.getJob(album.ingestJobId)
      : null;

    if (job) {
      const state = await job.getState();
      // Healthy waiting queue — leave alone.
      if (
        state === "waiting" ||
        state === "delayed" ||
        state === "paused" ||
        state === "waiting-children"
      ) {
        continue;
      }
      // active after our process restart has no live holder — drop + requeue.
      // failed / completed with stub still queued — same.
      preferFront = state === "active";
      interruptions = (job.data?.interruptions ?? 0) + (preferFront ? 1 : 0);
      try {
        if (state === "active") {
          await job.moveToFailed(
            new UnrecoverableError("API restarted while job was active"),
            "0",
          );
        }
        await job.remove().catch(() => {});
      } catch (err) {
        console.warn(
          `[albumIngestQueue] Recovery: could not clear job ${job.id}:`,
          err?.message || err,
        );
      }
    } else {
      const orphanJob = await findHealthyJobForAlbum(queue, albumId);
      if (orphanJob) continue;
      if (await isIngestedElsewhere(queue, album)) {
        console.log(
          `[albumIngestQueue] Recovery: skip ${albumId}, no job here, another backend has it`,
        );
        continue;
      }
      await clearUnhealthyJobsForAlbum(queue, albumId);
    }

    if (!spotifyAlbumUrl) {
      console.warn(
        `[albumIngestQueue] Recovery: cleaning stub ${albumId} (no Spotify URL)`,
      );
      await deleteAlbumStubAndMedia(albumId);
      cleaned += 1;
      continue;
    }

    if (interruptions >= MAX_INTERRUPTIONS) {
      console.error(
        `[albumIngestQueue] Recovery: giving up on ${albumId}, the process died ${interruptions} times while it was active`,
      );
      await giveUpOnAlbum(albumId);
      await fs.rm(path.dirname(zipPathForAlbum(albumId)), {
        recursive: true,
        force: true,
      });
      cleaned += 1;
      continue;
    }

    if (preferFront) toRequeue.unshift({ albumId, interruptions });
    else toRequeue.push({ albumId, interruptions });
  }

  // LIFO puts each new job at the front of wait; enqueue in reverse so the
  // first orphan (usually the one that was active) ends up first to run.
  for (const { albumId, interruptions } of toRequeue.reverse()) {
    const didRequeue = await requeueQueuedStubAfterPartialWipe(albumId, {
      interruptions,
    });
    if (!didRequeue) continue;

    requeued += 1;
    const hasZip = fsSync.existsSync(zipPathForAlbum(albumId));
    console.log(
      `[albumIngestQueue] Recovery: re-enqueued ${albumId}` +
        (hasZip ? " (with ZIP)" : ""),
    );
  }

  console.log(
    `[albumIngestQueue] Recovery done: requeued=${requeued}, cleaned=${cleaned}`,
  );
  return { requeued, cleaned };
};

export const createAlbumIngestWorker = () => {
  if (workerInstance) return workerInstance;

  workerInstance = new Worker(
    QUEUE_NAME,
    async (job) => {
      const { albumId, spotifyAlbumUrl, zipPath } = job.data;
      let jobRoot = null;
      let lockHeld = false;
      let heartbeat = null;
      let willRunAgain = true;

      const isCancelled = () => cancelRequested.get(String(albumId)) === true;

      const pushProgress = async (p) => {
        await setAlbumUploadProgress(albumId, p);
        await job.updateProgress({
          ...p,
          message:
            p.phase === "preparing"
              ? "Preparing..."
              : p.phase === "downloading"
                ? `Downloading ${p.tracksDone || 0}/${p.tracksTotal || 0}`
                : p.phase === "ingesting"
                  ? `Ingesting ${p.tracksDone || 0}/${p.tracksTotal || 0}`
                  : "Queued",
        });
      };

      try {
        // Wait for exclusive lock (song upload / another active job in-process).
        const lockWaitStarted = Date.now();
        const LOCK_WAIT_MS = 30 * 60 * 1000;
        while (!tryAcquireUploadLock()) {
          if (isCancelled()) {
            const err = new Error("Album ingest cancelled.");
            err.isCancelled = true;
            throw err;
          }
          if (Date.now() - lockWaitStarted > LOCK_WAIT_MS) {
            throw new Error("Timed out waiting for upload lock.");
          }
          await new Promise((r) => setTimeout(r, 2000));
        }
        lockHeld = true;
        heartbeat = setInterval(() => touchUploadLock(), LOCK_HEARTBEAT_MS);
        heartbeat.unref?.();

        if (isCancelled()) {
          const err = new Error("Album ingest cancelled.");
          err.isCancelled = true;
          throw err;
        }

        await pushProgress({
          phase: "preparing",
          tracksDone: 0,
          percent: 0,
        });

        let audioDir = null;
        let spotifyAlbumData = null;

        if (zipPath) {
          await pushProgress({
            phase: "downloading",
            tracksDone: 0,
            tracksTotal: 0,
            percent: 0,
          });
        } else {
          const downloaded = await downloadAlbumWithDeemix(
            spotifyAlbumUrl,
            job.id,
            {
              onProgress: async (p) => {
                // Keep track counters at 0 during deemix — N/M is for ingest only.
                await pushProgress({
                  phase: "downloading",
                  tracksDone: 0,
                  tracksTotal: 0,
                  percent: p.percent ?? 0,
                });
              },
            },
          );
          audioDir = downloaded.downloadDir;
          jobRoot = downloaded.jobRoot;
          spotifyAlbumData = downloaded.spotifyAlbumData;
        }

        if (isCancelled()) {
          const err = new Error("Album ingest cancelled.");
          err.isCancelled = true;
          throw err;
        }

        const { album, songs } = await ingestAlbumFromSpotify({
          spotifyAlbumUrl,
          audioDir: audioDir || undefined,
          zipFilePath: zipPath || undefined,
          spotifyAlbumData,
          existingAlbumId: albumId,
          shouldCancel: isCancelled,
          onTrackProgress: pushProgress,
        });

        await markAlbumUploadComplete(album._id);
        willRunAgain = false;

        return {
          message: `Album "${album.title}" (${album.type}) and ${songs.length} tracks added successfully!`,
          albumId: album._id.toString(),
          albumTitle: album.title,
          trackCount: songs.length,
        };
      } catch (error) {
        // Keep stub on Spotify 429 — queue is paused; failed handler requeues.
        // Not a retry of this job: waiting for Spotify must not use one up.
        if (error?.isSpotifyRateLimit && !isCancelled()) {
          throw new UnrecoverableError(error.message);
        }
        const stub = await Album.findById(albumId).setOptions({
          includeQueued: true,
        });
        const isLastAttempt = job.attemptsMade + 1 >= (job.opts.attempts ?? 1);
        if (
          stub?.status === "queued" &&
          !isCancelled() &&
          !isPermanentFailure(error) &&
          !isLastAttempt
        ) {
          console.warn(
            `[albumIngestQueue] Attempt ${job.attemptsMade + 1} for ${albumId} failed, will retry: ${error?.message || error}`,
          );
          await pushProgress({ phase: "queued", tracksDone: 0, percent: 0 });
          throw error;
        }

        willRunAgain = false;
        if (stub?.status !== "completed") {
          try {
            await giveUpOnAlbum(albumId, error?.missingTracks);
          } catch (cleanupErr) {
            console.error(
              "[albumIngestQueue] Failed to delete stub after error:",
              cleanupErr,
            );
          }
        }
        throw new UnrecoverableError(error?.message || String(error));
      } finally {
        if (heartbeat) clearInterval(heartbeat);
        cancelRequested.delete(String(albumId));
        await cleanupDeemixJob(jobRoot);
        if (zipPath && !willRunAgain) {
          await fs.rm(zipPath, { force: true }).catch(() => {});
          // parent album-ingest/{albumId} dir
          const parent = zipPath.replace(/[/\\][^/\\]+$/, "");
          if (parent.includes("album-ingest")) {
            await fs.rm(parent, { recursive: true, force: true }).catch(() => {});
          }
        }
        if (lockHeld) {
          clearUploadInProgress();
        }
      }
    },
    {
      connection: getRedisConnection(),
      concurrency: 1,
      // Album deemix + per-track m4a encode can run 10–40+ min; default 30s lock dies mid-job.
      lockDuration: 30 * 60 * 1000,
      stalledInterval: 60 * 1000,
      maxStalledCount: 1,
    },
  );

  workerInstance.on("failed", async (job, error) => {
    console.error(
      `[albumIngestQueue] Job ${job?.id} failed:`,
      error?.message || error,
    );
    const albumId = job?.data?.albumId;
    if (!albumId) return;
    try {
      const didRequeue = await requeueQueuedStubAfterPartialWipe(albumId);
      if (didRequeue) {
        console.log(
          `[albumIngestQueue] Recovery: re-queued stub ${albumId} after job ${job.id} failed`,
        );
      }
    } catch (err) {
      console.error(
        "[albumIngestQueue] Failed to re-queue stub after job failure:",
        err?.message || err,
      );
    }
  });

  workerInstance.on("completed", (job) => {
    console.log(`[albumIngestQueue] Job ${job?.id} completed`);
  });

  console.log("[albumIngestQueue] Worker started");
  return workerInstance;
};

export const closeAlbumIngestWorker = async () => {
  if (workerInstance) {
    await workerInstance.close();
    workerInstance = null;
  }
  if (queueInstance) {
    await queueInstance.close();
    queueInstance = null;
  }
};

// Any Spotify 429 (stub create or worker) pauses this queue immediately.
onSpotifyRateLimit(pauseAlbumIngestForSpotifyRateLimit);
