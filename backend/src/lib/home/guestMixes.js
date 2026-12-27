const STALE_AFTER_MS = 3 * 24 * 60 * 60 * 1000;

/**
 * The global mixes of the guest home: the moods for the block on top, the genres for a shelf.
 * `genreSlugs` and `moodSlugs` set the order. A mix that the nightly job no longer rebuilds
 * is left out.
 */
export const arrangeGuestMixes = (mixes, { genreSlugs, moodSlugs, limit }) => {
  const newest = Math.max(0, ...mixes.map((m) => +new Date(m.lastGeneratedAt)));
  const bySlug = new Map(
    mixes
      .filter((m) => newest - +new Date(m.lastGeneratedAt) <= STALE_AFTER_MS)
      .map((m) => [`${m.type}:${m.sourceKey}`, m]),
  );
  const pick = (type, slugs) =>
    slugs.map((slug) => bySlug.get(`${type}:${slug}`)).filter(Boolean);

  return {
    moods: pick("MOOD_MIX", moodSlugs),
    genres: pick("GENRE_MIX", genreSlugs).slice(0, limit),
  };
};
