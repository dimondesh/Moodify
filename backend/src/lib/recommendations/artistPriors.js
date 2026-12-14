// Genre priors of artists and albums: matching our names to MusicBrainz and merging what
// MusicBrainz and the two Gemini models say into nodes of the genre tree. Pure, no I/O.

export const UNKNOWN = "unknown";
/** Both Gemini models and MusicBrainz: a node all three agree on gets confidence 1. */
const SOURCE_COUNT = 3;
const MIN_CONFIDENCE = 0.15;
const MAX_NODES = 6;
/** A MusicBrainz artist found by name alone may be a namesake. */
const UNCONFIRMED_WEIGHT = 0.5;

export const plainName = (name) => {
  const lower = String(name ?? "").toLowerCase();
  const stripped = lower
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .replace(/[^\p{L}\p{N}\p{S}]/gu, "");
  return stripped || lower.trim();
};

/** "Album (Deluxe Edition)" and "Album" are one release group. */
export const plainTitle = (title) =>
  plainName(String(title ?? "").replace(/(\s*[([][^()[\]]*[)\]])+\s*$/u, "") || title);

/** The release group with our title, credited to one of the album's artists. */
export const matchReleaseGroup = (groups, title, artistNames) => {
  const ours = new Set(artistNames.map(plainName));
  return (
    (groups ?? []).find(
      (g) =>
        plainTitle(g.title) === plainTitle(title) &&
        (g["artist-credit"] ?? []).some(
          (c) => ours.has(plainName(c.name)) || ours.has(plainName(c.artist?.name)),
        ),
    ) ?? null
  );
};

/**
 * @param {object[]} candidates MusicBrainz artist search results
 * @param {Set<string>} albumMbids artist ids credited on our albums in MusicBrainz
 * @returns {{artist: object, confirmed: boolean} | null} null when unknown or ambiguous
 */
export const matchArtist = (candidates, name, albumMbids) => {
  const wanted = plainName(name);
  const exact = (candidates ?? []).filter((a) =>
    [a.name, ...(a.aliases ?? []).map((x) => x.name)].some((n) => plainName(n) === wanted),
  );
  const confirmed = exact.find((a) => albumMbids.has(a.id));
  if (confirmed) return { artist: confirmed, confirmed: true };
  return exact.length === 1 ? { artist: exact[0], confirmed: false } : null;
};

/** Weights that sum to 1, one entry per node. */
const distribution = (entries) => {
  const bySlug = new Map();
  for (const { slug, weight } of entries) {
    if (weight > 0) bySlug.set(slug, (bySlug.get(slug) ?? 0) + weight);
  }
  const total = [...bySlug.values()].reduce((a, b) => a + b, 0);
  return new Map([...bySlug].map(([slug, w]) => [slug, w / total]));
};

/**
 * @param {{name: string, count: number}[]} tags MusicBrainz tags
 * @param {(name: string) => string | null} toNode
 */
export const tagDistribution = (tags, toNode) =>
  distribution(
    (tags ?? [])
      .map((t) => ({ slug: toNode(t.name), weight: t.count }))
      .filter((e) => e.slug),
  );

/** @param {{nodes: {slug: string, weight: number}[]} | undefined} answer */
export const answerDistribution = (answer, bySlug) =>
  distribution((answer?.nodes ?? []).filter((n) => bySlug.has(n.slug)));

/**
 * A root's confidence includes its styles.
 * @param {{name: string, weights: Map<string, number>, strength?: number}[]} sources
 * @returns {{slug: string, confidence: number, sources: string[]}[]} most confident first
 */
export const combinePriors = (sources, bySlug) => {
  const nodes = new Map();
  for (const { name, weights, strength = 1 } of sources) {
    for (const [slug, weight] of weights) {
      const parent = bySlug.get(slug).parent;
      for (const target of parent ? [slug, parent] : [slug]) {
        const node = nodes.get(target) ?? { total: 0, sources: new Set() };
        node.total += weight * strength;
        node.sources.add(name);
        nodes.set(target, node);
      }
    }
  }
  return [...nodes]
    .map(([slug, node]) => ({
      slug,
      confidence: Math.round((node.total / SOURCE_COUNT) * 100) / 100,
      sources: [...node.sources],
    }))
    .filter((n) => n.confidence >= MIN_CONFIDENCE)
    .sort((a, b) => b.confidence - a.confidence || a.slug.localeCompare(b.slug))
    .slice(0, MAX_NODES);
};

export const musicbrainzSource = (tags, toNode, confirmed) => ({
  name: "musicbrainz",
  weights: tagDistribution(tags, toNode),
  strength: confirmed ? 1 : UNCONFIRMED_WEIGHT,
});

export const topRoot = (prior, bySlug) =>
  prior.find((n) => !bySlug.get(n.slug).parent)?.slug ?? null;

/** The strongest style of the strongest root. */
export const topStyle = (prior, bySlug) => {
  const root = topRoot(prior, bySlug);
  return (root && prior.find((n) => bySlug.get(n.slug).parent === root)?.slug) || null;
};
