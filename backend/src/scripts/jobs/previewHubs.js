// What generateHubs would store. Read-only: writes docs/recs-eval/<date>-hubs-v2.{md,json}.
// Run: cd backend && node src/scripts/jobs/previewHubs.js
import "dotenv/config";
import fs from "fs";
import mongoose from "mongoose";
import { Song } from "../../models/song.model.js";
import "../../models/artist.model.js";
import { Hub } from "../../models/hub.model.js";
import { planHubs } from "../../lib/recommendations/hubGenerator.service.js";

await mongoose.connect(process.env.MONGO_URI);
const [plans, current] = await Promise.all([planHubs(), Hub.countDocuments()]);
const songs = await Song.find({ _id: { $in: plans.flatMap((p) => p.songIds.slice(0, 8)) } })
  .select("title artist")
  .populate("artist", "name")
  .lean();
const nameOf = new Map(songs.map((s) => [String(s._id), `${s.artist.map((a) => a.name).join(", ")} — ${s.title}`]));

const rows = plans.map(
  (p) =>
    `| ${p.localizedNames.ru} | ${p.trackCount} | ${p.albumIds.length} | ${p.artistIds.length} | ${p.playlistIds.length} | ` +
    `${p.styles.map((s) => `${s.slug} ${s.trackCount}`).join(", ")} | ${p.languages.map((l) => `${l.code} ${l.trackCount}`).join(", ")} |`,
);
const tops = plans.map(
  (p) => `### ${p.localizedNames.ru}\n${p.songIds.slice(0, 8).map((id) => `- ${nameOf.get(String(id))}`).join("\n")}`,
);
const base = new URL(`../../../../docs/recs-eval/${new Date().toISOString().slice(0, 10)}-hubs-v2`, import.meta.url);
fs.writeFileSync(
  new URL(`${base.href}.md`),
  `# Хабы v2: предпросмотр\n\n| Хаб | Треки | Альбомы | Артисты | Миксы | Стили | Языки |\n|---|---|---|---|---|---|---|\n${rows.join("\n")}\n\n${tops.join("\n\n")}\n`,
);
fs.writeFileSync(new URL(`${base.href}.json`), JSON.stringify(plans));
console.log(`Now ${current} hubs in the database, would be ${plans.length} (${plans.filter((p) => p.categoryType === "Genre").length} genres). Report: ${base.pathname}.md`);
await mongoose.disconnect();
