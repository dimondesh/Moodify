// Run: cd backend && node src/lib/recommendations/mixBuilder.selfcheck.js
// mixBuilder and tasteClusters on synthetic vectors: the outlier is thrown out, the artist limit
// and the hard filters hold (skits, root, language, confidence), MMR keeps variety, daily-mix
// novelty stays in range, the order never puts one artist twice in a row, clusters split by vibe.
import assert from "node:assert/strict";
import {
  buildMix,
  camelotMatch,
  dot,
  medoidIndex,
  mmrSelect,
  orderTransitions,
  pruneIncoherent,
  tempoGap,
} from "./mixBuilder.js";
import {
  clusterName,
  clusterSeeds,
  planClusters,
  seedWeights,
  splitByLanguage,
  splitByStyle,
} from "./tasteClusters.js";

const DIM = 32;
let state = 7;
const random = () => {
  state = (state * 1103515245 + 12345) % 2 ** 31;
  return state / 2 ** 31;
};
const unit = (v) => {
  const n = Math.hypot(...v);
  return v.map((x) => x / n);
};
/** A direction per "vibe"; songs scatter around it. */
const axis = (k) => Array.from({ length: DIM }, (_, i) => (i === k ? 1 : 0));
const around = (base, spread = 0.35) =>
  unit(base.map((x) => x + spread * (random() * 2 - 1)));

let nextId = 0;
const song = (vec, over = {}) => {
  nextId += 1;
  return {
    id: `s${nextId}`,
    title: `Song ${nextId}`,
    artists: [`a${nextId}`],
    duration: 200,
    vec,
    root: "hip-hop",
    style: "trap",
    confident: true,
    language: "ru",
    kind: "song",
    axes: { energy: 0.6, valence: 0.3, aggression: 0.6 },
    bpm: 140,
    camelot: "8A",
    ...over,
  };
};

// --- basics ---
assert.equal(dot([1, 0], [0.5, 0.5]), 0.5);
assert.ok(tempoGap(140, 70) < 1e-9, "double time is the same tempo");
assert.equal(tempoGap(0, 120), null);
assert.equal(camelotMatch("8A", "8B"), "close");
assert.equal(camelotMatch("12A", "1A"), "close");
assert.equal(camelotMatch("8A", "3B"), "clash");

// The medoid is a real seed in the dense part, not the empty middle of two groups.
{
  const seeds = [
    ...[0, 1, 2].map(() => ({ song: song(around(axis(0), 0.1)), w: 1 })),
    { song: song(axis(5)), w: 1 },
  ];
  assert.ok(medoidIndex(seeds) < 3, "medoid in the dense group");
}

// --- coherence: one outlier among a tight group is the one dropped ---
{
  const group = Array.from({ length: 10 }, () => song(around(axis(0), 0.2)));
  const outlier = song(axis(9));
  const kept = pruneIncoherent([...group, outlier], { min: 0.3 });
  assert.ok(!kept.includes(outlier), "outlier dropped");
  assert.equal(kept.length, group.length, "the group stays");
}

// --- the whole builder ---
const vibe = axis(0);
const seeds = Array.from({ length: 10 }, () => ({ song: song(around(vibe, 0.25)), w: 1 }));
const near = Array.from({ length: 60 }, () => song(around(vibe, 0.3)));
// One artist with many close songs: no more than two get in.
const prolific = Array.from({ length: 6 }, () => song(around(vibe, 0.1), { artists: ["star"] }));
// The same song twice (single and album) by a third artist.
const twice = [song(around(vibe, 0.1), { artists: ["dup"], title: "Same" }), song(around(vibe, 0.1), { artists: ["dup"], title: "same " })];
// Close in sound but must never get in.
const skit = song(around(vibe, 0.05), { kind: "skit" });
const short = song(around(vibe, 0.05), { duration: 60 });
const otherRoot = song(around(vibe, 0.05), { root: "metal" });
const otherLang = song(around(vibe, 0.05), { language: "en" });
const unsure = song(around(vibe, 0.05), { confident: false });
const sunny = song(around(vibe, 0.05), { axes: { energy: 0.6, valence: 0.98, aggression: 0.6 } });
const far = Array.from({ length: 40 }, (_, i) => song(around(axis(1 + (i % 5)), 0.3)));
const catalog = [
  ...seeds.map((s) => s.song),
  ...near,
  ...prolific,
  ...twice,
  skit,
  short,
  otherRoot,
  otherLang,
  unsure,
  sunny,
  ...far,
];

{
  const mix = buildMix(seeds, catalog, { size: 30 });
  assert.ok(mix, "a mix is built");
  const ids = new Set(mix.songs.map((s) => s.id));
  for (const banned of [skit, short, otherRoot, otherLang, unsure]) {
    assert.ok(!ids.has(banned.id), `hard filter keeps out ${banned.id}`);
  }
  assert.ok(!ids.has(sunny.id), "valence corridor keeps out the cheerful one");
  assert.ok(mix.songs.length <= 30 && mix.songs.length >= 12);
  assert.ok(mix.songs.filter((s) => s.artists.includes("star")).length <= 2, "artist limit");
  assert.ok(mix.songs.filter((s) => s.artists.includes("dup")).length <= 1, "same song twice");
  assert.ok(far.every((s) => !ids.has(s.id)), "songs of other vibes stay out");
  mix.songs.slice(1).forEach((s, i) => {
    assert.notEqual(s.artists[0], mix.songs[i].artists[0], "no artist twice in a row");
  });
  assert.equal(mix.profile.root, "hip-hop");
  assert.deepEqual([...mix.profile.languages], ["ru"]);
}

// English seeds with a few Russian ones: no language filter under 70%.
{
  const mixed = seeds.map((s, i) => ({ ...s, song: { ...s.song, language: i < 6 ? "en" : "ru" } }));
  const mix = buildMix(mixed, catalog, { size: 30 });
  assert.equal(mix.profile.languages, null);
}

// Daily-mix novelty: known songs within the share, yesterday's songs pushed back.
{
  const known = new Set([...seeds.map((s) => s.song.id), ...near.slice(0, 20).map((s) => s.id)]);
  const mix = buildMix(seeds, catalog, {
    size: 30,
    familiar: { has: (id) => known.has(id), minShare: 0.4, maxShare: 0.7 },
  });
  const familiar = mix.songs.filter((s) => known.has(s.id)).length;
  assert.ok(familiar <= 21, `at most 70% familiar, got ${familiar}`);
  assert.ok(familiar >= Math.min(12, mix.songs.length), `at least 40% familiar, got ${familiar}`);
  assert.ok(known.has(mix.songs[0].id), "opens on a familiar song");

  const yesterday = new Set(mix.songs.map((s) => s.id));
  const next = buildMix(seeds, catalog, {
    size: 30,
    familiar: { has: (id) => known.has(id), minShare: 0.4, maxShare: 0.7 },
    recent: yesterday,
    recentPenalty: 0.3,
  });
  const repeated = next.songs.filter((s) => yesterday.has(s.id)).length;
  assert.ok(repeated < mix.songs.length * 0.8, `yesterday's songs pushed back, ${repeated} repeated`);
}

// Too few songs of the vibe: no mix rather than a padded one.
{
  const tiny = [...seeds.slice(0, 3).map((s) => s.song), ...far];
  assert.equal(buildMix(seeds.slice(0, 3), tiny, { size: 30 }), null);
}

// MMR: with lambda < 1 a near-copy of the first pick loses to a slightly less relevant other song.
{
  const a = song(axis(0));
  const copy = song(unit(axis(0).map((x, i) => x + (i === 1 ? 0.01 : 0))));
  const other = song(unit(axis(0).map((x, i) => x + (i === 2 ? 0.8 : 0))));
  const picked = mmrSelect(
    [
      { song: a, relevance: 1 },
      { song: copy, relevance: 0.99 },
      { song: other, relevance: 0.9 },
    ],
    { size: 2, lambda: 0.5 },
  );
  assert.deepEqual(picked.map((c) => c.song), [a, other]);
}

// Order: energy climbs smoothly instead of jumping.
{
  const e = (energy) => song(axis(0), { axes: { energy, valence: 0.3, aggression: 0.5 } });
  const songs = [e(0.1), e(0.9), e(0.5), e(0.3), e(0.7)];
  const chain = orderTransitions(songs, songs[0]);
  assert.deepEqual(chain.map((s) => s.axes.energy), [0.1, 0.3, 0.5, 0.7, 0.9]);
}

// --- taste: weights and clusters ---
{
  const now = Date.parse("2026-12-16T00:00:00Z");
  const day = 86_400_000;
  const w = seedWeights(
    {
      listens: [
        { song: "x", listenedAt: new Date(now) },
        { song: "old", listenedAt: new Date(now - 30 * day) },
      ],
      likes: [{ song: "liked", likedAt: new Date(now) }],
      events: [
        { song: "skipped", listenedSec: 5, durationSec: 200, skipped: true, playedAt: new Date(now) },
        { song: "x", listenedSec: 200, durationSec: 200, skipped: false, playedAt: new Date(now) },
        { song: "paused", listenedSec: 10, durationSec: 200, skipped: false, playedAt: new Date(now) },
      ],
    },
    now,
  );
  assert.ok(Math.abs(w.get("x") - 1.5) < 1e-9);
  assert.ok(Math.abs(w.get("old") - 0.5) < 1e-9, "half-life 30 days");
  assert.equal(w.get("liked"), 2);
  assert.ok(w.get("skipped") < 0, "a skip is negative");
  assert.equal(w.get("paused"), undefined, "a short pause says nothing");
}

{
  // Two vibes in one root (dark trap and cheerful pop-rap) and one in another root.
  const dark = Array.from({ length: 10 }, () => ({ song: song(around(axis(0), 0.25), { style: "dark-trap" }), w: 1 }));
  const light = Array.from({ length: 9 }, () => ({ song: song(around(axis(1), 0.25)), w: 1 }));
  const metal = Array.from({ length: 8 }, () => ({ song: song(around(axis(2), 0.25), { root: "metal", style: "metalcore" }), w: 0.5 }));
  const stray = Array.from({ length: 5 }, () => ({ song: song(around(axis(3), 0.25), { root: "pop" }), w: 3 }));

  const clusters = clusterSeeds([...dark, ...light]);
  assert.ok(clusters.length >= 2, "two vibes in one root are two clusters");
  const darkIds = new Set(dark.map((s) => s.song.id));
  for (const c of clusters) {
    const share = c.filter((s) => darkIds.has(s.song.id)).length / c.length;
    assert.ok(share === 0 || share === 1, "a cluster never mixes the two vibes");
  }

  const plan = planClusters([...dark, ...light, ...metal, ...stray]);
  assert.equal(plan.length, 3, "pop has fewer than 8 seeds: no mix");
  assert.deepEqual(plan.map((c) => c.root), ["hip-hop", "hip-hop", "metal"]);
  assert.equal(planClusters([...dark, ...light, ...metal], { maxMixes: 2 }).length, 2);

  const name = clusterName(dark);
  assert.equal(name.node, "dark-trap");
  assert.equal(name.artistIds.length, 2);
  const blend = clusterName([...dark.slice(0, 4), ...light.slice(0, 6)]);
  assert.equal(blend.node, "trap", "the style with most weight names the cluster");
}

// Same sound, different language or style: separate daily mixes.
{
  const ru = Array.from({ length: 10 }, () => ({ song: song(around(axis(0), 0.2), { language: "ru" }), w: 1 }));
  const en = Array.from({ length: 9 }, () => ({ song: song(around(axis(0), 0.2), { language: "en" }), w: 1 }));
  const beat = { song: song(around(axis(0), 0.2), { language: "none" }), w: 1 };
  const groups = splitByLanguage([...ru, ...en, beat]);
  assert.equal(groups.length, 2);
  assert.ok(groups.find((g) => g.includes(ru[0])).includes(beat), "an instrumental joins the main language");

  const rage = Array.from({ length: 8 }, () => ({ song: song(around(axis(0), 0.2), { style: "rage" }), w: 1 }));
  const odd = { song: song(rage[0].song.vec, { style: "cloud-rap" }), w: 1 };
  const parts = splitByStyle([...ru, ...rage, odd]);
  assert.equal(parts.length, 2, "trap and rage split");
  assert.ok(parts.find((p) => p.includes(rage[0])).includes(odd), "a small style joins the closest part");
  assert.equal(splitByStyle([...ru, ...rage.slice(0, 5)]).length, 1, "a small style alone does not split");

  const plan = planClusters([...ru, ...en, ...rage]);
  assert.equal(plan.length, 3, "ru trap, ru rage, en trap");
}

// The seeds' style gets a bonus over another style of the same root and sound.
{
  const base = axis(0);
  const s = Array.from({ length: 10 }, () => ({ song: song(around(base, 0.2), { style: "grunge" }), w: 1 }));
  const grunge = Array.from({ length: 20 }, () => song(around(base, 0.3), { style: "grunge" }));
  const glam = Array.from({ length: 20 }, () => song(around(base, 0.3), { style: "hard-rock" }));
  const mix = buildMix(s, [...s.map((x) => x.song), ...grunge, ...glam], { size: 20, minSize: 5 });
  const glamIn = mix.songs.filter((x) => x.style === "hard-rock").length;
  assert.ok(glamIn <= 4, `the seeds' style comes first, ${glamIn} of another style`);
}

console.log("mixBuilder.selfcheck: ok");
