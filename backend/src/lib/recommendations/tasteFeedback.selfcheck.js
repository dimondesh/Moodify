// Run: cd backend && node src/lib/recommendations/tasteFeedback.selfcheck.js
// Phase 6B: negative signals in the taste weights and the mix builder. A dislike or two fresh
// skips reject a song, one skip only pushes it down; old skips fade; an artist is penalised
// only after two of its songs lean negative, and in proportion to how much the user also plays
// it; songs that sound like rejected ones lose relevance; "hide" keeps a song out of its mix.
import "dotenv/config"; // the service imports models, which read the env
import assert from "node:assert/strict";
import { buildMix, dislikePenaltyOf } from "./mixBuilder.js";
import { artistPenalties, isRejected, negativeStrengths, songSignals } from "./tasteClusters.js";
import { planDailyMixes, toSeeds } from "./mixBuilder.service.js";

const now = Date.parse("2026-12-16T00:00:00Z");
const day = 86_400_000;
const at = (daysAgo) => new Date(now - daysAgo * day);
const skip = (song, daysAgo = 0) => ({ song, listenedSec: 3, durationSec: 200, skipped: true, playedAt: at(daysAgo) });
const play = (song, daysAgo = 0) => ({ song, listenedSec: 200, durationSec: 200, skipped: false, playedAt: at(daysAgo) });
const listen = (song, daysAgo = 0) => ({ song, listenedAt: at(daysAgo) });

// --- songs: what rejects, what only pushes down, what fades ---
{
  const s = songSignals(
    {
      listens: [listen("heard-skipped"), listen("loved"), listen("loved", 1)],
      likes: [{ song: "loved", likedAt: at(0) }],
      events: [
        skip("once"),
        skip("twice"),
        skip("twice", 1),
        skip("old", 120),
        skip("old", 121),
        skip("heard-skipped"),
        skip("loved"),
        skip("loved", 1),
      ],
      feedback: [
        { song: "disliked", kind: "dislike", createdAt: at(0) },
        { song: "hidden", kind: "hide", playlist: "p1", createdAt: at(0) },
      ],
    },
    now,
  );
  assert.ok(isRejected(s.get("disliked")), "a dislike rejects");
  assert.ok(isRejected(s.get("twice")), "two fresh skips reject");
  assert.ok(!isRejected(s.get("once")), "one skip does not reject");
  assert.ok(!isRejected(s.get("old")), "skips four months old have faded");
  assert.ok(!isRejected(s.get("heard-skipped")), "a skip after a full listen does not reject");
  assert.ok(!isRejected(s.get("loved")), "two skips of a liked song do not reject it");
  assert.ok(!isRejected(s.get("hidden")), "hide is not a rejection");

  const neg = negativeStrengths(s);
  assert.ok(neg.get("once") > 0 && neg.get("once") <= 0.5, "one skip repels a little");
  assert.equal(neg.get("disliked"), 1, "a dislike repels at full strength");
  assert.ok(!neg.has("loved") && !neg.has("heard-skipped"), "net positive songs do not repel");
  assert.ok(neg.get("old") < 0.1, "old skips barely repel");
}

// --- artists: one stray skip never touches the artist ---
{
  const artistsOf = (id) => ({ a1: ["A"], a2: ["A"], a3: ["A"], b1: ["B"], b2: ["B"], c1: ["C"], c2: ["C"] })[id];
  const signals = (events, feedback = [], listens = []) =>
    artistPenalties(songSignals({ listens, likes: [], events, feedback }, now), artistsOf);

  assert.equal(signals([skip("a1")]).size, 0, "one skip: no artist penalty");
  assert.equal(
    signals([], [{ song: "a1", kind: "dislike", createdAt: at(0) }]).size,
    0,
    "one disliked song: no artist penalty",
  );
  const two = signals([skip("a1"), skip("a2")]);
  assert.ok(two.get("A") > 0.99, "two skipped songs of an artist never played: full penalty");

  // B: two skips, but the user plays the artist a lot; C: two dislikes and some listens.
  const mixed = signals(
    [skip("b1"), skip("b2")],
    [
      { song: "c1", kind: "dislike", createdAt: at(0) },
      { song: "c2", kind: "dislike", createdAt: at(0) },
    ],
    [...Array.from({ length: 20 }, (_, i) => listen("b3", i)), listen("c3")],
  );
  // b3 is unknown to artistsOf here, so add it: rerun with B owning b3.
  const withB3 = artistPenalties(
    songSignals(
      { listens: Array.from({ length: 20 }, (_, i) => listen("b3", i)), likes: [], events: [skip("b1"), skip("b2")] },
      now,
    ),
    (id) => (id.startsWith("b") ? ["B"] : undefined),
  );
  assert.ok(withB3.get("B") < 0.1, `a much-played artist keeps most of its weight (${withB3.get("B")})`);
  assert.ok(mixed.get("C") > 0.9, "two disliked songs penalise the artist");
}

// --- repulsion ---
{
  const unit = (v) => {
    const n = Math.hypot(...v);
    return v.map((x) => x / n);
  };
  const bad = unit([1, 0, 0]);
  const dislikes = { negatives: [{ vec: bad, w: 1 }], artists: new Map([["X", 0.5]]) };
  const copy = dislikePenaltyOf({ vec: unit([1, 0.1, 0]), artists: ["Y"] }, dislikes);
  const far = dislikePenaltyOf({ vec: unit([0, 1, 0]), artists: ["Y"] }, dislikes);
  const byArtist = dislikePenaltyOf({ vec: unit([0, 1, 0]), artists: ["X"] }, dislikes);
  assert.ok(copy > 0.3, "a near copy of a rejected song loses a lot");
  assert.equal(far, 0, "an unrelated song loses nothing");
  assert.ok(Math.abs(byArtist - 0.1) < 1e-9, "artist penalty 0.5 costs 0.1");
  assert.equal(dislikePenaltyOf({ vec: bad, artists: [] }, null), 0);
}

// --- the builder: what sounds rejected leaves the mix, the rest of the vibe stays ---
const DIM = 16;
let state = 11;
const random = () => {
  state = (state * 1103515245 + 12345) % 2 ** 31;
  return state / 2 ** 31;
};
const unit = (v) => {
  const n = Math.hypot(...v);
  return v.map((x) => x / n);
};
const axis = (k) => Array.from({ length: DIM }, (_, i) => (i === k ? 1 : 0));
// One vibe (axis 0) with two shades: towards axis 1 and towards axis 2.
const shade = (k, spread = 0.2) =>
  unit(axis(0).map((x, i) => x + (i === k ? 0.9 : 0) + spread * (random() * 2 - 1)));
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
{
  const shadeA = Array.from({ length: 40 }, () => song(shade(1)));
  const shadeB = Array.from({ length: 40 }, () => song(shade(2)));
  const catalog = [...shadeA, ...shadeB];
  const seeds = [...shadeA.slice(0, 6), ...shadeB.slice(0, 6)].map((s) => ({ song: s, w: 1 }));

  const plain = buildMix(seeds, catalog, { size: 20 });
  assert.ok(plain);
  // The medoid pulls the mix to one shade; reject a few songs of that shade outside the mix.
  const [main, other] = plain.songs.filter((s) => shadeA.includes(s)).length >= 10 ? [shadeA, shadeB] : [shadeB, shadeA];
  const count = (mix, of) => mix.songs.filter((s) => of.includes(s)).length;
  const rejected = main.filter((s) => !plain.songs.includes(s) && !seeds.some((x) => x.song === s)).slice(0, 4);
  const dislikes = { negatives: rejected.map((s) => ({ vec: s.vec, w: 1 })), artists: new Map() };
  const pushed = buildMix(seeds, catalog, { size: 20, dislikes });
  assert.ok(pushed);
  assert.ok(
    count(pushed, main) < count(plain, main) && count(pushed, other) > count(plain, other),
    `the shade with rejected songs gives way (${count(plain, main)} → ${count(pushed, main)})`,
  );
  const seedsKept = seeds.filter((x) => main.includes(x.song) && pushed.songs.includes(x.song)).length;
  assert.ok(count(pushed, main) >= 1, `the seeds' shade does not vanish (${seedsKept} seeds kept)`);
}

// --- toSeeds and planDailyMixes: artist factor, rejection, hidden per mix ---
{
  const vibe = Array.from({ length: 30 }, (_, i) =>
    song(shade(1, 0.15), { artists: [i < 3 ? "fav" : `v${i}`] }),
  );
  const catalog = vibe;
  const ids = vibe.map((s) => s.id);
  const listens = ids.slice(0, 14).flatMap((id) => [listen(id), listen(id, 2)]);

  // fav: three songs listened; one stray skip of a fourth song of nothing → no penalty.
  const base = { listens, likes: [], events: [], feedback: [], yesterday: new Set() };
  const plainSeeds = toSeeds(catalog, base, { now }).seeds;
  const stray = toSeeds(catalog, { ...base, events: [skip(ids[0])] }, { now });
  const fav0 = (r) => r.seeds.find((s) => s.song.id === ids[1])?.w;
  assert.equal(fav0(stray), fav0({ seeds: plainSeeds }), "one skip leaves the artist's other songs alone");
  assert.ok(stray.disliked.length === 0, "one skip of a listened song rejects nothing");

  const disliked = toSeeds(
    catalog,
    { ...base, feedback: [{ song: ids[20], kind: "dislike", createdAt: at(0) }] },
    { now },
  );
  assert.deepEqual(disliked.disliked, [ids[20]]);

  const plan = planDailyMixes(catalog, base, { now });
  assert.equal(plan.length, 1, "one cluster, one mix");
  const victim = plan[0].songs.find((s) => !ids.slice(0, 14).includes(s.id)) ?? plan[0].songs.at(-1);
  const hiddenPlan = planDailyMixes(
    catalog,
    { ...base, hiddenByKey: new Map([[plan[0].key, new Set([victim.id])]]) },
    { now },
  );
  assert.ok(!hiddenPlan[0].songs.some((s) => s.id === victim.id), "a song hidden from a mix stays out of it");
  const otherKey = planDailyMixes(catalog, { ...base, hiddenByKey: new Map([["other", new Set([victim.id])]]) }, { now });
  assert.ok(otherKey[0].songs.some((s) => s.id === victim.id), "hidden from another mix: still here");
}

console.log("tasteFeedback selfcheck: ok");
