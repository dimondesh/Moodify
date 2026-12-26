#!/usr/bin/env node
/**
 * Ручной запуск генерации системных плейлистов.
 *
 *   cd backend && npm run generate:playlists
 *   npm run generate:playlists -- --global
 *   npm run generate:playlists -- --personal
 *   npm run generate:playlists -- --smart
 *   npm run generate:playlists -- --user <userId>
 *   npm run generate:playlists -- --global --personal --dry-run [--out plan.json]
 *     (ничего не пишет: сводка и составы миксов до и после; --smart не поддерживает)
 */
import "dotenv/config";
import fs from "node:fs";
import mongoose from "mongoose";
import { ListenHistory } from "../../models/listenHistory.model.js";
import { User } from "../../models/user.model.js";
import { Playlist } from "../../models/playlist.model.js";
import { Song } from "../../models/song.model.js";
import { trackSongIds } from "../../lib/playlists/playlistTracks.js";
import "../../models/artist.model.js";
import {
  generateGlobalGenreAndMoodMixes,
  generatePersonalMixesForUser,
  generateOnRepeatPlaylistForUser,
  generateDiscoverWeeklyForUser,
  generateOnRepeatRewindForUser,
} from "../../lib/playlists/playlistGenerator.service.js";

const args = process.argv.slice(2);
const hasFlag = (name) => args.includes(name);
const getArgValue = (name) => {
  const idx = args.indexOf(name);
  if (idx === -1) return null;
  return args[idx + 1] ?? null;
};

const runAll = args.length === 0;
const runGlobal = runAll || hasFlag("--global");
const runPersonal = runAll || hasFlag("--personal");
const runSmart = runAll || hasFlag("--smart");
const userId = getArgValue("--user");
const dryRun = hasFlag("--dry-run");
const outFile = getArgValue("--out");

async function runSmartForUser(id) {
  await generateOnRepeatPlaylistForUser(id);
  await generateDiscoverWeeklyForUser(id);
  await generateOnRepeatRewindForUser(id);
}

async function getPersonalMixUserIds() {
  if (userId) return [userId];
  const eligibleUsers = await ListenHistory.aggregate([
    { $group: { _id: "$user", count: { $sum: 1 } } },
    { $match: { count: { $gte: 10 } } },
  ]);
  return eligibleUsers.map(({ _id }) => _id);
}

/** Считает новые составы миксов и сравнивает с сохранёнными. Ничего не пишет в базу. */
async function runDryRun() {
  const planned = [];
  if (runGlobal) planned.push(...(await generateGlobalGenreAndMoodMixes({ dryRun: true })));
  if (runPersonal) {
    for (const id of await getPersonalMixUserIds()) {
      planned.push(...(await generatePersonalMixesForUser(id, { dryRun: true })));
    }
  }

  const keyOf = (m) => `${m.type}:${m.madeFor ?? ""}:${m.sourceId}`;
  const types = [
    ...(runGlobal ? ["GENRE_MIX", "MOOD_MIX"] : []),
    ...(runPersonal ? ["PERSONAL_MIX"] : []),
  ];
  const current = await Playlist.find({ type: { $in: types } })
    .select("type madeFor sourceId sourceName tracks")
    .lean();
  const currentByKey = new Map(current.map((m) => [keyOf(m), m]));
  const plannedKeys = new Set(planned.map(keyOf));

  const songs = await Song.find({ _id: { $in: planned.flatMap((m) => m.songs) } })
    .select("title artist")
    .populate("artist", "name")
    .lean();
  const label = new Map(
    songs.map((s) => [String(s._id), `${s.artist.map((a) => a.name).join(", ")} — ${s.title}`]),
  );

  for (const type of types) {
    const mixes = planned.filter((m) => m.type === type);
    const short = mixes.filter((m) => m.songs.length < 30).length;
    const created = mixes.filter((m) => !currentByKey.has(keyOf(m))).length;
    const untouched = current.filter((m) => m.type === type && !plannedKeys.has(keyOf(m)));
    console.log(
      `${type}: ${mixes.length} to write (${created} new, ${short} shorter than 30), ` +
        `${untouched.length} existing left as they are`,
    );
  }

  if (outFile) {
    const report = planned.map((m) => ({
      ...m,
      sourceName: currentByKey.get(keyOf(m))?.sourceName,
      songsBefore: trackSongIds(currentByKey.get(keyOf(m))),
      tracks: m.songs.map((id) => label.get(String(id))),
    }));
    fs.writeFileSync(outFile, JSON.stringify(report, null, 1));
    console.log(`Plan: ${outFile}`);
  }
}

async function main() {
  if (!process.env.MONGO_URI) {
    console.error("MONGO_URI is required in .env");
    process.exit(1);
  }

  if (dryRun && !runGlobal && !runPersonal) {
    console.error("--dry-run works with --global and / or --personal");
    process.exit(1);
  }

  await mongoose.connect(
    process.env.MONGO_URI,
    dryRun ? { autoIndex: false, autoCreate: false } : {},
  );
  console.log("Connected to MongoDB\n");

  if (dryRun) {
    await runDryRun();
    await mongoose.disconnect();
    console.log("Dry run: nothing written.");
    return;
  }

  if (runGlobal) {
    console.log("=== Global GENRE_MIX / MOOD_MIX ===");
    const count = await generateGlobalGenreAndMoodMixes();
    console.log(`Done: ${count} mixes updated\n`);
  }

  if (runPersonal) {
    console.log("=== PERSONAL_MIX ===");
    if (userId) {
      const mixes = await generatePersonalMixesForUser(userId);
      console.log(`User ${userId}: ${mixes.length} personal mix(es)\n`);
    } else {
      const eligibleUsers = await ListenHistory.aggregate([
        { $group: { _id: "$user", count: { $sum: 1 } } },
        { $match: { count: { $gte: 10 } } },
      ]);
      for (const { _id } of eligibleUsers) {
        await generatePersonalMixesForUser(_id);
      }
      console.log(`Done: ${eligibleUsers.length} users\n`);
    }
  }

  if (runSmart) {
    console.log("=== Smart playlists (ON_REPEAT, DISCOVER_WEEKLY, REWIND) ===");
    if (userId) {
      await runSmartForUser(userId);
      console.log(`Done for user ${userId}\n`);
    } else {
      const users = await User.find({}).select("_id").lean();
      for (const user of users) {
        await runSmartForUser(user._id);
      }
      console.log(`Done: ${users.length} users\n`);
    }
  }

  if (!runGlobal && !runPersonal && !runSmart) {
    console.log(
      "Usage: npm run generate:playlists [-- --global] [-- --personal] [-- --smart] [-- --user <id>]",
    );
    process.exit(1);
  }

  await mongoose.disconnect();
  console.log("Finished.");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
