// Recommendation metrics (recsEval.js). Pure, no DB access.

export const mean = (values) =>
  values.length ? values.reduce((sum, v) => sum + v, 0) / values.length : null;

export const normalize = (vector) => {
  const norm = Math.hypot(...vector);
  return norm ? Float32Array.from(vector, (v) => v / norm) : null;
};

const dot = (a, b) => {
  let sum = 0;
  for (let i = 0; i < a.length; i++) sum += a[i] * b[i];
  return sum;
};

/** Most common non-null value; ties go to the one met first. */
export const dominant = (values) => {
  const counts = new Map();
  for (const v of values) if (v != null) counts.set(v, (counts.get(v) || 0) + 1);
  let best = { value: null, count: 0 };
  for (const [value, count] of counts) if (count > best.count) best = { value, count };
  return best;
};

/**
 * Share of right answers; pairs without a true label are skipped, a missing prediction is
 * a miss. `weight` corrects a stratified sample back to the catalog.
 * @param {{expected: string | null, predicted: string | null, weight?: number}[]} pairs
 */
export const accuracy = (pairs) => {
  const known = pairs.filter((p) => p.expected != null);
  const total = known.reduce((sum, p) => sum + (p.weight ?? 1), 0);
  const right = known
    .filter((p) => p.predicted === p.expected)
    .reduce((sum, p) => sum + (p.weight ?? 1), 0);
  return { value: total ? right / total : null, n: known.length };
};

/** @param {{expected: boolean | null, predicted: boolean}[]} pairs */
export const precisionRecall = (pairs) => {
  const known = pairs.filter((p) => p.expected != null);
  const hits = known.filter((p) => p.expected && p.predicted).length;
  const predicted = known.filter((p) => p.predicted).length;
  const expected = known.filter((p) => p.expected).length;
  return {
    precision: predicted ? hits / predicted : null,
    recall: expected ? hits / expected : null,
    positives: expected,
  };
};

/**
 * One root per song for judging mixes: the hand label, else the root most of the artist's
 * songs have (old tags jump between songs of one artist), else the song's own old tag.
 * @param {{id: string, artistIds: string[], legacyRoot: string | null}[]} songs
 * @param {Map<string, string>} goldenRoots
 */
export const referenceRoots = (
  songs,
  goldenRoots = new Map(),
  { minSongs = 5, minShare = 0.7 } = {},
) => {
  const byArtist = new Map();
  for (const { artistIds, legacyRoot } of songs) {
    const main = artistIds[0];
    byArtist.set(main, [...(byArtist.get(main) || []), legacyRoot]);
  }
  const artistRoot = new Map();
  for (const [artist, roots] of byArtist) {
    const { value, count } = dominant(roots);
    if (roots.length >= minSongs && count / roots.length >= minShare) artistRoot.set(artist, value);
  }
  return new Map(
    songs.map((s) => [
      s.id,
      goldenRoots.get(s.id) ?? artistRoot.get(s.artistIds[0]) ?? s.legacyRoot,
    ]),
  );
};

/**
 * Root most of the k nearest songs have. Songs of the same artist are left out: they sound
 * alike and share the label, so they would hide how well the vectors tell genres apart.
 * @param {{id: string, artistIds: string[], vector: Float32Array}} song
 */
export const knnRoot = (song, catalog, roots, { k = 10, skipSameArtist = true } = {}) => {
  const own = new Set(song.artistIds);
  const nearest = catalog
    .filter((s) => s.id !== song.id && !(skipSameArtist && s.artistIds.some((a) => own.has(a))))
    .map((s) => ({ id: s.id, similarity: dot(song.vector, s.vector) }))
    .sort((a, b) => b.similarity - a.similarity)
    .slice(0, k);
  return dominant(nearest.map((s) => roots.get(s.id))).value;
};

/** Mean cosine over all pairs; null for fewer than two vectors. Vectors are normalized. */
export const coherence = (vectors) => {
  const known = vectors.filter(Boolean);
  const pairs = [];
  for (let i = 0; i < known.length; i++) {
    for (let j = i + 1; j < known.length; j++) pairs.push(dot(known[i], known[j]));
  }
  return mean(pairs);
};

/**
 * @param {{id: string, root: string | null, vector: Float32Array, isSkit: boolean}[]} songs
 */
export const mixMetrics = (songs) => {
  const { value: root, count } = dominant(songs.map((s) => s.root));
  const rooted = songs.filter((s) => s.root != null);
  return {
    size: songs.length,
    root,
    coherence: coherence(songs.map((s) => s.vector)),
    outlierShare: rooted.length ? 1 - count / rooted.length : null,
    outliers: rooted.filter((s) => s.root !== root).map((s) => s.id),
    skits: songs.filter((s) => s.isSkit).length,
  };
};

/** A mix is clean when at least 90% of its songs have the same root. */
export const CLEAN_MIX_MAX_OUTLIERS = 0.1;

/** @param {ReturnType<typeof mixMetrics>[]} mixes */
export const summarizeMixes = (mixes) => {
  const judged = mixes.filter((m) => m.outlierShare != null);
  return {
    mixes: mixes.length,
    meanSize: mean(mixes.map((m) => m.size)),
    coherence: mean(mixes.map((m) => m.coherence).filter((v) => v != null)),
    outlierShare: mean(judged.map((m) => m.outlierShare)),
    cleanShare: judged.length
      ? judged.filter((m) => m.outlierShare <= CLEAN_MIX_MAX_OUTLIERS + 1e-9).length / judged.length
      : null,
    skits: mixes.reduce((sum, m) => sum + m.skits, 0),
  };
};
