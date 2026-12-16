#!/usr/bin/env node
/**
 * Read-only: what the recommendation surfaces would make (global and daily mixes, Discover
 * Weekly, Quick Picks, Vibe Match). Writes a snapshot for recsEval.js --replaced and a
 * report with the first tracks to look through. Nothing goes to the database.
 *
 *   cd backend && node src/scripts/jobs/previewMixesV2.js ../docs/recs-eval/<name>
 *   (writes <name>.json and <name>.md)
 */
import "dotenv/config";
import fs from "node:fs";
import mongoose from "mongoose";
import { ListenHistory } from "../../models/listenHistory.model.js";
import { Song } from "../../models/song.model.js";
import { User } from "../../models/user.model.js";
import "../../models/artist.model.js";
import "../../models/album.model.js";

const { generateGlobalGenreAndMoodMixes, generatePersonalMixesForUser, generateDiscoverWeeklyForUser } =
  await import("../../lib/playlists/playlistGenerator.service.js");
const { generateQuickPicks } = await import("../../lib/home/homeFeedGenerator.service.js");
const { getVibeMatchTracks } = await import("../../lib/recommendations/recommendation.service.js");

const out = process.argv[2];
if (!out) {
  console.error("Usage: previewMixesV2.js <out path without extension>");
  process.exit(1);
}

await mongoose.connect(process.env.MONGO_URI, { autoIndex: false, autoCreate: false });

const globals = await generateGlobalGenreAndMoodMixes({ dryRun: true });
const users = await ListenHistory.aggregate([
  { $group: { _id: "$user", n: { $sum: 1 } } },
  { $match: { n: { $gte: 20 } } },
  { $sort: { n: -1 } },
]);
const names = new Map(
  (await User.find({ _id: { $in: users.map((u) => u._id) } }).select("fullName").lean()).map((u) => [
    String(u._id),
    u.fullName,
  ]),
);

const personal = [];
const perUser = [];
for (const { _id } of users) {
  const daily = await generatePersonalMixesForUser(_id, { dryRun: true });
  personal.push(...daily);
  const discover = (await generateDiscoverWeeklyForUser(_id, { dryRun: true })) ?? [];
  const quick = await generateQuickPicks(String(_id));
  const [last] = await ListenHistory.find({ user: _id }).sort({ listenedAt: -1 }).limit(1).lean();
  const vibe = last ? await getVibeMatchTracks(String(last.song), 10, { userId: String(_id) }) : [];
  perUser.push({ name: names.get(String(_id)) ?? String(_id), discover, quick, seed: last?.song, vibe: vibe.map((s) => s._id) });
}

const ids = [
  ...[...globals, ...personal].flatMap((m) => m.songs),
  ...perUser.flatMap((u) => [...u.discover, ...u.quick, ...u.vibe, u.seed].filter(Boolean)),
];
const docs = await Song.find({ _id: { $in: ids } }).select("title artist").populate("artist", "name").lean();
const label = new Map(docs.map((s) => [String(s._id), `${s.artist.map((a) => a.name).join(", ")} — ${s.title}`]));
const list = (songs, n = 10) => songs.slice(0, n).map((id, i) => `${i + 1}. ${label.get(String(id))}`).join("\n");

const mixes = [...globals, ...personal].map((m) => ({ ...m, _id: `v2-${m.type}-${m.madeFor ?? ""}-${m.sourceKey}` }));
fs.writeFileSync(`${out}.json`, JSON.stringify({ takenAt: new Date(), mixes }, null, 1));

const section = (type, title) =>
  `## ${title}\n\n` +
  globals
    .filter((m) => m.type === type)
    .map((m) => `### ${m.sourceName} (${m.songs.length})\n\n${list(m.songs)}`)
    .join("\n\n");
const md = [
  "# Предпросмотр v2 (в базу не писалось)",
  section("GENRE_MIX", "Жанровые миксы"),
  section("MOOD_MIX", "Контексты"),
  ...perUser.map((u) =>
    [
      `## ${u.name}`,
      `### Открытия недели (${u.discover.length})\n\n${list(u.discover)}`,
      `### Quick Picks (${u.quick.length})\n\n${list(u.quick, 12)}`,
      `### Vibe Match после «${label.get(String(u.seed))}»\n\n${list(u.vibe)}`,
    ].join("\n\n"),
  ),
].join("\n\n");
fs.writeFileSync(`${out}.md`, `${md}\n`);

const summary = (type) => {
  const list_ = mixes.filter((m) => m.type === type);
  return `${type} ${list_.length} (shorter than 30: ${list_.filter((m) => m.songs.length < 30).length})`;
};
console.log(["GENRE_MIX", "MOOD_MIX", "PERSONAL_MIX"].map(summary).join(", "));
console.log(perUser.map((u) => `discover ${u.discover.length}, quick ${u.quick.length}, vibe ${u.vibe.length}`).join(" | "));
console.log("contexts:", globals.filter((m) => m.type === "MOOD_MIX").map((m) => `${m.sourceKey} ${m.songs.length}`).join(", "));
await mongoose.disconnect();
