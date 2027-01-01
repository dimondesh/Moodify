import cron from "node-cron";
import { ListenHistory } from "../models/listenHistory.model.js";
import {
  generateGlobalGenreAndMoodMixes,
  generatePersonalMixesForUser,
  generateOnRepeatPlaylistForUser,
  generateDiscoverWeeklyForUser,
  generateOnRepeatRewindForUser,
} from "../lib/playlists/playlistGenerator.service.js";
import { generateHomeFeedForUser } from "../lib/home/homeFeedGenerator.service.js";
import { warmTrendingCache } from "../lib/home/trending.service.js";
import { User } from "../models/user.model.js";
import { deleteAbandonedRadios } from "../lib/playlists/radio.service.js";
import { cleanAllTempDirectories } from "../lib/media/tempCleanup.service.js";
import { generateHubs } from "../lib/recommendations/hubGenerator.service.js";
import { refreshEmbeddingMapsIfNeeded } from "../lib/embeddings/embeddingMap.service.js";
import { generateMissingTrackEmbeddings } from "../lib/embeddings/missingTrackEmbeddings.service.js";

export const PERSONAL_MIX_MIN_LISTENS = 10;
const HOME_FEED_BATCH_SIZE = 20;

async function getUserIdsWithMinListens(minListens) {
  const rows = await ListenHistory.aggregate([
    { $group: { _id: "$user", count: { $sum: 1 } } },
    { $match: { count: { $gte: minListens } } },
  ]);
  return rows.map((row) => row._id);
}

async function getActiveUserIds() {
  return ListenHistory.distinct("user");
}

export async function runSmartPlaylistsForUser(userId) {
  await generateOnRepeatPlaylistForUser(userId);
  await generateDiscoverWeeklyForUser(userId);
  await generateOnRepeatRewindForUser(userId);
}

export async function runHomeFeedForActiveUsers() {
  const userIds = await getActiveUserIds();

  for (let i = 0; i < userIds.length; i += HOME_FEED_BATCH_SIZE) {
    const batch = userIds.slice(i, i + HOME_FEED_BATCH_SIZE);

    for (const userId of batch) {
      try {
        await generateHomeFeedForUser(userId);
      } catch (error) {
        console.error(
          `Home feed generation failed for user ${userId}:`,
          error,
        );
      }
    }
  }

  return userIds.length;
}

export async function runUserPlaylistGeneration({ userId } = {}) {
  if (userId) {
    const listenCount = await ListenHistory.countDocuments({ user: userId });
    if (listenCount >= PERSONAL_MIX_MIN_LISTENS) {
      await generatePersonalMixesForUser(userId);
    }
    await runSmartPlaylistsForUser(userId);
    return {
      personalMixUsers: listenCount >= PERSONAL_MIX_MIN_LISTENS ? 1 : 0,
      smartUsers: 1,
    };
  }

  const personalMixUserIds = await getUserIdsWithMinListens(
    PERSONAL_MIX_MIN_LISTENS,
  );

  for (const id of personalMixUserIds) {
    await generatePersonalMixesForUser(id);
  }

  const allUsers = await User.find({}).select("_id").lean();
  for (const user of allUsers) {
    await runSmartPlaylistsForUser(user._id);
  }

  return {
    personalMixUsers: personalMixUserIds.length,
    smartUsers: allUsers.length,
  };
}

export async function runGlobalMixesGeneration() {
  return generateGlobalGenreAndMoodMixes();
}

export async function runHubGeneration() {
  return generateHubs();
}

export async function runHomeFeedGeneration({ userId } = {}) {
  if (userId) {
    await generateHomeFeedForUser(userId);
    return 1;
  }
  return runHomeFeedForActiveUsers();
}

export async function runTrendingCacheWarmup() {
  return warmTrendingCache();
}

export async function runEmbeddingMapRefresh() {
  return refreshEmbeddingMapsIfNeeded();
}

export async function runMissingTrackEmbeddings() {
  return generateMissingTrackEmbeddings();
}

export function registerCronJobs() {
  const tasks = [];

  // 00:00 — PERSONAL_MIX (≥10 listens) + ON_REPEAT, DISCOVER_WEEKLY, ON_REPEAT_REWIND
  tasks.push(
    cron.schedule("0 0 * * *", async () => {
      console.log(
        "CRON JOB: Starting nightly user playlist generation (PERSONAL_MIX + smart playlists)...",
      );
      try {
        const { personalMixUsers, smartUsers } =
          await runUserPlaylistGeneration();
        console.log(
          `CRON JOB: PERSONAL_MIX finished for ${personalMixUsers} users.`,
        );
        console.log(
          `CRON JOB: Smart playlists finished for ${smartUsers} users.`,
        );
      } catch (error) {
        console.error(
          "CRON JOB: Error in nightly user playlist generation:",
          error,
        );
      }
    }),
  );

  // 01:00 — global GENRE_MIX / MOOD_MIX, then hubs
  tasks.push(
    cron.schedule("0 1 * * *", async () => {
      console.log(
        "CRON JOB: Starting global genre and mood mixes generation...",
      );
      try {
        await runGlobalMixesGeneration();
      } catch (error) {
        console.error("CRON JOB: Error in global mixes generation:", error);
      }

      console.log(
        "CRON JOB: Starting hub generation...",
      );
      try {
        const hubCount = await runHubGeneration();
        console.log(`CRON JOB: Hub generation finished (${hubCount} hubs).`);
      } catch (error) {
        console.error("CRON JOB: Error in hub generation:", error);
      }
    }),
  );

  // 02:00, 08:00, 14:00, 20:00 — home feed for active users (after nightly playlist jobs)
  tasks.push(
    cron.schedule("0 2,8,14,20 * * *", async () => {
      console.log(
        "CRON JOB: Starting home feed generation for active users...",
      );
      try {
        const count = await runHomeFeedGeneration();
        console.log(`CRON JOB: Home feed generation finished for ${count} users.`);
      } catch (error) {
        console.error("CRON JOB: Error in home feed generation:", error);
      }
    }),
  );

  // Every 6 hours — warm trending cache in Redis
  tasks.push(
    cron.schedule("0 */6 * * *", async () => {
      console.log("CRON JOB: Warming trending cache...");
      try {
        await runTrendingCacheWarmup();
        console.log("CRON JOB: Trending cache warmed.");
      } catch (error) {
        console.error("CRON JOB: Error warming trending cache:", error);
      }
    }),
  );

  // 03:00 — embedding scatter maps (skip entity if fingerprint unchanged)
  tasks.push(
    cron.schedule("0 3 * * *", async () => {
      console.log("CRON JOB: Refreshing embedding maps...");
      try {
        const { rebuilt, skipped } = await runEmbeddingMapRefresh();
        console.log(
          `CRON JOB: Embedding maps done (rebuilt=${rebuilt.join(",") || "none"}, skipped=${skipped.join(",") || "none"}).`,
        );
      } catch (error) {
        console.error("CRON JOB: Error refreshing embedding maps:", error);
      }
    }),
  );

  // 04:00 — radios not saved and not opened for a month
  tasks.push(
    cron.schedule("0 4 * * *", async () => {
      try {
        console.log(`CRON JOB: Deleted ${await deleteAbandonedRadios()} abandoned radios.`);
      } catch (error) {
        console.error("CRON JOB: Error deleting abandoned radios:", error);
      }
    }),
  );

  // Every 30 min — embed new tracks without a vector, only if the embedding service is up
  tasks.push(
    cron.schedule("*/30 * * * *", async () => {
      try {
        const result = await runMissingTrackEmbeddings();
        if (result.skipped) {
          if (result.skipped !== "nothing to do") {
            console.log(`CRON JOB: Track embeddings skipped (${result.skipped}).`);
          }
          return;
        }
        console.log(
          `CRON JOB: Track embeddings done (ok=${result.processed}, failed=${result.failed}, remaining=${result.remaining}).`,
        );
      } catch (error) {
        console.error("CRON JOB: Error embedding missing tracks:", error);
      }
    }),
  );

  tasks.push(
    cron.schedule("*/20 * * * *", () => {
      console.log("[Cron] Temp cleanup");
      cleanAllTempDirectories();
    }),
  );

  return tasks;
}
