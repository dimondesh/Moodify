// Picks the songs of a genre / mood / personal mix: one seed song and its nearest
// neighbours by audio embedding inside the same genre or mood. Pure, no DB access.
import { cosineSimilarity } from "../recommendations/cosineSimilarity.js";

export const MIX_SONG_COUNT = 30;
export const MIN_SONGS_FOR_MIX = 5;
export const MIX_MAX_PER_ARTIST = 2;
/** Shorter tracks are mostly skits, intros and interludes. */
export const MIX_MIN_DURATION_SEC = 90;
/**
 * Songs further from the seed than this don't get in, even if the mix ends up short.
 * MusiCNN vectors: two random songs of the catalog are at ~0.53 (p90 0.84), the 30th
 * neighbour inside a big genre is usually at 0.85-0.95.
 */
export const MIX_MIN_SIMILARITY = 0.8;
/** A seed with too few neighbours is an outlier itself: try another one. */
const MAX_SEED_TRIES = 8;

const idOf = (value) => String(value?._id ?? value);
const artistIdsOf = (song) => (song.artist || []).map(idOf);
const titleOf = (song) => (song.title || "").trim().toLowerCase();

const isEligible = (song) =>
  song.duration >= MIX_MIN_DURATION_SEC && song.audioFeatures?.embedding?.length > 0;

const shuffle = (items, random) => {
  const result = [...items];
  for (let i = result.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [result[i], result[j]] = [result[j], result[i]];
  }
  return result;
};

/** The seed, then its nearest neighbours; never padded with songs that don't fit. */
const pickAroundSeed = (seed, pool) => {
  const neighbours = pool
    .filter((song) => song !== seed)
    .map((song) => ({
      song,
      similarity: cosineSimilarity(
        seed.audioFeatures.embedding,
        song.audioFeatures.embedding,
      ),
    }))
    .filter(({ similarity }) => similarity >= MIX_MIN_SIMILARITY)
    .sort((a, b) => b.similarity - a.similarity);

  const picked = [];
  const perArtist = new Map();
  const taken = new Set();

  for (const song of [seed, ...neighbours.map((n) => n.song)]) {
    if (picked.length >= MIX_SONG_COUNT) break;
    const artists = artistIdsOf(song);
    if (artists.some((id) => (perArtist.get(id) || 0) >= MIX_MAX_PER_ARTIST)) continue;
    // The same song released twice (single and album, deluxe edition).
    const titleKeys = artists.map((id) => `${id}:${titleOf(song)}`);
    if (titleKeys.some((key) => taken.has(key))) continue;

    picked.push(song);
    titleKeys.forEach((key) => taken.add(key));
    artists.forEach((id) => perArtist.set(id, (perArtist.get(id) || 0) + 1));
  }
  return picked;
};

/**
 * @param {object[]} songs all songs of the genre / mood: _id, title, artist, duration, audioFeatures.embedding
 * @param {object} [options]
 * @param {Iterable} [options.seedIds] only these songs may be the seed (a user's likes and history)
 * @param {Iterable} [options.excludeIds] songs that may not get in (already in the user's other mixes);
 *   one of them can still be the seed when there is no other, or a short history runs out of seeds
 * @param {unknown} [options.previousSeedId] seed of the last generation, not used twice in a row
 * @param {() => number} [options.random]
 * @returns {object[] | null} the seed first, then by similarity to it; null when too few songs fit
 */
export const selectMixSongs = (
  songs,
  { seedIds = null, excludeIds = [], previousSeedId = null, random = Math.random } = {},
) => {
  const excluded = new Set([...excludeIds].map(idOf));
  const eligible = songs.filter(isEligible);
  const pool = eligible.filter((song) => !excluded.has(idOf(song)));

  const allowedSeeds = seedIds ? new Set([...seedIds].map(idOf)) : null;
  const seeds = allowedSeeds
    ? eligible.filter((song) => allowedSeeds.has(idOf(song)))
    : pool;

  const previous = previousSeedId ? idOf(previousSeedId) : null;
  const fresh = seeds.filter((song) => idOf(song) !== previous);
  const candidates = shuffle(fresh.length ? fresh : seeds, random).sort(
    (a, b) => excluded.has(idOf(a)) - excluded.has(idOf(b)),
  );

  let best = [];
  for (const seed of candidates.slice(0, MAX_SEED_TRIES)) {
    const picked = pickAroundSeed(seed, pool);
    if (picked.length > best.length) best = picked;
    if (best.length >= MIX_SONG_COUNT) break;
  }

  return best.length >= MIN_SONGS_FOR_MIX ? best : null;
};
