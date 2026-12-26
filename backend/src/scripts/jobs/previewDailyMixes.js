#!/usr/bin/env node
/**
 * Read-only: builds the v2 daily mixes (generatePersonalMixesForUser, dry run)
 * and writes them to docs/recs-eval as a snapshotMixes-style JSON (for recsEval --replaced)
 * and a Markdown list with the first tracks of each mix to listen to.
 *
 *   cd backend && node src/scripts/jobs/previewDailyMixes.js --name=2026-12-16-daily-v2 [--user=<id>] [--head=10]
 */
import "dotenv/config";
import fs from "node:fs";
import { parseArgs } from "node:util";
import mongoose from "mongoose";
import { ListenHistory } from "../../models/listenHistory.model.js";
import { LikedSong } from "../../models/likedSong.model.js";
import { Playlist } from "../../models/playlist.model.js";
import { Song } from "../../models/song.model.js";
import { User } from "../../models/user.model.js";
import { trackSongIds } from "../../lib/playlists/playlistTracks.js";
import "../../models/artist.model.js";

const { generatePersonalMixesForUser } = await import("../../lib/playlists/playlistGenerator.service.js");

const DIR = new URL("../../../../docs/recs-eval/", import.meta.url);
const { values: args } = parseArgs({
  options: {
    name: { type: "string" },
    user: { type: "string" },
    head: { type: "string", default: "10" },
  },
});
if (!args.name) {
  console.error("Usage: previewDailyMixes.js --name=<file name without extension> [--user=<id>] [--head=10]");
  process.exit(1);
}
for (const ext of ["json", "md"]) {
  if (fs.existsSync(new URL(`${args.name}.${ext}`, DIR))) {
    console.error(`docs/recs-eval/${args.name}.${ext} already exists, not overwriting`);
    process.exit(1);
  }
}
const head = Number(args.head);

await mongoose.connect(process.env.MONGO_URI, { autoIndex: false, autoCreate: false });

const userIds = args.user
  ? [args.user]
  : (
      await ListenHistory.aggregate([
        { $group: { _id: "$user", count: { $sum: 1 } } },
        { $match: { count: { $gte: 10 } } },
        { $sort: { count: -1 } },
      ])
    ).map((u) => String(u._id));

const mixes = [];
const lines = [];
const users = new Map(
  (await User.find({ _id: { $in: userIds } }).select("fullName").lean()).map((u) => [String(u._id), u.fullName]),
);

for (const userId of userIds) {
  const planned = await generatePersonalMixesForUser(userId, { dryRun: true });
  const [listened, liked, current] = await Promise.all([
    ListenHistory.distinct("song", { user: userId }),
    LikedSong.distinct("song", { user: userId }),
    Playlist.find({ madeFor: userId, type: "PERSONAL_MIX" }).select("tracks").lean(),
  ]);
  const known = new Set([...listened, ...liked].map(String));
  const yesterday = new Set(current.flatMap((p) => trackSongIds(p).map(String)));
  const songs = new Map(
    (
      await Song.find({ _id: { $in: planned.flatMap((m) => m.songs) } })
        .select("title artist tagsV2.nodes tagsV2.language")
        .populate("artist", "name")
        .lean()
    ).map((s) => [String(s._id), s]),
  );

  lines.push(`## ${users.get(userId) ?? userId}`, "", `Миксов: ${planned.length} (было ${current.length}).`, "");
  for (const mix of planned) {
    const ids = mix.songs.map(String);
    mixes.push({
      _id: `v2:${userId}:${mix.sourceKey}`,
      type: mix.type,
      title: mix.title,
      sourceName: mix.sourceName,
      sourceId: mix.sourceId,
      sourceKey: mix.sourceKey,
      madeFor: userId,
      songs: ids,
    });
    const share = (test) => (ids.filter(test).length / ids.length).toFixed(2);
    const roots = new Map();
    for (const id of ids) {
      const root = songs.get(id)?.tagsV2?.nodes?.at(-1) ?? "?";
      roots.set(root, (roots.get(root) || 0) + 1);
    }
    const langs = new Map();
    for (const id of ids) {
      const lang = songs.get(id)?.tagsV2?.language ?? "?";
      langs.set(lang, (langs.get(lang) || 0) + 1);
    }
    const fmt = (m) => [...m].sort((a, b) => b[1] - a[1]).map(([k, n]) => `${k} ${n}`).join(", ");
    lines.push(
      `### ${mix.localizedNames.ru} (\`${mix.sourceKey}\`)`,
      "",
      `${ids.length} треков, сидов ${mix.seeds}. Знакомых ${share((id) => known.has(id))}, из вчерашних миксов ${share((id) => yesterday.has(id))}. Корни: ${fmt(roots)}. Языки: ${fmt(langs)}.`,
      "",
      ...ids.slice(0, head).map((id, i) => {
        const s = songs.get(id);
        return `${i + 1}. ${s.artist.map((a) => a.name).join(", ")} — ${s.title}${known.has(id) ? "" : " ·new"}`;
      }),
      "",
    );
  }
}
await mongoose.disconnect();

fs.writeFileSync(
  new URL(`${args.name}.json`, DIR),
  JSON.stringify({ takenAt: new Date(), generator: "v2", mixes }, null, 1),
);
fs.writeFileSync(
  new URL(`${args.name}.md`, DIR),
  `# Миксы дня v2, предпросмотр (${new Date().toLocaleDateString("sv")})\n\n` +
    "В базу не записано. `·new` — трека нет в лайках и истории.\n\n" +
    lines.join("\n"),
);
console.log(`${mixes.length} mixes for ${userIds.length} users → docs/recs-eval/${args.name}.{json,md}`);
process.exit(0);
