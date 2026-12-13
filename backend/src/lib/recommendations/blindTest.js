// Comparing candidate audio models (phase 2): the song pool, neighbour search, kNN accuracy
// and the blind listening set. Pure, no DB access.
import { cosineSimilarity } from "./cosineSimilarity.js";

const shuffle = (items, random) => {
  const result = [...items];
  for (let i = result.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [result[i], result[j]] = [result[j], result[i]];
  }
  return result;
};

const sharesArtist = (a, b) => a.artistIds.some((id) => b.artistIds.includes(id));

/** `size` songs, every root in proportion to its size, a few songs per artist at most. */
export const samplePool = (songs, { size, maxPerArtist = 8, random = Math.random }) => {
  const byRoot = new Map();
  for (const song of shuffle(songs, random)) {
    byRoot.set(song.root, [...(byRoot.get(song.root) || []), song]);
  }
  const perArtist = new Map();
  const picked = [];
  let songsLeft = songs.length;
  // Small roots first: what they can't fill goes to the bigger ones.
  for (const group of [...byRoot.values()].sort((a, b) => a.length - b.length)) {
    const quota = Math.round(((size - picked.length) * group.length) / songsLeft);
    songsLeft -= group.length;
    let taken = 0;
    for (const song of group) {
      if (taken >= quota) break;
      if (song.artistIds.some((id) => (perArtist.get(id) || 0) >= maxPerArtist)) continue;
      song.artistIds.forEach((id) => perArtist.set(id, (perArtist.get(id) || 0) + 1));
      picked.push(song);
      taken++;
    }
  }
  return picked;
};

/**
 * Subtracts the mean vector: without it the cosines of high-dimensional models all stick together.
 * @param {Map<string, number[]>} vectors
 */
export const centerVectors = (vectors) => {
  const all = [...vectors.values()];
  const mean = all[0].map((_, i) => all.reduce((sum, v) => sum + v[i], 0) / all.length);
  return new Map([...vectors].map(([id, v]) => [id, v.map((x, i) => x - mean[i])]));
};

const bySimilarity = (source, candidates, vectors) =>
  candidates
    .map((song) => ({ song, similarity: cosineSimilarity(vectors.get(source.id), vectors.get(song.id)) }))
    .sort((a, b) => b.similarity - a.similarity)
    .map(({ song }) => song);

/**
 * Share of queries whose `field` (root or style) wins the vote of their k nearest neighbours.
 * Songs of the query's own artist don't vote.
 */
export const knnAccuracy = (queries, neighbours, vectors, field, k = 10) => {
  let total = 0;
  let correct = 0;
  for (const query of queries) {
    if (!query[field]) continue;
    const near = bySimilarity(
      query,
      neighbours.filter((s) => s.id !== query.id && s[field] && !sharesArtist(s, query)),
      vectors,
    ).slice(0, k);
    const votes = new Map();
    near.forEach((song, rank) => {
      // The nearer neighbour breaks a tie.
      votes.set(song[field], (votes.get(song[field]) || 0) + 1 + (k - rank) / (k * k * 2));
    });
    const [winner] = [...votes].sort((a, b) => b[1] - a[1])[0] ?? [];
    total++;
    if (winner === query[field]) correct++;
  }
  return { total, accuracy: total ? correct / total : null };
};

/**
 * What a mix would get: the nearest songs of the same root, none by the source's artists,
 * one per artist, nothing shorter than a mix takes.
 */
export const nearestForListening = (source, pool, vectors, { count = 5, minDuration = 90 } = {}) => {
  const candidates = pool.filter(
    (song) =>
      song.id !== source.id &&
      song.root === source.root &&
      song.duration >= minDuration &&
      !sharesArtist(song, source),
  );
  const picked = [];
  const taken = new Set();
  for (const song of bySimilarity(source, candidates, vectors)) {
    if (picked.length >= count) break;
    if (song.artistIds.some((id) => taken.has(id))) continue;
    picked.push(song);
    song.artistIds.forEach((id) => taken.add(id));
  }
  return picked;
};

/**
 * Control songs first, then random golden ones: hip-hop is half of them (the complaint is
 * mostly about it), the rest come one per root.
 */
export const pickSources = (pool, { count = 18, minRootSize = 25, random = Math.random } = {}) => {
  const rootSize = new Map();
  pool.forEach((s) => rootSize.set(s.root, (rootSize.get(s.root) || 0) + 1));
  const eligible = (s) => s.root && s.duration >= 90 && rootSize.get(s.root) >= minRootSize;

  const sources = pool.filter((s) => s.control && eligible(s));
  const artists = new Set(sources.flatMap((s) => s.artistIds));
  const rest = shuffle(
    pool.filter((s) => s.golden && !s.control && eligible(s)),
    random,
  );
  const take = (song) => {
    if (sources.length >= count || !song || song.artistIds.some((id) => artists.has(id))) return false;
    sources.push(song);
    song.artistIds.forEach((id) => artists.add(id));
    return true;
  };

  const roots = new Set(sources.map((s) => s.root));
  for (const song of rest) {
    if (song.root !== "hip-hop" && !roots.has(song.root) && take(song)) roots.add(song.root);
  }
  for (const song of rest) {
    if (sources.filter((s) => s.root === "hip-hop").length >= count / 2) break;
    if (song.root === "hip-hop") take(song);
  }
  rest.forEach(take);
  return sources;
};

/**
 * For every source, one set of neighbours per model in a random order.
 * `items` goes to the listener and names no model; `key` says whose set is which.
 * @param {Record<string, Map<string, number[]>>} models
 */
export const buildBlindSet = (sources, pool, models, { random = Math.random } = {}) => {
  const items = [];
  const key = {};
  for (const source of shuffle(sources, random)) {
    const order = shuffle(Object.keys(models), random);
    key[source.id] = order;
    items.push({
      source,
      sets: order.map((name) => nearestForListening(source, pool, models[name])),
    });
  }
  return { items, key };
};
