// Run: cd backend && node src/lib/recommendations/fusion.selfcheck.js
// The cases of the diagnosis (docs/recs/reference.md, 1.1) with the catalog's real numbers
// (SongFeatures, Artist.genreNodes, 2026-12-15), on the shipped DEFAULT_PARAMS.
import assert from "node:assert/strict";
import { applyArbiter, DEFAULT_PARAMS, fuseGenre, fusedNodes, sourceMasses } from "./fusion.js";
import { decideFlags, dialogueShare, ruleKind, ruleLanguage, titleKind } from "./trackFlags.js";

const TREE = {
  "hip-hop": ["trap", "dark-trap", "rage", "cloud-rap", "gangsta-rap"],
  metal: ["grindcore", "deathcore", "metalcore", "nu-metal", "heavy-thrash", "black-metal", "industrial-metal"],
  "punk-hardcore": ["punk-rock", "pop-punk"],
  rock: ["hard-rock", "alternative-rock"],
  pop: ["k-pop", "dance-pop"],
  electronic: ["edm-breaks"],
  ambient: [],
  soundtrack: ["game-ambient"],
};
const bySlug = new Map(
  Object.entries(TREE).flatMap(([root, styles]) => [
    [root, { slug: root, parent: null }],
    ...styles.map((s) => [s, { slug: s, parent: root }]),
  ]),
);
const audio = (roots, nodes) =>
  sourceMasses(
    "probabilities",
    {
      roots: Object.entries(roots).map(([slug, p]) => ({ slug, p })),
      nodes: Object.entries(nodes).map(([slug, p]) => ({ slug, p })),
    },
    bySlug,
  );
const prior = (nodes) =>
  sourceMasses("prior", Object.entries(nodes).map(([slug, confidence]) => ({ slug, confidence })), bySlug);
const P = DEFAULT_PARAMS;

// xDEBUSTERVANDAMx — «Буду погибать молодым». Old tags said hip-hop/trap by the name and
// title; the audio hears metal, Gemini guessed punk-hardcore for the artist.
{
  const sources = {
    audio: audio(
      { metal: 0.7298, "punk-hardcore": 0.153, rock: 0.0719 },
      { "nu-metal": 0.2166, grindcore: 0.16, "punk-hardcore": 0.0875, "heavy-thrash": 0.084, deathcore: 0.0778, "punk-rock": 0.0584 },
    ),
    artist: prior({ "punk-hardcore": 0.67 }),
    oldTags: sourceMasses("labels", ["trap", "hip-hop"], bySlug),
  };
  // Even with the old tags counted, the audio vetoes rap.
  const fused = fuseGenre(sources, bySlug, { ...P, root: { ...P.root, oldTags: 1 } });
  assert.ok(fused.vetoed.includes("hip-hop"));
  assert.notEqual(fused.bestRoot, "hip-hop");
  const plain = fuseGenre(sources, bySlug, P);
  assert.ok(plain.disputed, "prior and audio disagree on the root: the arbiter decides");
  assert.ok(plain.candidates.includes("grindcore") && plain.candidates.includes("punk-rock"));
  assert.deepEqual(fusedNodes(applyArbiter(plain, "grindcore", bySlug, P)), ["grindcore", "metal"]);
  // Only candidates count: a rap answer is unknown, and unknown keeps no disputed style.
  const rejected = applyArbiter(plain, "trap", bySlug, P);
  assert.equal(rejected.arbiter, "unknown");
  assert.notEqual(rejected.root, "hip-hop");
}

// Scarlxrd — «GRAVESTXNE.»: trap metal is dark-trap. The audio's style is trap (and some
// k-pop from the zero-shot prompt); the artist's prior wins at the style level.
{
  const fused = fuseGenre(
    {
      audio: audio(
        { "hip-hop": 0.7953, pop: 0.1522, electronic: 0.0313 },
        { trap: 0.2708, "k-pop": 0.1514, rage: 0.1373, "dark-trap": 0.08 },
      ),
      artist: prior({ "hip-hop": 1, "dark-trap": 0.76 }),
    },
    bySlug,
    P,
  );
  assert.deepEqual(fusedNodes(fused), ["dark-trap", "hip-hop"]);
  assert.equal(fused.disputed, false, "prior and audio agree: no LLM");
}

// MORGENSHTERN — «Улыбнись, дурак!» (75 s): a dialogue, the old tags put it in trap mixes.
{
  const song = {
    title: "Улыбнись, дурак!",
    duration: 75.2,
    speech: 0.983,
    instrumental: 0.01,
    lyrics:
      "[00:05.63] — Расскажи, что тебя, что тебя беспокоит\n[00:08.37] — Ну грустно, школа, я не знаю языка и всё такое\n" +
      "[00:12.35] — А ты знаешь, что человек настроение только сам себе делает?\n[00:15.92] — Нет, а как это?",
  };
  assert.equal(ruleKind(song).sure, false, "a skit candidate goes to the LLM");
  assert.equal(ruleKind(song).kind, "skit");
  assert.equal(dialogueShare(song.lyrics), 1);
  assert.equal(decideFlags(song, { kind: "skit", lyricsTheme: "other" }).kind, "skit");
  assert.equal(decideFlags(song, null).kind, null, "no answer: undecided, not a song");
  assert.equal(decideFlags(song, { language: "en" }).language, "ru", "sure rules beat the LLM");
}

// An artist nobody knows: the audio and the artist's other songs decide; unsure → no style.
{
  const sources = {
    audio: audio({ electronic: 0.55, ambient: 0.3, pop: 0.15 }, { "edm-breaks": 0.25 }),
    artist: prior({}),
    artistAudio: audio({ electronic: 0.6, ambient: 0.3, pop: 0.1 }, { "edm-breaks": 0.2 }),
  };
  const fused = fuseGenre(sources, bySlug, P);
  assert.equal(fused.bestRoot, "electronic");
  const strict = fuseGenre(sources, bySlug, { ...P, styleMin: 0.99 });
  assert.equal(strict.style, null);
  const nothing = fuseGenre({ audio: audio({ pop: 0.3, rock: 0.3, electronic: 0.4 }, {}) }, bySlug, { ...P, rootMin: 0.9 });
  assert.deepEqual(fusedNodes(nothing), []);
}

// Soundtrack is a use, not a sound: game music that sounds ambient keeps the artist's root.
{
  const fused = fuseGenre(
    {
      audio: audio({ ambient: 0.8, electronic: 0.19 }, {}),
      artist: prior({ soundtrack: 0.9, "game-ambient": 0.8 }),
    },
    bySlug,
    P,
  );
  assert.ok(!fused.vetoed.includes("soundtrack"));
  assert.equal(fused.bestRoot, "soundtrack");
}

// No audio: nothing is vetoed, the priors decide.
assert.deepEqual(fuseGenre({ artist: prior({ rock: 1, "hard-rock": 0.9 }) }, bySlug, P).vetoed, []);

// Flags by rules.
assert.equal(titleKind("Скіт"), "skit");
assert.equal(titleKind("Goodbye (Interlude)"), "interlude");
assert.equal(titleKind("Introvert"), null);
assert.equal(ruleKind({ title: "Intro", duration: 240, speech: 0.1 }).kind, "song");
assert.deepEqual(ruleKind({ title: "Song", duration: 200, speech: 0.9 }), { kind: "song", sure: true, rule: "no sign" });
assert.equal(ruleLanguage({ lyrics: "Я іду додому крізь дощ, і ти їдеш зі мною, ґанок старий, єдиний шлях до тебе" }).language, "uk");
assert.equal(ruleLanguage({ lyrics: "Это был обычный день, мы съели всё и ушли домой, ёлка стоит у окна" }).language, "ru");
assert.equal(ruleLanguage({ lyrics: null, instrumental: 0.9 }).language, "none");
assert.equal(ruleLanguage({ lyrics: null, instrumental: 0.1 }).sure, false);
assert.equal(
  ruleLanguage({ lyrics: "I don't know what you want from me, and it is the end of the night, you and me in the car" }).language,
  "en",
);

console.log("fusion selfcheck ok");
