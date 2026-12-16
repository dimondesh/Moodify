// The v2 mix builder (docs/recs/reference.md 2.3): seeds → candidates around the seeds' medoid
// → hard filters → soft corridor → coherence and MMR → order by energy, BPM and key.
// Pure, no DB access: mixBuilder.service.js loads the catalog, mixBuilder.selfcheck.js runs it
// on synthetic vectors.
//
// A catalog song is
//   { id, title, artists: [id], duration, vec (unit, centred MuQ-MuLan), root, style,
//     confident, language, kind, axes: { energy, valence, aggression }, bpm, camelot }
// and a seed is { song, w } (w > 0, how much the seed counts).

export const MIX_SIZE = 30;
/** Fewer songs left after the filters and the coherence pass: no mix. */
export const MIX_MIN_SIZE = 12;
export const MAX_PER_ARTIST = 2;
export const MIN_DURATION_SEC = 90;
/**
 * Centred MuQ-MuLan cosines (2026-12-16, catalog): random pairs median -0.04, same root 0.22,
 * same style 0.37, same artist 0.49. A song whose mean similarity to the rest of the mix is
 * under this is thrown out.
 */
export const COHERENCE_MIN = 0.2;
/** Candidates kept for the coherence pass and MMR. */
const POOL_SIZE = 150;
/** MMR: relevance against similarity to what is already in the mix. */
const MMR_LAMBDA = 0.75;
/** The corridor of an axis: seeds' p10..p90, widened by this (axes are 0..1 percentiles). */
const CORRIDOR_MARGIN = 0.15;
/** The energy head is unreliable in hip-hop (phase 2B): no energy corridor there. */
const NO_ENERGY_CORRIDOR = new Set(["hip-hop"]);
/** Styles with at least this share of the seeds' weight get STYLE_BONUS. */
const STYLE_SHARE = 0.15;
/** About a third of the gap between same-root and same-style pairs in centred cosine. */
const STYLE_BONUS = 0.1;
/**
 * Daily mixes: a known song beats an unknown one of the same artist for the artist's two
 * places; without it the user's favourite artists fill the mix with their other songs.
 */
export const FAMILIAR_BONUS = 0.05;
/** The language filter holds when this share of the seeds with vocals sing in one language. */
const LANGUAGE_SHARE = 0.7;
/** Instrumentals are let in when at least this share of the seeds is instrumental. */
const INSTRUMENTAL_SHARE = 0.2;
const INSTRUMENTAL = "none";
/**
 * Roots that may share a mix. Empty for now: after 0B the complaint was mixing across roots,
 * so a mix keeps to its root until listening says a pair is fine.
 */
export const ROOT_NEIGHBOURS = {};

export const dot = (a, b) => {
  let sum = 0;
  for (let i = 0; i < a.length; i++) sum += a[i] * b[i];
  return sum;
};

const idOf = (value) => String(value?._id ?? value?.id ?? value);
const titleKey = (song) => (song.title || "").trim().toLowerCase();

const quantile = (sorted, p) => sorted[Math.min(sorted.length - 1, Math.floor(p * (sorted.length - 1)))];

/** The value with the most weight, its share of the total weight. */
export const weightedMode = (items, valueOf, weightOf = () => 1) => {
  const totals = new Map();
  let all = 0;
  for (const item of items) {
    const value = valueOf(item);
    const w = weightOf(item);
    all += w;
    if (value == null) continue;
    totals.set(value, (totals.get(value) || 0) + w);
  }
  let best = null;
  let bestW = 0;
  for (const [value, w] of totals) {
    if (w > bestW) [best, bestW] = [value, w];
  }
  return { value: best, share: all ? bestW / all : 0 };
};

/** Index of the seed with the most weighted similarity to the others (not the centroid). */
export const medoidIndex = (seeds) => {
  let best = 0;
  let bestScore = -Infinity;
  seeds.forEach((a, i) => {
    let score = 0;
    seeds.forEach((b, j) => {
      if (i !== j) score += b.w * dot(a.song.vec, b.song.vec);
    });
    if (score > bestScore) [best, bestScore] = [i, score];
  });
  return best;
};

/** What the seeds agree on: root, languages let in, axis corridors. */
export const seedProfile = (seeds) => {
  const weightOf = (s) => s.w;
  const root = weightedMode(seeds, (s) => s.song.root, weightOf).value;

  const vocal = seeds.filter((s) => s.song.language && s.song.language !== INSTRUMENTAL);
  const lang = weightedMode(vocal, (s) => s.song.language, weightOf);
  const instrumental = weightedMode(seeds, (s) => (s.song.language === INSTRUMENTAL ? 1 : null), weightOf);
  const languages =
    lang.value && lang.share >= LANGUAGE_SHARE
      ? new Set([lang.value, ...(instrumental.share >= INSTRUMENTAL_SHARE ? [INSTRUMENTAL] : [])])
      : null;

  const axes = ["valence", "aggression", ...(NO_ENERGY_CORRIDOR.has(root) ? [] : ["energy"])];
  const corridor = {};
  for (const axis of axes) {
    const values = seeds
      .map((s) => s.song.axes?.[axis])
      .filter((v) => typeof v === "number")
      .sort((a, b) => a - b);
    if (values.length < 3) continue;
    corridor[axis] = [quantile(values, 0.1) - CORRIDOR_MARGIN, quantile(values, 0.9) + CORRIDOR_MARGIN];
  }
  const styleWeight = new Map();
  const total = seeds.reduce((sum, s) => sum + s.w, 0) || 1;
  for (const s of seeds) {
    if (s.song.style) styleWeight.set(s.song.style, (styleWeight.get(s.song.style) || 0) + s.w / total);
  }
  const styles = new Set([...styleWeight].filter(([, share]) => share >= STYLE_SHARE).map(([style]) => style));
  return { root, languages, corridor, styles };
};

/** Hard filters: what may never be in the mix whatever the similarity. */
export const passesHardFilters = (song, profile) =>
  Boolean(song.vec) &&
  song.duration >= MIN_DURATION_SEC &&
  (song.kind == null || song.kind === "song") &&
  song.confident &&
  (song.root === profile.root || (ROOT_NEIGHBOURS[profile.root] ?? []).includes(song.root)) &&
  (!profile.languages || profile.languages.has(song.language));

export const inCorridor = (song, corridor) =>
  Object.entries(corridor).every(([axis, [lo, hi]]) => {
    const value = song.axes?.[axis];
    return typeof value !== "number" || (value >= lo && value <= hi);
  });

/**
 * Similarity to the medoid and to the closest seeds (the medoid alone misses a long cluster),
 * plus a bonus for a style the seeds have: the root is shared by the whole catalog of a genre.
 */
export const relevanceOf = (song, medoid, seedVecs, styles) => {
  const sims = seedVecs.map((v) => dot(song.vec, v)).sort((a, b) => b - a);
  const top = sims.slice(0, 3);
  const sound = 0.5 * dot(song.vec, medoid) + 0.5 * (top.reduce((s, x) => s + x, 0) / top.length);
  return sound + (song.style && styles?.has(song.style) ? STYLE_BONUS : 0);
};

/**
 * Phase 6B, repulsion: a candidate loses relevance by its similarity to the songs the user
 * turned against (above REPEL_FROM, where songs stop being merely the same root) and by its
 * artist's penalty. At full strength a near copy of a rejected song (0.8) loses 0.25, about
 * the gap between a same-style and a same-root song.
 */
const REPEL_FROM = 0.3;
const REPEL_SCALE = 0.5;
export const ARTIST_PENALTY = 0.2;

/**
 * @param {{vec, artists?: string[]}} song
 * @param {{negatives?: {vec, w: number}[], artists?: Map<string, number>} | null} dislikes
 *   negatives: songs with their strength 0–1; artists: artist id → penalty 0–1
 */
export const dislikePenaltyOf = (song, dislikes) => {
  if (!dislikes) return 0;
  let repel = 0;
  for (const n of dislikes.negatives ?? []) {
    const p = n.w * (dot(song.vec, n.vec) - REPEL_FROM);
    if (p > repel) repel = p;
  }
  let artist = 0;
  for (const a of song.artists ?? []) artist = Math.max(artist, dislikes.artists?.get(a) ?? 0);
  return REPEL_SCALE * repel + ARTIST_PENALTY * artist;
};

/**
 * Throws out the song least similar to the rest, again and again, until every song's mean
 * similarity to the others is at least `min` or only `floor` songs are left.
 * Returns the songs kept, in the order they came.
 */
export const pruneIncoherent = (songs, { min = COHERENCE_MIN, floor = 0 } = {}) => {
  const n = songs.length;
  const sims = songs.map((a) => songs.map((b) => dot(a.vec, b.vec)));
  const alive = new Set(songs.map((_, i) => i));
  const sumOf = songs.map((_, i) => sims[i].reduce((s, x, j) => (j === i ? s : s + x), 0));
  while (alive.size > Math.max(floor, 2)) {
    let worst = -1;
    let worstMean = Infinity;
    for (const i of alive) {
      const m = sumOf[i] / (alive.size - 1);
      if (m < worstMean) [worst, worstMean] = [i, m];
    }
    if (worstMean >= min) break;
    alive.delete(worst);
    for (const i of alive) sumOf[i] -= sims[i][worst];
  }
  return n ? songs.filter((_, i) => alive.has(i)) : [];
};

/**
 * MMR pick of `size` songs with the artist limit and no song twice (single and album).
 * `familiar`: { has(id), min, max } keeps the share of songs the user knows in a range;
 * `penalty(song)`: subtracted from the relevance (yesterday's songs).
 */
export const mmrSelect = (
  candidates,
  { size = MIX_SIZE, lambda = MMR_LAMBDA, maxPerArtist = MAX_PER_ARTIST, familiar = null, penalty = null } = {},
) => {
  const left = candidates.map((c) => ({
    ...c,
    score:
      c.relevance -
      (penalty ? penalty(c.song) : 0) +
      (familiar?.bonus && familiar.has(c.song.id) ? familiar.bonus : 0),
  }));
  const picked = [];
  const perArtist = new Map();
  const titles = new Set();
  const maxSim = new Map(left.map((c) => [c, -Infinity]));
  let familiarCount = 0;

  const allowed = (c, strict) => {
    const artists = c.song.artists.map(idOf);
    if (artists.some((a) => (perArtist.get(a) || 0) >= maxPerArtist)) return false;
    if (artists.some((a) => titles.has(`${a}:${titleKey(c.song)}`))) return false;
    if (!familiar) return true;
    const known = familiar.has(c.song.id);
    if (known && familiarCount >= familiar.max) return false;
    const slotsLeft = size - picked.length;
    const stillNeeded = familiar.min - familiarCount;
    return known || !strict || stillNeeded < slotsLeft;
  };

  const bestOf = (strict) => {
    let best = null;
    let bestScore = -Infinity;
    for (const c of left) {
      if (!allowed(c, strict)) continue;
      const diversity = picked.length ? maxSim.get(c) : 0;
      const score = lambda * c.score - (1 - lambda) * diversity;
      if (score > bestScore) [best, bestScore] = [c, score];
    }
    return best;
  };

  while (picked.length < size) {
    // Too few known songs left to reach the minimum: fill with unknown ones rather than stop.
    const best = bestOf(true) ?? bestOf(false);
    if (!best) break;
    left.splice(left.indexOf(best), 1);
    picked.push(best);
    if (familiar?.has(best.song.id)) familiarCount += 1;
    for (const a of best.song.artists.map(idOf)) {
      perArtist.set(a, (perArtist.get(a) || 0) + 1);
      titles.add(`${a}:${titleKey(best.song)}`);
    }
    for (const c of left) maxSim.set(c, Math.max(maxSim.get(c), dot(c.song.vec, best.song.vec)));
  }
  return picked;
};

/** Tempo gap as |log ratio|, half and double time count as the same tempo; null if unknown. */
export const tempoGap = (a, b) =>
  a > 0 && b > 0 ? Math.min(...[1, 2, 0.5].map((m) => Math.abs(Math.log(a / (b * m))))) : null;

/** Camelot wheel: same key, one step or the relative major/minor. */
export const camelotMatch = (a, b) => {
  const pa = /^(\d{1,2})([AB])$/i.exec(a ?? "");
  const pb = /^(\d{1,2})([AB])$/i.exec(b ?? "");
  if (!pa || !pb) return "unknown";
  const sameSide = pa[2].toUpperCase() === pb[2].toUpperCase();
  const step = Math.abs(pa[1] - pb[1]);
  if (step === 0) return sameSide ? "same" : "close";
  return sameSide && (step === 1 || step === 11) ? "close" : "clash";
};

const KEY_COST = { same: 0, close: 0.05, unknown: 0.15, clash: 0.3 };

/** How rough the step from `a` to `b` is: energy jump, tempo gap, key clash. */
export const transitionCost = (a, b) => {
  const energy = Math.abs((a.axes?.energy ?? 0.5) - (b.axes?.energy ?? 0.5));
  const gap = tempoGap(a.bpm, b.bpm);
  const tempo = gap == null ? 0.25 : Math.min(1, gap / Math.log(1.3));
  return energy + 0.5 * tempo + KEY_COST[camelotMatch(a.camelot, b.camelot)];
};

/**
 * Greedy chain from `first`: each time the smoothest next song, never the same artist twice
 * in a row while another song is left.
 */
export const orderTransitions = (songs, first = songs[0]) => {
  if (!songs.length) return [];
  const left = songs.filter((s) => s !== first);
  const chain = [first];
  while (left.length) {
    const last = chain.at(-1);
    const lastArtists = new Set(last.artists.map(idOf));
    const fresh = left.filter((s) => !s.artists.some((a) => lastArtists.has(idOf(a))));
    const pool = fresh.length ? fresh : left;
    let best = pool[0];
    let bestCost = Infinity;
    for (const s of pool) {
      const cost = transitionCost(last, s);
      if (cost < bestCost) [best, bestCost] = [s, cost];
    }
    left.splice(left.indexOf(best), 1);
    chain.push(best);
  }
  return chain;
};

/**
 * @param {{song: object, w: number}[]} seeds
 * @param {object[]} catalog
 * @param {object} [options]
 * @param {Set<string>} [options.exclude] ids that may not get in
 * @param {{has(id): boolean, minShare: number, maxShare: number}} [options.familiar] daily mixes only:
 *   share of songs the user knows (likes, history) kept between minShare and maxShare; known
 *   songs get `bonus` (FAMILIAR_BONUS) on their relevance
 * @param {Set<string>} [options.recent] daily mixes only: yesterday's songs, penalised
 * @param {number} [options.recentPenalty]
 * @param {object} [options.dislikes] see dislikePenaltyOf: pushes down what sounds rejected
 * @returns {{songs: object[], profile: object, medoid: object, dropped: object} | null}
 */
export const buildMix = (
  seeds,
  catalog,
  {
    size = MIX_SIZE,
    minSize = MIX_MIN_SIZE,
    exclude = new Set(),
    familiar = null,
    recent = null,
    recentPenalty = 0.15,
    coherenceMin = COHERENCE_MIN,
    maxPerArtist = MAX_PER_ARTIST,
    dislikes = null,
  } = {},
) => {
  const usable = seeds.filter((s) => s.song?.vec && s.w > 0);
  if (!usable.length) return null;
  const profile = seedProfile(usable);
  const medoid = usable[medoidIndex(usable)].song;
  const seedVecs = usable.map((s) => s.song.vec);

  const dropped = { hard: 0, corridor: 0, coherence: 0 };
  const hard = catalog.filter((song) => {
    const ok = !exclude.has(song.id) && passesHardFilters(song, profile);
    if (!ok) dropped.hard += 1;
    return ok;
  });
  let pool = hard.filter((song) => inCorridor(song, profile.corridor));
  dropped.corridor = hard.length - pool.length;
  // A corridor that leaves too little is too narrow for these seeds: drop it, keep the rest.
  if (pool.length < size * 2) pool = hard;

  const scored = pool
    .map((song) => ({
      song,
      relevance: relevanceOf(song, medoid.vec, seedVecs, profile.styles) - dislikePenaltyOf(song, dislikes),
    }))
    .sort((a, b) => b.relevance - a.relevance);
  // With many seeds every candidate is close to one of them, so the seeds themselves rank
  // anywhere: known songs that passed the filters always reach the coherence pass and MMR.
  const ranked = [
    ...scored.slice(0, POOL_SIZE),
    ...(familiar ? scored.slice(POOL_SIZE).filter((c) => familiar.has(c.song.id)) : []),
  ];

  const coherent = new Set(
    pruneIncoherent(ranked.map((c) => c.song), { min: coherenceMin, floor: size }),
  );
  const candidates = ranked.filter((c) => coherent.has(c.song));

  const picked = mmrSelect(candidates, {
    size,
    maxPerArtist,
    familiar: familiar && {
      has: (id) => familiar.has(id),
      min: Math.round(size * familiar.minShare),
      max: Math.round(size * familiar.maxShare),
      bonus: familiar.bonus ?? FAMILIAR_BONUS,
    },
    penalty: recent ? (song) => (recent.has(song.id) ? recentPenalty : 0) : null,
  });
  const kept = pruneIncoherent(picked.map((c) => c.song), { min: coherenceMin });
  dropped.coherence = ranked.length - candidates.length + picked.length - kept.length;
  if (kept.length < minSize) return null;

  // Start from the most relevant song the user knows, so the mix opens on familiar ground.
  const relevance = new Map(picked.map((c) => [c.song, c.relevance]));
  const byRelevance = [...kept].sort((a, b) => relevance.get(b) - relevance.get(a));
  const first = (familiar && byRelevance.find((s) => familiar.has(s.id))) || byRelevance[0];
  return { songs: orderTransitions(kept, first), profile, medoid, dropped };
};
