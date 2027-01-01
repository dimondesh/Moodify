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
import { TrackFeedback } from "../../models/trackFeedback.model.js";
import { trackSongIds } from "../playlists/playlistTracks.js";
import { loadHeads } from "./audioFeatures.service.js";
import { buildMix, MIN_DURATION_SEC } from "./mixBuilder.js";
import {
  artistPenalties,
  clusterName,
  isRejected,
  negativeStrengths,
  planClusters,
  songSignals,
} from "./tasteClusters.js";

/** Below this rootConfidence a song's root is in doubt (the dispute threshold of phase 3B). */
export const MIN_ROOT_CONFIDENCE = 0.5;
/** Daily mixes: share of songs the user already knows (metrics: 30–60% unfamiliar). */
export const FAMILIAR_SHARE = { minShare: 0.4, maxShare: 0.7 };
const CATALOG_TTL_MS = 60 * 60 * 1000;
const VECTOR_BATCH = 250;
const MAX_LISTENS = 3000;
const EVENTS_DAYS = 180;
/** Rejected songs compared with every candidate: the strongest this many. */
const MAX_NEGATIVES = 60;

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
    vec: features?.vec ?? (features?.emb?.length ? unitCentred(features.emb, mean) : null),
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
/** The last catalog that loaded, for callers that prefer an old one to waiting. */
let lastCatalog = null;
/**
 * Song id -> its centred vector and axes, with the updatedAt they were read at. Reading all the
 * vectors takes up to 20 s (~35 MB), so a reload only asks for the ones that changed.
 */
const vectors = new Map();

const refreshVectors = async () => {
  const { mean } = loadHeads();
  const current = await SongFeatures.find().select("song updatedAt").lean();
  const versions = new Map(current.map((f) => [String(f.song), Number(f.updatedAt ?? 0)]));
  for (const id of vectors.keys()) if (!versions.has(id)) vectors.delete(id);

  const changed = current.filter((f) => vectors.get(String(f.song))?.version !== Number(f.updatedAt ?? 0));
  if (!changed.length) return;
  const all = changed.length === current.length;
  // In batches: unpacked, all the vectors at once take many times the ~11 MB they are kept in.
  const features = SongFeatures.find(all ? {} : { _id: { $in: changed.map((f) => f._id) } })
    .select("song emb axes updatedAt")
    .lean()
    .cursor({ batchSize: VECTOR_BATCH });
  for await (const f of features) {
    vectors.set(String(f.song), {
      version: Number(f.updatedAt ?? 0),
      vec: f.emb?.length ? unitCentred(f.emb, mean) : null,
      axes: f.axes,
    });
  }
};

const readCatalog = async () => {
  const [songs] = await Promise.all([
    Song.find({ tagsV2: { $exists: true } })
      .select("title artist albumId duration playCount tagsV2 audioFeatures.bpm audioFeatures.camelot")
      .lean(),
    refreshVectors(),
  ]);
  return songs.map((s) => toCatalogSong(s, vectors.get(String(s._id)), null)).filter((s) => s.vec);
};

/**
 * Every song with a v2 vector and tagsV2; kept in memory for an hour (~11 MB).
 * `allowStale`: when the hour is over, get the old catalog at once while a new one loads.
 */
export const loadMixCatalog = async ({ fresh = false, allowStale = false } = {}) => {
  if (fresh || !cached || Date.now() - cached.at >= CATALOG_TTL_MS) {
    // The promise is cached, so requests arriving together share one load.
    const entry = { at: Date.now(), catalog: readCatalog() };
    cached = entry;
    entry.catalog.then(
      (catalog) => {
        if (cached === entry) lastCatalog = catalog;
      },
      (error) => {
        console.error("[mixCatalog] load failed:", error?.message || error);
        if (cached === entry) cached = null;
      },
    );
  }
  return allowStale && lastCatalog ? lastCatalog : cached.catalog;
};

export const loadTasteSignals = async (userId) => {
  const user = new mongoose.Types.ObjectId(String(userId));
  const since = new Date(Date.now() - EVENTS_DAYS * 86_400_000);
  const [listens, likes, events, feedback, current] = await Promise.all([
    ListenHistory.find({ user }).sort({ listenedAt: -1 }).limit(MAX_LISTENS).select("song listenedAt").lean(),
    LikedSong.find({ user }).select("song likedAt").lean(),
    PlayEvent.find({ user, playedAt: { $gte: since } })
      .select("song listenedSec durationSec skipped playedAt")
      .lean(),
    TrackFeedback.find({ user }).select("song kind playlist createdAt").lean(),
    Playlist.find({ madeFor: user, type: "PERSONAL_MIX" }).select("tracks sourceKey").lean(),
  ]);
  // "Hide from this mix" keeps the song out of the same mix when it is rebuilt.
  const keyOf = new Map(current.filter((p) => p.sourceKey).map((p) => [String(p._id), p.sourceKey]));
  const hiddenByKey = new Map();
  for (const f of feedback) {
    const key = f.kind === "hide" && keyOf.get(String(f.playlist));
    if (!key) continue;
    if (!hiddenByKey.has(key)) hiddenByKey.set(key, new Set());
    hiddenByKey.get(key).add(String(f.song));
  }
  return {
    listens,
    likes,
    events,
    feedback,
    hiddenByKey,
    // What the daily mixes hold now, i.e. yesterday's mixes when the cron runs at night.
    yesterday: new Set(current.flatMap((p) => trackSongIds(p).map(String))),
  };
};

/** May a song speak for the user's taste: a real song with a known, confident root. */
const isSeedable = (song) =>
  song.root && song.confident && song.duration >= MIN_DURATION_SEC && (song.kind == null || song.kind === "song");

/**
 * A user's taste as the builder sees it: songs that may seed (weighted down by their artist's
 * penalty), what they already know (likes, history), what never gets in (rejected) and what
 * pushes similar songs down (dislikes, for dislikePenaltyOf).
 */
export const toSeeds = (catalog, signals, { now = Date.now() } = {}) => {
  const byId = new Map(catalog.map((s) => [s.id, s]));
  const perSong = songSignals(signals, now);
  const artists = artistPenalties(perSong, (id) => byId.get(id)?.artists);
  const artistFactor = (song) => 1 - Math.max(0, ...song.artists.map((a) => artists.get(a) ?? 0));
  const seeds = [];
  for (const [id, s] of perSong) {
    const song = byId.get(id);
    const w = (s.pos - s.neg) * (song ? artistFactor(song) : 0);
    if (w > 0 && isSeedable(song)) seeds.push({ song, w });
  }
  const negatives = [...negativeStrengths(perSong)]
    .filter(([id]) => byId.get(id)?.vec)
    .sort((a, b) => b[1] - a[1])
    .slice(0, MAX_NEGATIVES)
    .map(([id, w]) => ({ vec: byId.get(id).vec, w }));
  return {
    seeds,
    known: new Set([...signals.listens, ...signals.likes].map((x) => String(x.song))),
    disliked: [...perSong].filter(([, s]) => isRejected(s)).map(([id]) => id),
    hidden: new Set((signals.feedback ?? []).filter((f) => f.kind === "hide").map((f) => String(f.song))),
    dislikes: { negatives, artists },
  };
};

/**
 * The day's mixes for one user. Pure given its inputs.
 * @returns {{key: string, node: string, root: string, artistIds: string[], seeds: number, songs: object[], dropped: object}[]}
 */
export const planDailyMixes = (catalog, signals, { now = Date.now() } = {}) => {
  const { seeds, known, disliked, dislikes } = toSeeds(catalog, signals, { now });
  const used = new Set(disliked);
  const keys = new Map();
  const mixes = [];
  for (const cluster of planClusters(seeds)) {
    // The key is known before the build: the songs hidden from this mix stay out of it.
    const name = clusterName(cluster.seeds);
    const n = (keys.get(name.node) || 0) + 1;
    const key = n === 1 ? name.node : `${name.node}#${n}`;
    const hidden = signals.hiddenByKey?.get(key);
    const mix = buildMix(cluster.seeds, catalog, {
      exclude: hidden ? new Set([...used, ...hidden]) : used,
      familiar: { has: (id) => known.has(id), ...FAMILIAR_SHARE },
      recent: signals.yesterday,
      dislikes,
    });
    if (!mix) continue;
    mix.songs.forEach((s) => used.add(s.id));
    keys.set(name.node, n);
    mixes.push({
      key,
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
