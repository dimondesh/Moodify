/**
 * Orders autoplay recommendations so the mobile app's AutoMix gets transitions
 * it can really mix. Done here, not in the player: the analysis is in Mongo
 * (a few KB per song) and the app would need one request per candidate.
 *
 * The tempo / grid rules mirror matchable() and gridOk() of
 * packages/shared/src/player/automix.ts; mixOrder.selfcheck.js compares the two.
 */
import { SongMix } from "../../models/songMix.model.js";

/** As in automix.ts. */
const MAX_STRETCH = 0.3;
const GRID_AGREEMENT = 0.7;
const GRID_EDGE_BARS = 24;
const GRID_REGULAR = 0.85;

/** What a transition is worth: a beat-match first, then the key, then room for a build. */
const BEATMATCH = 1;
const KEY_SCORE = { same: 0.4, close: 0.35, unknown: 0.15, clash: 0 };
const LEAD_IN = 0.1;
const LEAD_IN_BARS = 4;
/** Share of BEATMATCH lost at MAX_STRETCH apart (proportionally less below). */
const STRETCH_COST = 0.8;
/** The last (least similar) candidate gives this much away to the first. */
const RELEVANCE = 0.3;
const SAME_ARTIST = 0.3;

const gridOk = (m, edge) => {
  if (edge === "start" ? m.startStable : m.endStable) return true;
  if ((m.gridAgreement ?? 0) < GRID_AGREEMENT) return false;
  const all = m.downbeats.slice(1).map((t, i) => t - m.downbeats[i]);
  const bars =
    edge === "start" ? all.slice(0, GRID_EDGE_BARS) : all.slice(-GRID_EDGE_BARS);
  const median = [...bars].sort((x, y) => x - y)[bars.length >> 1];
  const even = bars.filter((x) => Math.abs(x / median - 1) < 0.05).length;
  return even >= GRID_REGULAR * bars.length;
};

/** Tempo gap (0 = equal) from the end of `a` to the start of `b`, null when they can't be beat-matched. */
export const beatmatchGap = (a, b) => {
  if (a.beatsPerBar !== b.beatsPerBar) return null;
  const tempoA = a.endBpm || a.bpm;
  const tempoB = b.startBpm || b.bpm;
  if (!(tempoA > 0 && tempoB > 0)) return null;
  // One tempo is often detected at half the other.
  const gap = Math.min(
    ...[1, 2, 0.5].map((m) => Math.abs(Math.log(tempoA / (tempoB * m)))),
  );
  if (gap > Math.log(1 + MAX_STRETCH) + 0.01) return null;
  return gridOk(a, "end") && gridOk(b, "start") ? gap : null;
};

/** Camelot wheel: same key, one step or the relative major/minor. */
export const keyMatch = (a, b) => {
  const pa = /^(\d{1,2})([AB])$/i.exec(a ?? "");
  const pb = /^(\d{1,2})([AB])$/i.exec(b ?? "");
  if (!pa || !pb) return "unknown";
  const sameSide = pa[2].toUpperCase() === pb[2].toUpperCase();
  const step = Math.abs(pa[1] - pb[1]);
  if (step === 0) return sameSide ? "same" : "close";
  return sameSide && (step === 1 || step === 11) ? "close" : "clash";
};

/** How well `a` mixes into `b` (0: not at all, they only get a filter blend). */
export const transitionScore = (a, b) => {
  if (!a || !b || a.downbeats.length < 8 || b.downbeats.length < 8) return 0;
  const gap = beatmatchGap(a, b);
  // Without a beat-match the tracks hardly overlap: the key doesn't matter.
  if (gap === null) return 0;
  const bar = (60 / (b.startBpm || b.bpm)) * b.beatsPerBar;
  const leadIn = b.introEnd - b.contentStart >= (LEAD_IN_BARS - 0.5) * bar;
  return (
    BEATMATCH - STRETCH_COST * Math.min(1, gap / Math.log(1 + MAX_STRETCH)) +
    KEY_SCORE[keyMatch(a.camelot, b.camelot)] +
    (leadIn ? LEAD_IN : 0)
  );
};

const artistIds = (song) =>
  (song?.artist ?? []).map((a) => (a?._id ?? a).toString());

/**
 * A chain of `limit` songs starting after `from`: each time the candidate that
 * mixes best with the one before it. `candidates` come most similar first, and
 * that counts too. `mixes`: analysis by song id.
 */
export const chainByMix = (from, candidates, mixes, limit) => {
  const mixOf = (song) => {
    const mix = mixes.get(song._id.toString());
    return mix && { ...mix, camelot: song.audioFeatures?.camelot ?? null };
  };
  const left = candidates.map((song, i) => ({
    song,
    mix: mixOf(song),
    artists: artistIds(song),
    base: (-RELEVANCE * i) / Math.max(1, candidates.length - 1),
  }));
  const chain = [];
  let last = { mix: mixOf(from), artists: artistIds(from) };
  while (chain.length < limit && left.length > 0) {
    let best = 0;
    let bestScore = -Infinity;
    left.forEach((c, i) => {
      const score =
        c.base +
        transitionScore(last.mix, c.mix) -
        (c.artists.some((id) => last.artists.includes(id)) ? SAME_ARTIST : 0);
      if (score > bestScore) {
        best = i;
        bestScore = score;
      }
    });
    [last] = left.splice(best, 1);
    chain.push(last.song);
  }
  return chain;
};

const MIX_FIELDS = [
  "bpm",
  "beatsPerBar",
  "startBpm",
  "startStable",
  "endBpm",
  "endStable",
  "gridAgreement",
  "downbeats",
  "introEnd",
  "contentStart",
];

/** chainByMix with the analysis from Mongo; on any failure the candidates as they came. */
export const orderForMix = async (from, candidates, limit) => {
  try {
    const rows = await SongMix.find({
      song: { $in: [from._id, ...candidates.map((c) => c._id)] },
    })
      .select(["song", ...MIX_FIELDS.map((f) => `mix.${f}`)].join(" "))
      .lean();
    const mixes = new Map(rows.map((r) => [r.song.toString(), r.mix]));
    return chainByMix(from, candidates, mixes, limit);
  } catch (err) {
    console.warn("[mixOrder] keeping the similarity order:", err.message);
    return candidates.slice(0, limit);
  }
};
