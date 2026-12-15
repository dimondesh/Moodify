// Genre of a song by consensus of its sources (docs/recs/reference.md, 2.1): the song's audio,
// the artist's and album's priors, the audio of the artist's other songs and, weakly, the old
// tags. The audio vetoes roots it doesn't hear at all; the artist prior weighs more for the style.
// Pure, no I/O. Tuned by scripts/jobs/retagSongs.js on the golden set.

/**
 * Weights per source; the same source can count differently for the root and for the style.
 * Tuned on golden folds 0–4 by retagSongs.js --eval (docs/recs-eval/2026-12-15-phase3b.md,
 * phase3/fusion-params.json); keep them equal.
 */
export const DEFAULT_PARAMS = {
  root: { audio: 1, artist: 2, album: 0.5, artistAudio: 0, oldTags: 0 },
  style: { audio: 0.5, artist: 1, album: 0, artistAudio: 1, oldTags: 0 },
  /** A root the song's audio gives less than this is never chosen (golden: 1 true root of 250 lost). */
  veto: 0.01,
  /** Roots defined by use, not by sound: the audio can't veto them. */
  vetoExempt: ["soundtrack"],
  /** An artist prior at least this sure of a root is not vetoed (above 1: always vetoed). */
  vetoOverride: 0.66,
  /** Below it the root is not stored. */
  rootMin: 0.272,
  /** Below it the style is not stored. */
  styleMin: 0.009,
  /** Below it the root or the style goes to the LLM arbiter. */
  disputeRoot: 0.5,
  disputeStyle: 0,
  /** Roots offered to the arbiter, with all their styles. */
  candidateRoots: 3,
  /** Confidence of an answer of the arbiter that is one of the candidates. */
  arbiterConfidence: 0.272,
};

export const SOURCES = ["audio", "artist", "album", "artistAudio", "oldTags"];
export const UNKNOWN = "unknown";

const round = (value) => Math.round(value * 1000) / 1000;

/**
 * One source as masses on roots and on styles. A root's mass includes its styles.
 * @param {"probabilities" | "prior" | "labels"} kind
 *   probabilities: SongFeatures-like {nodes: [{slug, p}], roots: [{slug, p}]}
 *   prior: Artist/Album.genreNodes [{slug, confidence}] (a root's confidence already includes its styles)
 *   labels: Song.genreNodes from old tags, [style, root] or [root]
 * @returns {Map<string, number>} slug → mass, roots and styles together
 */
export const sourceMasses = (kind, value, bySlug) => {
  const masses = new Map();
  if (!value) return masses;
  if (kind === "probabilities") {
    for (const { slug, p } of value.roots ?? []) if (bySlug.has(slug)) masses.set(slug, p);
    for (const { slug, p } of value.nodes ?? []) {
      if (bySlug.get(slug)?.parent) masses.set(slug, p);
    }
  } else if (kind === "prior") {
    for (const { slug, confidence } of value) if (bySlug.has(slug)) masses.set(slug, confidence);
  } else {
    for (const slug of value) if (bySlug.has(slug)) masses.set(slug, 1);
  }
  return masses;
};

/** Mean of several songs' audio, for the artist's other songs. */
export const meanProbabilities = (list) => {
  const sum = (key) => {
    const total = new Map();
    for (const item of list) {
      for (const { slug, p } of item[key] ?? []) total.set(slug, (total.get(slug) ?? 0) + p);
    }
    return [...total].map(([slug, p]) => ({ slug, p: p / list.length }));
  };
  return list.length ? { nodes: sum("nodes"), roots: sum("roots") } : null;
};

/**
 * @param {Record<string, Map<string, number>>} sources name → masses (see sourceMasses); missing or
 *   empty means the source doesn't know, and then it doesn't count at all
 * @returns {{
 *   root: string | null, rootConfidence: number, style: string | null, styleConfidence: number,
 *   bestRoot: string | null, bestStyle: string | null, vetoed: string[],
 *   disputed: boolean, candidates: string[], scores: Record<string, number>
 * }}
 */
export const fuseGenre = (sources, bySlug, params = DEFAULT_PARAMS) => {
  const isRoot = (slug) => !bySlug.get(slug).parent;
  const present = SOURCES.filter((name) => sources[name]?.size);
  const audio = sources.audio;
  const vetoed = new Set();
  if (audio?.size) {
    for (const [slug, node] of bySlug) {
      if (
        !node.parent &&
        (audio.get(slug) ?? 0) < params.veto &&
        !params.vetoExempt.includes(slug) &&
        (sources.artist?.get(slug) ?? 0) < params.vetoOverride
      ) {
        vetoed.add(slug);
      }
    }
  }

  // Roots: weighted sum of masses over the sources that know something.
  const rootScore = new Map();
  let total = 0;
  for (const name of present) {
    const weight = params.root[name] ?? 0;
    const rootMass = [...sources[name]].filter(([slug]) => isRoot(slug));
    if (!weight || !rootMass.length) continue;
    total += weight;
    for (const [slug, mass] of rootMass) {
      if (!vetoed.has(slug)) rootScore.set(slug, (rootScore.get(slug) ?? 0) + weight * mass);
    }
  }
  const roots = [...rootScore]
    .map(([slug, score]) => ({ slug, confidence: total ? score / total : 0 }))
    .sort((a, b) => b.confidence - a.confidence || a.slug.localeCompare(b.slug));
  const best = roots[0] ?? null;

  // Styles of the best root: each source's share of that root that names the style.
  let bestStyle = null;
  let styleConfidence = 0;
  if (best) {
    let support = 0;
    const styleScore = new Map();
    for (const name of present) {
      const weight = params.style[name] ?? 0;
      const rootMass = sources[name].get(best.slug) ?? 0;
      if (!weight || !rootMass) continue;
      support += weight * rootMass;
      for (const [slug, mass] of sources[name]) {
        if (bySlug.get(slug).parent === best.slug) {
          styleScore.set(slug, (styleScore.get(slug) ?? 0) + weight * Math.min(mass, rootMass));
        }
      }
    }
    const top = [...styleScore].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0];
    if (top && support) [bestStyle, styleConfidence] = [top[0], top[1] / support];
  }

  const rootConfidence = best?.confidence ?? 0;
  const root = rootConfidence >= params.rootMin ? best.slug : null;
  const style = root && styleConfidence >= params.styleMin ? bestStyle : null;
  const candidateRoots = roots.slice(0, params.candidateRoots).map((r) => r.slug);
  return {
    root,
    rootConfidence: round(rootConfidence),
    style,
    styleConfidence: round(root ? styleConfidence : 0),
    bestRoot: best?.slug ?? null,
    bestStyle,
    vetoed: [...vetoed],
    disputed:
      !!best && (rootConfidence < params.disputeRoot || styleConfidence < params.disputeStyle),
    candidates: candidateRoots.flatMap((r) => [
      r,
      ...[...bySlug].filter(([, n]) => n.parent === r).map(([slug]) => slug),
    ]),
    scores: Object.fromEntries(roots.map((r) => [r.slug, round(r.confidence)])),
  };
};

/**
 * The arbiter's answer on a disputed song. It may only pick a candidate; anything else counts
 * as unknown. Unknown leaves the root only if the fusion was sure of it, and no style.
 * @param {string | null | undefined} answer node slug or "unknown"
 */
export const applyArbiter = (fused, answer, bySlug, params = DEFAULT_PARAMS) => {
  if (!fused.disputed) return fused;
  const picked = answer && answer !== UNKNOWN && fused.candidates.includes(answer) ? answer : null;
  if (!picked) {
    // Not even the arbiter could tell: a style that was in dispute is not kept.
    const keepStyle = fused.styleConfidence >= params.disputeStyle;
    return {
      ...fused,
      style: keepStyle ? fused.style : null,
      styleConfidence: keepStyle ? fused.styleConfidence : 0,
      arbiter: UNKNOWN,
    };
  }
  const parent = bySlug.get(picked).parent;
  const root = parent ?? picked;
  const sameRoot = root === fused.root;
  return {
    ...fused,
    root,
    rootConfidence: sameRoot
      ? Math.max(fused.rootConfidence, params.arbiterConfidence)
      : params.arbiterConfidence,
    style: parent ? picked : sameRoot && fused.styleConfidence >= params.disputeStyle ? fused.style : null,
    styleConfidence: parent
      ? params.arbiterConfidence
      : sameRoot && fused.styleConfidence >= params.disputeStyle
        ? fused.styleConfidence
        : 0,
    arbiter: picked,
  };
};

/** Song.genreNodes-style list: [style, root], [root] or []. */
export const fusedNodes = (fused) =>
  fused.root ? (fused.style ? [fused.style, fused.root] : [fused.root]) : [];
