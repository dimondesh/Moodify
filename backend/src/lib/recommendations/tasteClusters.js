// A user's taste as weighted seed songs, clustered by vibe inside each genre root: one daily
// mix per cluster (docs/recs/reference.md 2.3). Pure; mixBuilder.service.js loads the signals.
import { dot, weightedMode } from "./mixBuilder.js";

const DAY_MS = 86_400_000;
/** A listen counts half after this many days, a like after this many. */
const LISTEN_HALF_LIFE_DAYS = 30;
const LIKE_HALF_LIFE_DAYS = 180;
const LIKE_WEIGHT = 2;
/** PlayEvent (phase 0A): a full play adds this much, a skip takes this much away. */
const PLAY_WEIGHT = 0.5;
const SKIP_WEIGHT = 0.5;
/** Plays shorter than this share of the song say nothing (paused, the app closed). */
const MIN_PLAYED_SHARE = 0.2;
/**
 * TrackFeedback (phase 6A). "Dislike" outweighs a fresh like and fades slowly; "hide from this
 * mix" says little about taste (the song may fit another mix) and fades like a skip.
 */
const DISLIKE_WEIGHT = 3;
const DISLIKE_HALF_LIFE_DAYS = 180;
const HIDE_WEIGHT = 0.25;
/**
 * A song leaves every mix when it is disliked, or when this much negative evidence (two fresh
 * skips) outweighs the positive. Less only pushes it and songs that sound like it down.
 */
export const REJECT_NEGATIVE = 0.75;
/** An artist is penalised only when at least this many of its songs lean negative. */
export const ARTIST_MIN_NEGATIVE_SONGS = 2;

/** Clusters need this many seeds to become a mix; at most this many mixes a day. */
export const MIN_CLUSTER_SEEDS = 8;
export const MAX_DAILY_MIXES = 4;
/**
 * Average-linkage merging stops below this centred cosine: between the medians of
 * same-root (0.22) and same-style (0.37) pairs of the catalog.
 */
export const CLUSTER_LINKAGE = 0.3;

const decay = (ageMs, halfLifeDays) => 0.5 ** (Math.max(0, ageMs) / (halfLifeDays * DAY_MS));
const idOf = (value) => String(value?._id ?? value);

/**
 * What each song tells about the user's taste now, positive and negative apart; every signal
 * fades exponentially with its age.
 * @param {{listens: {song, listenedAt}[], likes: {song, likedAt}[],
 *   events: {song, listenedSec, durationSec, skipped, playedAt}[],
 *   feedback?: {song, kind: "dislike"|"hide", createdAt}[]}} signals
 * @returns {Map<string, {pos: number, neg: number, disliked: boolean}>}
 */
export const songSignals = ({ listens = [], likes = [], events = [], feedback = [] }, now = Date.now()) => {
  const out = new Map();
  const of = (song) => {
    const id = idOf(song);
    if (!out.has(id)) out.set(id, { pos: 0, neg: 0, disliked: false });
    return out.get(id);
  };
  const age = (date) => now - new Date(date);
  for (const l of listens) of(l.song).pos += decay(age(l.listenedAt), LISTEN_HALF_LIFE_DAYS);
  for (const l of likes) of(l.song).pos += LIKE_WEIGHT * decay(age(l.likedAt), LIKE_HALF_LIFE_DAYS);
  for (const e of events) {
    const fresh = decay(age(e.playedAt), LISTEN_HALF_LIFE_DAYS);
    if (e.skipped) {
      of(e.song).neg += SKIP_WEIGHT * fresh;
      continue;
    }
    const share = e.durationSec > 0 ? Math.min(1, e.listenedSec / e.durationSec) : 0;
    if (share >= MIN_PLAYED_SHARE) of(e.song).pos += PLAY_WEIGHT * share * fresh;
  }
  for (const f of feedback) {
    const entry = of(f.song);
    if (f.kind === "dislike") {
      entry.disliked = true;
      entry.neg += DISLIKE_WEIGHT * decay(age(f.createdAt), DISLIKE_HALF_LIFE_DAYS);
    } else if (f.kind === "hide") {
      entry.neg += HIDE_WEIGHT * decay(age(f.createdAt), LISTEN_HALF_LIFE_DAYS);
    }
  }
  return out;
};

/**
 * How much each song speaks for the user's taste now: positive minus negative.
 * @returns {Map<string, number>} song id → weight; negative = more against than for
 */
export const seedWeights = (signals, now = Date.now()) =>
  new Map([...songSignals(signals, now)].map(([id, s]) => [id, s.pos - s.neg]));

/** May the song never get into a mix: disliked, or clearly skipped more than played. */
export const isRejected = (s) => s.disliked || (s.neg >= REJECT_NEGATIVE && s.neg > s.pos);

/**
 * Songs the mixes keep away from: each with the strength (0–1] of its net negative weight.
 * Rejected songs are excluded outright; the rest still push similar songs down.
 * @returns {Map<string, number>}
 */
export const negativeStrengths = (signals) => {
  const out = new Map();
  for (const [id, s] of signals) {
    const net = s.neg - s.pos;
    if (net > 0) out.set(id, Math.min(1, net));
  }
  return out;
};

/**
 * How much each artist is out of favour, 0–1: the share of negative evidence among all its
 * songs' signals, but only once ARTIST_MIN_NEGATIVE_SONGS of its songs lean negative, so one
 * stray skip or one disliked song never touches the artist.
 * @param {Map<string, {pos, neg}>} signals songSignals
 * @param {(id: string) => string[] | undefined} artistsOf
 * @returns {Map<string, number>}
 */
export const artistPenalties = (signals, artistsOf) => {
  const byArtist = new Map();
  for (const [id, s] of signals) {
    for (const artist of artistsOf(id) ?? []) {
      if (!byArtist.has(artist)) byArtist.set(artist, { pos: 0, neg: 0, negSongs: 0 });
      const a = byArtist.get(artist);
      a.pos += s.pos;
      a.neg += s.neg;
      if (s.neg > s.pos) a.negSongs += 1;
    }
  }
  const out = new Map();
  for (const [artist, a] of byArtist) {
    if (a.negSongs >= ARTIST_MIN_NEGATIVE_SONGS) out.set(artist, a.neg / (a.neg + a.pos));
  }
  return out;
};

/**
 * Average-linkage agglomerative clustering on the seeds' vectors; merging stops when no two
 * clusters are at least `linkage` apart. Fine for a few hundred seeds.
 * @param {{song: {vec}, w: number}[]} seeds
 * @returns {{song, w}[][]} clusters, biggest total weight first
 */
export const clusterSeeds = (seeds, { linkage = CLUSTER_LINKAGE } = {}) => {
  const n = seeds.length;
  const sim = seeds.map((a) => seeds.map((b) => dot(a.song.vec, b.song.vec)));
  let clusters = seeds.map((_, i) => [i]);
  // link[i][j]: sum of pairwise similarities between clusters i and j.
  let link = sim.map((row) => [...row]);
  while (clusters.length > 1) {
    let bi = -1;
    let bj = -1;
    let best = -Infinity;
    for (let i = 0; i < clusters.length; i++) {
      for (let j = i + 1; j < clusters.length; j++) {
        const avg = link[i][j] / (clusters[i].length * clusters[j].length);
        if (avg > best) [bi, bj, best] = [i, j, avg];
      }
    }
    if (best < linkage) break;
    const merged = [...clusters[bi], ...clusters[bj]];
    const keep = clusters.map((_, k) => k).filter((k) => k !== bi && k !== bj);
    const nextLink = keep.map((a) => keep.map((b) => link[a][b]));
    const mergedRow = keep.map((k) => link[bi][k] + link[bj][k]);
    nextLink.forEach((row, r) => row.push(mergedRow[r]));
    nextLink.push([...mergedRow, 0]);
    clusters = [...keep.map((k) => clusters[k]), merged];
    link = nextLink;
  }
  const weightOf = (c) => c.reduce((s, i) => s + seeds[i].w, 0);
  return n
    ? clusters.sort((a, b) => weightOf(b) - weightOf(a)).map((c) => c.map((i) => seeds[i]))
    : [];
};

const INSTRUMENTAL = "none";

/**
 * Seeds of one root by sung language: "Russian trap" and "US trap" sound alike to the audio
 * model (centred cosine > 0.4) but are different mixes for a listener. Instrumentals and
 * unknown languages join the root's main language.
 */
export const splitByLanguage = (seeds) => {
  const main = weightedMode(
    seeds.filter((s) => s.song.language && s.song.language !== INSTRUMENTAL),
    (s) => s.song.language,
    (s) => s.w,
  ).value;
  const groups = new Map();
  for (const seed of seeds) {
    const lang = seed.song.language && seed.song.language !== INSTRUMENTAL ? seed.song.language : main;
    if (!groups.has(lang)) groups.set(lang, []);
    groups.get(lang).push(seed);
  }
  return [...groups.values()];
};

/**
 * A cluster in which two or more styles have at least `minSeeds` seeds each is split by style
 * (trap and rage are close in sound, not in vibe); seeds of the smaller styles go to the part
 * they are most similar to on average.
 */
export const splitByStyle = (cluster, minSeeds = MIN_CLUSTER_SEEDS) => {
  const byStyle = new Map();
  for (const seed of cluster) {
    const key = seed.song.style ?? null;
    if (!byStyle.has(key)) byStyle.set(key, []);
    byStyle.get(key).push(seed);
  }
  const big = [...byStyle].filter(([style, list]) => style && list.length >= minSeeds).map(([, list]) => [...list]);
  if (big.length < 2) return [cluster];
  const bigSet = new Set(big.flat());
  for (const seed of cluster) {
    if (bigSet.has(seed)) continue;
    let best = big[0];
    let bestSim = -Infinity;
    for (const part of big) {
      const sim = part.reduce((sum, s) => sum + dot(seed.song.vec, s.song.vec), 0) / part.length;
      if (sim > bestSim) [best, bestSim] = [part, sim];
    }
    best.push(seed);
  }
  return big;
};

/**
 * Daily mix plan: seeds grouped by root and language, each group clustered by sound, clusters
 * with several big styles split by style, clusters of at least MIN_CLUSTER_SEEDS kept, the
 * heaviest MAX_DAILY_MIXES returned.
 * @param {{song: {root, style, language, vec}, w: number}[]} seeds positive weights only
 */
export const planClusters = (
  seeds,
  { minSeeds = MIN_CLUSTER_SEEDS, maxMixes = MAX_DAILY_MIXES, linkage = CLUSTER_LINKAGE } = {},
) => {
  const byRoot = new Map();
  for (const seed of seeds) {
    if (!seed.song.root) continue;
    if (!byRoot.has(seed.song.root)) byRoot.set(seed.song.root, []);
    byRoot.get(seed.song.root).push(seed);
  }
  const clusters = [];
  for (const [root, rootSeeds] of byRoot) {
    for (const group of splitByLanguage(rootSeeds)) {
      if (group.length < minSeeds) continue;
      for (const cluster of clusterSeeds(group, { linkage })) {
        for (const part of splitByStyle(cluster, minSeeds)) {
          if (part.length >= minSeeds) clusters.push({ root, seeds: part });
        }
      }
    }
  }
  const weightOf = (c) => c.seeds.reduce((s, x) => s + x.w, 0);
  return clusters.sort((a, b) => weightOf(b) - weightOf(a)).slice(0, maxMixes);
};

/** A style names the mix when this share of the cluster's weight is in it, else the root does. */
const STYLE_SHARE = 0.5;

/**
 * What to call a cluster: its node (style or root) and its top artists by weight.
 * @param {{song: {root, style, artists: [id]}, w}[]} seeds
 * @returns {{node: string, artistIds: string[]}}
 */
export const clusterName = (seeds, { artists = 2 } = {}) => {
  const style = weightedMode(seeds, (s) => s.song.style, (s) => s.w);
  const root = weightedMode(seeds, (s) => s.song.root, (s) => s.w).value;
  const totals = new Map();
  for (const s of seeds) {
    for (const a of s.song.artists.map(idOf)) totals.set(a, (totals.get(a) || 0) + s.w);
  }
  return {
    node: style.value && style.share >= STYLE_SHARE ? style.value : root,
    artistIds: [...totals].sort((a, b) => b[1] - a[1]).slice(0, artists).map(([id]) => id),
  };
};
