// Volume and quality of PlayEvent, for the recommendation signals. Read-only, no user data printed.
// Run: cd backend && node src/scripts/jobs/checkPlayEvents.js
import "dotenv/config";
import mongoose from "mongoose";
import { PlayEvent } from "../../models/playEvent.model.js";
import { ListenHistory } from "../../models/listenHistory.model.js";

await mongoose.connect(process.env.MONGO_URI);
const events = await PlayEvent.find().lean();
if (!events.length) {
  console.log("No play events.");
} else {
  const count = (keyOf) =>
    events.reduce((acc, e) => ((acc[keyOf(e)] = (acc[keyOf(e)] || 0) + 1), acc), {});
  const times = events.map((e) => +e.playedAt).sort((a, b) => a - b);
  const share = (e) => (e.durationSec ? e.listenedSec / e.durationSec : null);

  const lastByUserSong = new Map();
  let duplicates = 0;
  for (const e of [...events].sort((a, b) => a.playedAt - b.playedAt)) {
    const key = `${e.user} ${e.song}`;
    if (e.playedAt - (lastByUserSong.get(key) ?? -Infinity) < 5000) duplicates++;
    lastByUserSong.set(key, +e.playedAt);
  }

  console.log({
    events: events.length,
    from: new Date(times[0]).toISOString(),
    to: new Date(times.at(-1)).toISOString(),
    users: new Set(events.map((e) => String(e.user))).size,
    songs: new Set(events.map((e) => String(e.song))).size,
    perUser: Object.values(count((e) => e.user)).sort((a, b) => b - a),
    perDay: count((e) => e.playedAt.toISOString().slice(0, 10)),
    skipped: events.filter((e) => e.skipped).length,
    listened: count((e) => {
      const s = share(e);
      if (s == null) return "no duration";
      return s < 0.1 ? "<10%" : s < 0.5 ? "10-50%" : s < 0.9 ? "50-90%" : s <= 1.05 ? "90-105%" : ">105%";
    }),
    context: count((e) => e.context?.type || "none"),
    under5s: events.filter((e) => e.listenedSec < 5).length,
    repeatsWithin5s: duplicates,
    listenHistorySince: await ListenHistory.countDocuments({ listenedAt: { $gte: new Date(times[0]) } }),
  });
}
await mongoose.disconnect();
