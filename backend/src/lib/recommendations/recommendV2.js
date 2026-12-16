// The other recommendation surfaces on top of the mix builder (docs/recs/phase-4.md, 4B):
// global genre and context mixes, Discover Weekly, and the ranking behind Quick Picks, Vibe
// Match and Smart Shuffle. Pure; the catalog and seeds are as in mixBuilder.js.
import {
  buildMix,
  dislikePenaltyOf,
  dot,
  inCorridor,
  medoidIndex,
  MIN_DURATION_SEC,
  MIX_SIZE,
  passesHardFilters,
  relevanceOf,
  seedProfile,
} from "./mixBuilder.js";
import { planClusters } from "./tasteClusters.js";

/** Songs nearest the centre of a node or context that stand for it. */
const PROTOTYPE_SEEDS = 100;
/** Global mixes of a big pool draw from this share of it, a different one every day. */
const ROTATION_SHARE = 0.7;
const ROTATION_MIN_POOL = MIX_SIZE * 3;
/** A root with less of the seeds' weight than this does not speak in a ranking. */
const MIN_ROOT_SHARE = 0.15;
/** Seeds compared with every candidate (the medoid is quadratic in them). */
const MAX_RANK_SEEDS = 100;
/** A corridor that leaves fewer candidates than this is dropped. */
const MIN_CORRIDOR_POOL = 40;
const DISCOVER_MIN_PART = 5;
const MAX_PER_ARTIST = 2;

const titleKeys = (song) => song.artists.map((a) => `${a}:${(song.title || "").trim().toLowerCase()}`);

/** May the song stand in a generated mix at all. */
export const isMixable = (song) =>
  Boolean(song.vec) &&
  song.duration >= MIN_DURATION_SEC &&
  (song.kind == null || song.kind === "song") &&
  song.confident;

/** FNV-1a: a stable order that changes with `salt`. */
const hash = (text) => {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  return h >>> 0;
};

export const rotate = (pool, salt) => {
  if (pool.length <= ROTATION_MIN_POOL) return pool;
  return [...pool]
    .sort((a, b) => hash(`${salt}:${a.id}`) - hash(`${salt}:${b.id}`))
    .slice(0, Math.max(ROTATION_MIN_POOL, Math.round(pool.length * ROTATION_SHARE)));
};

export const prototypeSeeds = (pool, count = PROTOTYPE_SEEDS) => {
  if (!pool.length) return [];
  const centre = new Float64Array(pool[0].vec.length);
  for (const song of pool) for (let i = 0; i < centre.length; i++) centre[i] += song.vec[i];
  return pool
    .map((song) => ({ song, sim: dot(song.vec, centre) }))
    .sort((a, b) => b.sim - a.sim)
    .slice(0, count)
    .map(({ song }) => ({ song, w: 1 }));
};

/**
 * The mix of a genre node (root or style). No novelty: everyone gets the same one.
 * @param {{slug: string, minTracks?: number}} node
 * @param {string} [day] rotates a big pool, the prototype stays
 */
export const planGenreMix = (node, catalog, { day = "" } = {}) => {
  const pool = catalog.filter((s) => (s.root === node.slug || s.style === node.slug) && isMixable(s));
  if (pool.length < (node.minTracks ?? 25)) return null;
  const seeds = prototypeSeeds(pool);
  const songs = rotate(pool, `${node.slug}:${day}`);
  // A style held by a few artists (rage) cannot fill a mix at two songs each: one more, only then.
  return buildMix(seeds, songs) ?? buildMix(seeds, songs, { maxPerArtist: MAX_PER_ARTIST + 1 });
};

const within = (value, [lo, hi]) => typeof value === "number" && value >= lo && value <= hi;

/** A MoodContext rule: axis ranges, then roots / styles (either is enough) and vocals. */
export const fitsContext = (song, context) => {
  const { roots, styles, excludeRoots, excludeStyles, instrumentalOnly, vocalOnly } = context.filters ?? {};
  if (Object.entries(context.axes ?? {}).some(([axis, range]) => !within(song.axes?.[axis], range))) return false;
  if (excludeRoots?.includes(song.root) || excludeStyles?.includes(song.style)) return false;
  if ((roots || styles) && !roots?.includes(song.root) && !styles?.includes(song.style)) return false;
  if (instrumentalOnly && song.language !== "none") return false;
  if (vocalOnly && (!song.language || song.language === "none")) return false;
  return true;
};

/**
 * The mix of a context. It may span roots, so the builder sees the context as the one root;
 * the coherence pass is what keeps the sound together.
 */
export const planContextMix = (context, catalog, { day = "" } = {}) => {
  const pool = catalog
    .filter((s) => isMixable(s) && fitsContext(s, context))
    .map((s) => ({ ...s, root: context.slug }));
  if (pool.length < MIX_SIZE) return null;
  const mix = buildMix(prototypeSeeds(pool), rotate(pool, `${context.slug}:${day}`));
  if (!mix) return null;
  const byId = new Map(catalog.map((s) => [s.id, s]));
  return { ...mix, songs: mix.songs.map((s) => byId.get(s.id)) };
};

/** Seeds by root, heaviest first; roots under MIN_ROOT_SHARE are left out (not the heaviest). */
export const rootGroups = (seeds) => {
  const groups = new Map();
  let total = 0;
  for (const seed of seeds) {
    if (!seed.song?.vec || !seed.song.root || !(seed.w > 0)) continue;
    if (!groups.has(seed.song.root)) groups.set(seed.song.root, { root: seed.song.root, w: 0, seeds: [] });
    const group = groups.get(seed.song.root);
    group.seeds.push(seed);
    group.w += seed.w;
    total += seed.w;
  }
  return [...groups.values()]
    .sort((a, b) => b.w - a.w)
    .filter((g, i) => i === 0 || g.w / total >= MIN_ROOT_SHARE)
    .map((g) => ({ ...g, share: g.w / total }));
};

/**
 * Every catalog song that passes the hard filters of one of the seeds' roots, with its
 * closeness to that root's seeds, best first. The seeds themselves are left out.
 * @returns {{song, relevance: number, root: string}[]}
 */
export const rankByVibe = (seeds, catalog, { exclude = new Set(), dislikes = null } = {}) => {
  const seedIds = new Set(seeds.map((s) => s.song.id));
  const seedTitles = new Set(seeds.flatMap((s) => titleKeys(s.song)));
  const ranked = [];
  for (const group of rootGroups(seeds)) {
    const top = [...group.seeds].sort((a, b) => b.w - a.w).slice(0, MAX_RANK_SEEDS);
    const profile = seedProfile(top);
    const medoid = top[medoidIndex(top)].song;
    const vecs = top.map((s) => s.song.vec);
    const hard = catalog.filter(
      (s) =>
        !exclude.has(s.id) &&
        !seedIds.has(s.id) &&
        passesHardFilters(s, profile) &&
        !titleKeys(s).some((key) => seedTitles.has(key)),
    );
    const narrow = hard.filter((s) => inCorridor(s, profile.corridor));
    for (const song of narrow.length >= MIN_CORRIDOR_POOL ? narrow : hard) {
      const relevance = relevanceOf(song, medoid.vec, vecs, profile.styles) - dislikePenaltyOf(song, dislikes);
      ranked.push({ song, relevance, root: group.root });
    }
  }
  return ranked.sort((a, b) => b.relevance - a.relevance);
};

/** Top `limit` of a ranking with each root getting its share of the places. */
export const pickByShare = (ranked, groups, { limit, maxPerArtist = MAX_PER_ARTIST } = {}) => {
  const picked = [];
  const taken = new Set();
  const titles = new Set();
  const perArtist = new Map();
  const take = (items, count) => {
    for (const item of items) {
      if (count <= 0 || picked.length >= limit) return;
      const { song } = item;
      if (taken.has(song.id) || titleKeys(song).some((key) => titles.has(key))) continue;
      if (song.artists.some((a) => (perArtist.get(a) || 0) >= maxPerArtist)) continue;
      picked.push(item);
      taken.add(song.id);
      titleKeys(song).forEach((key) => titles.add(key));
      song.artists.forEach((a) => perArtist.set(a, (perArtist.get(a) || 0) + 1));
      count -= 1;
    }
  };
  const shown = groups.reduce((sum, g) => sum + g.share, 0) || 1;
  for (const group of groups) {
    take(ranked.filter((r) => r.root === group.root), Math.round((limit * group.share) / shown));
  }
  take(ranked, limit - picked.length);
  return picked;
};

/**
 * Discover Weekly: only songs the user does not know, built around each taste cluster (or
 * each root when there is too little history for clusters), as many as the cluster weighs.
 * @param {{song, w}[]} seeds
 * @param {Set<string>} known ids from likes, history and rejections
 * @param {object} [dislikes] see dislikePenaltyOf
 */
export const planDiscover = (seeds, catalog, { known, size = MIX_SIZE, dislikes = null } = {}) => {
  const clusters = planClusters(seeds);
  const groups = clusters.length ? clusters : rootGroups(seeds);
  const weightOf = (g) => g.seeds.reduce((sum, s) => sum + s.w, 0);
  const total = groups.reduce((sum, g) => sum + weightOf(g), 0);
  const used = new Set(known);
  const perArtist = new Map();
  const songs = [];
  for (const group of groups) {
    const part = Math.max(DISCOVER_MIN_PART, Math.round((size * weightOf(group)) / total));
    const free = catalog.filter((s) => !s.artists.some((a) => (perArtist.get(a) || 0) >= MAX_PER_ARTIST));
    const mix = buildMix(group.seeds, free, { size: part, minSize: 1, exclude: used, dislikes });
    if (!mix) continue;
    for (const song of mix.songs.slice(0, size - songs.length)) {
      // The builder counted this cluster only; an artist may be in an earlier one.
      if (song.artists.some((a) => (perArtist.get(a) || 0) >= MAX_PER_ARTIST)) continue;
      songs.push(song);
      used.add(song.id);
      song.artists.forEach((a) => perArtist.set(a, (perArtist.get(a) || 0) + 1));
    }
  }
  return songs;
};
