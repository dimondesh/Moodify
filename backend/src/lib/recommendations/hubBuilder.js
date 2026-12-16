// What a hub shows: the songs, albums and artists of a genre root or a mood context,
// optionally narrowed to a style and a language. Pure; the catalog is as in mixBuilder.js.
import { dot } from "./mixBuilder.js";
import { fitsContext, isMixable } from "./recommendV2.js";

/** A share of the score that goes to popularity; the rest is closeness to the pool's centre. */
const PLAY_WEIGHT = 0.1;
/** Share of an album's / artist's songs that must be in the pool for it to stand there. */
const MIN_ALBUM_SHARE = 0.5;
/** A mood rarely holds for half an album: a context asks for less. */
const MIN_CONTEXT_ALBUM_SHARE = 0.3;
const MIN_ARTIST_SHARE = 0.3;
/** An artist with one matching song is a guest; taken only if the others are too few. */
const MIN_ARTIST_SONGS = 2;
const MIN_ARTISTS = 6;
const CANDIDATE_POOL = 400;
const TRACKS_PER_ARTIST = 3;
/** A language with fewer songs than this in a hub gets no chip. */
export const MIN_LANGUAGE_TRACKS = 10;

/** The songs of the hub. `source` is {kind: "genre", slug} or {kind: "context", context}. */
export const hubPool = (catalog, source, { style, language } = {}) =>
  catalog.filter(
    (s) =>
      isMixable(s) &&
      (source.kind === "genre" ? s.root === source.slug : fitsContext(s, source.context)) &&
      (!style || s.style === style) &&
      (!language || s.language === language),
  );

const countBy = (items, key) => {
  const counts = new Map();
  for (const item of items) {
    const value = key(item);
    if (value) counts.set(value, (counts.get(value) || 0) + 1);
  }
  return counts;
};

/**
 * Chips of a hub: the styles and languages it can be narrowed to. Which chips exist does not
 * depend on the filters; their counts do (each facet is counted under the other one).
 * A page shows releases, not tracks: a choice with no album or artist counts as empty.
 * @param {{slug: string, minTracks?: number}[]} styleNodes styles of the root
 */
export const hubFacets = (catalog, source, styleNodes = [], { style, language } = {}) => {
  const all = hubPool(catalog, source);
  const allStyles = countBy(all, (s) => s.style);
  const allLanguages = countBy(all, (s) => s.language);
  const styles = countBy(language ? all.filter((s) => s.language === language) : all, (s) => s.style);
  const languages = countBy(style ? all.filter((s) => s.style === style) : all, (s) => s.language);
  const shows = (filters) => {
    const { albumIds, artistIds } = rankHub(catalog, hubPool(catalog, source, filters), { kind: source.kind });
    return albumIds.length > 0 || artistIds.length > 0;
  };
  return {
    styles: styleNodes
      .filter((n) => (allStyles.get(n.slug) || 0) >= (n.minTracks ?? 25) && shows({ style: n.slug }))
      .sort((a, b) => allStyles.get(b.slug) - allStyles.get(a.slug))
      .map(({ slug }) => ({
        slug,
        trackCount: shows({ style: slug, language }) ? styles.get(slug) || 0 : 0,
      })),
    languages: [...allLanguages]
      .filter(
        ([code, count]) => code !== "other" && count >= MIN_LANGUAGE_TRACKS && shows({ language: code }),
      )
      .sort((a, b) => b[1] - a[1])
      .map(([code]) => ({
        code,
        trackCount: shows({ style, language: code }) ? languages.get(code) || 0 : 0,
      })),
  };
};

/**
 * Songs, albums and artists of a pool, best first.
 * @returns {{trackCount: number, songIds: string[], albumIds: string[], artistIds: string[]}}
 */
export const rankHub = (catalog, pool, { limit = 50, kind = "genre" } = {}) => {
  if (!pool.length) return { trackCount: 0, songIds: [], albumIds: [], artistIds: [] };

  const centre = new Float64Array(pool[0].vec.length);
  for (const song of pool) for (let i = 0; i < centre.length; i++) centre[i] += song.vec[i];
  const norm = Math.sqrt(centre.reduce((sum, x) => sum + x * x, 0)) || 1;
  const maxPlays = Math.log1p(Math.max(...pool.map((s) => s.playCount || 0))) || 1;
  const scored = new Map(
    pool.map((s) => [
      s.id,
      dot(s.vec, centre) / norm + (PLAY_WEIGHT * Math.log1p(s.playCount || 0)) / maxPlays,
    ]),
  );

  const songIds = [];
  const perArtist = new Map();
  const titles = new Set();
  for (const song of [...pool].sort((a, b) => scored.get(b.id) - scored.get(a.id))) {
    if (songIds.length >= limit) break;
    const title = `${song.artists[0]}:${(song.title || "").trim().toLowerCase()}`;
    if (titles.has(title) || song.artists.some((a) => (perArtist.get(a) || 0) >= TRACKS_PER_ARTIST)) continue;
    songIds.push(song.id);
    titles.add(title);
    song.artists.forEach((a) => perArtist.set(a, (perArtist.get(a) || 0) + 1));
  }

  // An album or artist stands by the average of its matching songs, among the most played ones.
  const rankGroups = (keysOf, minShare) => {
    const totals = new Map();
    for (const song of catalog) for (const k of keysOf(song)) totals.set(k, (totals.get(k) || 0) + 1);
    const groups = new Map();
    for (const song of pool) {
      for (const id of keysOf(song)) {
        const g = groups.get(id) ?? { id, n: 0, score: 0, plays: 0 };
        g.n += 1;
        g.score += scored.get(song.id);
        g.plays += song.playCount || 0;
        groups.set(id, g);
      }
    }
    return [...groups.values()]
      .filter((g) => g.n / totals.get(g.id) >= minShare)
      .sort((a, b) => b.plays - a.plays || b.n - a.n)
      .slice(0, CANDIDATE_POOL)
      .sort((a, b) => b.score / b.n - a.score / a.n);
  };

  const albums = rankGroups(
    (s) => (s.albumId ? [s.albumId] : []),
    kind === "context" ? MIN_CONTEXT_ALBUM_SHARE : MIN_ALBUM_SHARE,
  );
  const artists = rankGroups((s) => s.artists, MIN_ARTIST_SHARE);
  const regulars = artists.filter((g) => g.n >= MIN_ARTIST_SONGS);

  return {
    trackCount: pool.length,
    songIds,
    albumIds: albums.slice(0, limit).map((g) => g.id),
    artistIds: (regulars.length >= MIN_ARTISTS ? regulars : artists).slice(0, limit).map((g) => g.id),
  };
};

/** Of the mixes, those mostly in `language`. */
export const mixesInLanguage = (mixes, catalog, language) => {
  const languageOf = new Map(catalog.map((s) => [s.id, s.language]));
  return mixes.filter((mix) => {
    const songs = mix.songs ?? [];
    return songs.filter((id) => languageOf.get(String(id)) === language).length * 2 >= songs.length && songs.length > 0;
  });
};
