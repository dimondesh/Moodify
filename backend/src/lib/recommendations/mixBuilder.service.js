// Loads what the v2 mix builder needs (catalog with MuQ-MuLan vectors and tagsV2, a user's taste
// signals) and plans the daily mixes. Writing them is playlistGenerator's job; everything here
// only reads.
import mongoose from "mongoose";
import { Song } from "../../models/song.model.js";
import { SongFeatures } from "../../models/songFeatures.model.js";
import { ListenHistory } from "../../models/listenHistory.model.js";
import { LikedSong } from "../../models/likedSong.model.js";
import { PlayEvent } from "../../models/playEvent.model.js";
import { Playlist } from "../../models/playlist.model.js";
import { loadHeads } from "./audioFeatures.service.js";
import { buildMix, MIN_DURATION_SEC } from "./mixBuilder.js";
import { clusterName, planClusters, seedWeights } from "./tasteClusters.js";

/** Below this rootConfidence a song's root is in doubt (the dispute threshold of phase 3B). */
export const MIN_ROOT_CONFIDENCE = 0.5;
/** Daily mixes: share of songs the user already knows (metrics: 30–60% unfamiliar). */
export const FAMILIAR_SHARE = { minShare: 0.4, maxShare: 0.7 };
const CATALOG_TTL_MS = 60 * 60 * 1000;
const MAX_LISTENS = 3000;
const EVENTS_DAYS = 180;

const unitCentred = (emb, mean) => {
  const v = new Float32Array(emb.length);
  let norm = 0;
  for (let i = 0; i < emb.length; i++) {
    v[i] = emb[i] - mean[i];
    norm += v[i] * v[i];
  }
  norm = Math.sqrt(norm) || 1;
  for (let i = 0; i < v.length; i++) v[i] /= norm;
  return v;
};

/** A Song (with tagsV2) and its SongFeatures as the mix builder sees them. */
export const toCatalogSong = (song, features, mean) => {
  const tags = song.tagsV2 ?? {};
  const nodes = tags.nodes ?? [];
  return {
    id: String(song._id),
    title: song.title,
    albumId: song.albumId ? String(song.albumId) : null,
    artists: (song.artist ?? []).map((a) => String(a?._id ?? a)),
    duration: song.duration ?? 0,
    vec: features?.emb?.length ? unitCentred(features.emb, mean) : null,
    root: nodes.at(-1) ?? null,
    style: nodes.length > 1 ? nodes[0] : null,
    confident:
      (tags.rootConfidence ?? 0) >= MIN_ROOT_CONFIDENCE ||
      Boolean(tags.arbiter && tags.arbiter !== "unknown"),
    language: tags.language ?? null,
    kind: tags.kind ?? null,
    axes: features?.axes ?? {},
    bpm: song.audioFeatures?.bpm ?? null,
    camelot: song.audioFeatures?.camelot ?? null,
    playCount: song.playCount ?? 0,
  };
};

let cached = null;

const readCatalog = async () => {
  const { mean } = loadHeads();
  const features = await SongFeatures.find().select("song emb axes").lean();
  const byId = new Map(features.map((f) => [String(f.song), f]));
  const songs = await Song.find({ _id: { $in: features.map((f) => f.song) }, tagsV2: { $exists: true } })
    .select("title artist albumId duration playCount tagsV2 audioFeatures.bpm audioFeatures.camelot")
    .lean();
  return songs.map((s) => toCatalogSong(s, byId.get(String(s._id)), mean)).filter((s) => s.vec);
};

/** Every song with a v2 vector and tagsV2; kept in memory for an hour (~11 MB). */
export const loadMixCatalog = async ({ fresh = false } = {}) => {
  if (!fresh && cached && Date.now() - cached.at < CATALOG_TTL_MS) return cached.catalog;
  // The promise is cached, so requests arriving together share one load.
  const entry = { at: Date.now(), catalog: readCatalog() };
  cached = entry;
  entry.catalog.catch(() => {
    if (cached === entry) cached = null;
  });
  return entry.catalog;
};

export const loadTasteSignals = async (userId) => {
  const user = new mongoose.Types.ObjectId(String(userId));
  const since = new Date(Date.now() - EVENTS_DAYS * 86_400_000);
  const [listens, likes, events, current] = await Promise.all([
    ListenHistory.find({ user }).sort({ listenedAt: -1 }).limit(MAX_LISTENS).select("song listenedAt").lean(),
    LikedSong.find({ user }).select("song likedAt").lean(),
    PlayEvent.find({ user, playedAt: { $gte: since } })
      .select("song listenedSec durationSec skipped playedAt")
      .lean(),
    Playlist.find({ madeFor: user, type: "PERSONAL_MIX" }).select("songs").lean(),
  ]);
  return {
    listens,
    likes,
    events,
    // What the daily mixes hold now, i.e. yesterday's mixes when the cron runs at night.
    yesterday: new Set(current.flatMap((p) => p.songs.map(String))),
  };
};

/** May a song speak for the user's taste: a real song with a known, confident root. */
const isSeedable = (song) =>
  song.root && song.confident && song.duration >= MIN_DURATION_SEC && (song.kind == null || song.kind === "song");

/**
 * A user's taste as the builder sees it: songs that may seed, what they already know (likes,
 * history) and what they skipped more than played.
 */
export const toSeeds = (catalog, weights, signals) => {
  const byId = new Map(catalog.map((s) => [s.id, s]));
  return {
    seeds: [...weights]
      .filter(([id, w]) => w > 0 && byId.has(id) && isSeedable(byId.get(id)))
      .map(([id, w]) => ({ song: byId.get(id), w })),
    known: new Set([...signals.listens, ...signals.likes].map((x) => String(x.song))),
    disliked: [...weights].filter(([, w]) => w < 0).map(([id]) => id),
  };
};

/**
 * The day's mixes for one user. Pure given its inputs.
 * @returns {{key: string, node: string, root: string, artistIds: string[], seeds: number, songs: object[], dropped: object}[]}
 */
export const planDailyMixes = (catalog, signals, { now = Date.now() } = {}) => {
  const { seeds, known, disliked } = toSeeds(catalog, seedWeights(signals, now), signals);
  const used = new Set(disliked);
  const keys = new Map();
  const mixes = [];
  for (const cluster of planClusters(seeds)) {
    const mix = buildMix(cluster.seeds, catalog, {
      exclude: used,
      familiar: { has: (id) => known.has(id), ...FAMILIAR_SHARE },
      recent: signals.yesterday,
    });
    if (!mix) continue;
    mix.songs.forEach((s) => used.add(s.id));
    const name = clusterName(cluster.seeds);
    const n = (keys.get(name.node) || 0) + 1;
    keys.set(name.node, n);
    mixes.push({
      key: n === 1 ? name.node : `${name.node}#${n}`,
      node: name.node,
      root: cluster.root,
      artistIds: name.artistIds,
      seeds: cluster.seeds.length,
      songs: mix.songs,
      dropped: mix.dropped,
    });
  }
  return mixes;
};
