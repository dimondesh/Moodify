// The radio of a song or an artist: RADIO_SIZE songs that sound like it. Pure; the catalog and
// seeds are as in mixBuilder.js, radio.service.js loads them and stores the result.
import {
  buildMix,
  dislikePenaltyOf,
  dot,
  MAX_PER_ARTIST,
  medoidIndex,
  MIN_DURATION_SEC,
  mmrSelect,
  orderTransitions,
} from "./mixBuilder.js";

export const RADIO_SIZE = 30;
/** The radio's own artist, the first song included. Everyone else gets MAX_PER_ARTIST. */
export const OWN_ARTIST_SONGS = 4;
/** An artist speaks through this many of their most played songs. */
const ARTIST_SEEDS = 10;
/**
 * Songs that top up a short radio are picked by sound alone, across genres, so they have to be
 * closer than two songs of one style usually are (centred cosine 0.37).
 */
export const TOP_UP_MIN_SIM = 0.4;
const TOP_UP_POOL = 100;

const isSong = (song) =>
  Boolean(song.vec) && song.duration >= MIN_DURATION_SEC && (song.kind == null || song.kind === "song");
const titleKeys = (song) => song.artists.map((a) => `${a}:${(song.title || "").trim().toLowerCase()}`);
const byArtists = (artistIds) => (song) => song.artists.some((a) => artistIds.has(a));

/** The artist's most played songs, their own before the ones they are a guest on. */
export const artistSeeds = (artistId, catalog) => {
  const all = catalog.filter((s) => s.vec && s.artists.includes(artistId));
  const songs = all.filter(isSong);
  // Only interludes or very short songs: they still say what the artist sounds like.
  return (songs.length ? songs : all)
    .sort(
      (a, b) =>
        Number(b.artists[0] === artistId) - Number(a.artists[0] === artistId) ||
        b.playCount - a.playCount,
    )
    .slice(0, ARTIST_SEEDS)
    .map((song) => ({ song, w: 1 }));
};

/** Puts `own` at even steps into `others`, never first or side by side while there is room. */
const spread = (others, own) => {
  const result = [...others];
  const step = (others.length + own.length) / (own.length + 1);
  own.forEach((song, i) => result.splice(Math.round(step * (i + 1)), 0, song));
  return result;
};

/**
 * @param {object} radio
 * @param {{song: object, w: number}[]} radio.seeds what the radio should sound like
 * @param {object} radio.first the song it opens with
 * @param {string[]} radio.artistIds whose radio it is: the artist, or the artists of the song
 * @param {object[]} catalog
 * @param {{exclude?: Set<string>, dislikes?: object, recent?: Set<string>}} [options]
 *   recent: the songs of the radio being rebuilt, pushed down so that it changes
 * @returns {object[]} up to RADIO_SIZE catalog songs, `first` in front
 */
export const planRadio = (
  { seeds, first, artistIds },
  catalog,
  { exclude = new Set(), dislikes = null, recent = null } = {},
) => {
  const usable = seeds.filter((s) => s.song.vec);
  if (!usable.length) return [first];
  const isOwn = byArtists(new Set(artistIds));
  const firstTitles = new Set(titleKeys(first));
  const free = catalog.filter(
    (s) => s.id !== first.id && !exclude.has(s.id) && isSong(s) && !titleKeys(s).some((k) => firstTitles.has(k)),
  );
  const centre = usable[medoidIndex(usable)].song.vec;
  const near = (songs, min = -Infinity) =>
    songs
      .map((song) => ({ song, sim: dot(song.vec, centre) }))
      .filter((c) => c.sim >= min)
      .map(({ song, sim }) => ({ song, relevance: sim - dislikePenaltyOf(song, dislikes) }))
      .sort((a, b) => b.relevance - a.relevance);

  const own = mmrSelect(near(free.filter(isOwn)), {
    size: OWN_ARTIST_SONGS - 1,
    maxPerArtist: OWN_ARTIST_SONGS - 1,
  }).map((c) => c.song);

  const strangers = free.filter((s) => !isOwn(s));
  const size = RADIO_SIZE - 1 - own.length;
  let others = buildMix(usable, strangers, { size, minSize: 1, dislikes, recent })?.songs ?? [];

  if (others.length < size) {
    const perArtist = new Map();
    const taken = new Set(others.flatMap(titleKeys));
    for (const a of others.flatMap((s) => s.artists)) perArtist.set(a, (perArtist.get(a) || 0) + 1);
    for (const { song } of near(strangers, TOP_UP_MIN_SIM).slice(0, TOP_UP_POOL)) {
      if (others.length >= size) break;
      if (titleKeys(song).some((k) => taken.has(k))) continue;
      if (song.artists.some((a) => (perArtist.get(a) || 0) >= MAX_PER_ARTIST)) continue;
      others.push(song);
      titleKeys(song).forEach((k) => taken.add(k));
      song.artists.forEach((a) => perArtist.set(a, (perArtist.get(a) || 0) + 1));
    }
  }

  // The first song may have no vector or tempo (a fresh upload): it only opens the chain.
  others = orderTransitions([first, ...others], first).slice(1);
  return [first, ...spread(others, own)];
};
