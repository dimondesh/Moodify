#!/usr/bin/env node
/**
 * Phase 3B: genre fusion, LLM arbiter, language, kind (skit…) and lyrics theme, scored on the
 * golden set. Read-only: nothing is written to the database (the catalog retag is part 3C).
 *
 * Audio of golden songs comes from docs/recs-eval/phase3/audio-oof.jsonl (heads that didn't see
 * the song's artist; embedding/train_heads.py --oof), not from SongFeatures, which were trained on
 * the golden set. Weights and thresholds are tuned on folds 0–4 and scored on folds 5–9 (split by
 * artist, the folds of phase 2).
 *
 *   cd backend && node src/scripts/jobs/retagSongs.js --estimate   # disputed share, size of the LLM run
 *                 node src/scripts/jobs/retagSongs.js --llm        # paid: golden songs only, cached
 *                 node src/scripts/jobs/retagSongs.js --eval       # report docs/recs-eval/<date>-phase3b.md
 *
 * Phase 3C, the catalog (audio from SongFeatures, parameters = DEFAULT_PARAMS, only flash):
 *                 node src/scripts/jobs/retagSongs.js --catalog-llm   # paid, cached, resumable
 *                 node src/scripts/jobs/retagSongs.js --retag         # dry run, report <date>-phase3c.md
 *                 node src/scripts/jobs/retagSongs.js --retag --write # Song.tagsV2 (old genreNodes stay)
 */
import "dotenv/config";
import fs from "node:fs";
import { parseArgs } from "node:util";
import mongoose from "mongoose";
import { Artist } from "../../models/artist.model.js";
import { Album } from "../../models/album.model.js";
import { Song } from "../../models/song.model.js";
import { SongFeatures } from "../../models/songFeatures.model.js";
import { LABEL_MODELS, labelWithModels } from "../../lib/recommendations/geminiLabels.js";
import { NO_STYLE, parseCsv, readGoldenLabels } from "../../lib/recommendations/goldenSet.js";
import { indexNodes, readTaxonomy } from "../../lib/recommendations/taxonomy.js";
import { topRoot, topStyle } from "../../lib/recommendations/artistPriors.js";
import {
  applyArbiter,
  DEFAULT_PARAMS,
  fuseGenre,
  meanProbabilities,
  sourceMasses,
  UNKNOWN,
} from "../../lib/recommendations/fusion.js";
import {
  decideFlags,
  LYRICS_THEMES,
  needsFlagsLlm,
  plainLyrics,
  ruleKind,
  ruleLanguage,
} from "../../lib/recommendations/trackFlags.js";
import {
  answerFields,
  cardOf as cardFrom,
  flagInputOf,
  promptFor as buildPrompt,
  sourcesOf as sourcesFrom,
  tagsFrom,
  TAGGING_MODEL,
} from "../../lib/recommendations/songTags.js";

const DIR = new URL("../../../../docs/recs-eval/", import.meta.url);
const WORK = new URL("phase3/", DIR);
const OOF_FILE = new URL("audio-oof.jsonl", WORK);
const LLM_FILE = new URL("track-llm-cache.json", WORK);
const CATALOG_LLM_FILE = new URL("catalog-llm-cache.json", WORK);
const RESULT_FILE = new URL("fusion-golden.json", WORK);
const BATCH = 20;
const LYRICS_CHARS = 700;
const TUNE_FOLDS = new Set([0, 1, 2, 3, 4]);
/** Thresholds are the lowest that keep at least this precision on the tune folds. */
const ROOT_PRECISION = 0.92;
const STYLE_PRECISION = 0.8;

const { values: args } = parseArgs({
  options: {
    estimate: { type: "boolean" },
    llm: { type: "boolean" },
    eval: { type: "boolean" },
    "catalog-llm": { type: "boolean" },
    retag: { type: "boolean" },
    write: { type: "boolean" },
    theme: { type: "boolean" },
  },
});
const modes = ["estimate", "llm", "eval", "catalog-llm", "retag"].filter((m) => args[m]);
if (modes.length !== 1 || ((args.write || args.theme) && !args.retag && !args["catalog-llm"]) || (args.write && !args.retag)) {
  console.error("Usage: retagSongs.js --estimate | --llm | --eval | --catalog-llm | --retag [--write]");
  process.exit(1);
}
/** The catalog modes take the audio from SongFeatures; golden modes from the out-of-fold file. */
const onCatalog = args.estimate || args["catalog-llm"] || args.retag;

const taxonomy = readTaxonomy();
const bySlug = indexNodes(taxonomy.nodes);
const goldenRows = parseCsv(fs.readFileSync(new URL("golden.csv", DIR), "utf8"));
const golden = readGoldenLabels(goldenRows, bySlug).map((g, i) => ({
  ...g,
  language: goldenRows[i].language.trim().toLowerCase() || null,
}));

await mongoose.connect(process.env.MONGO_URI, { autoIndex: false, autoCreate: false });
const artists = await Artist.find().select("name genreNodes").lean();
const albums = await Album.find().select("title genreNodes").lean();
const songs = await Song.find()
  .select("title artist albumId duration lyrics genreNodes")
  .sort({ _id: 1 })
  .lean();
const stored = onCatalog
  ? await SongFeatures.find().select("song nodes roots speech instrumental").lean()
  : [];
await mongoose.disconnect();

const artistById = new Map(artists.map((a) => [String(a._id), a]));
const albumById = new Map(albums.map((a) => [String(a._id), a]));
const songById = new Map(songs.map((s) => [String(s._id), s]));
const songsOfArtist = new Map();
for (const song of songs) {
  const key = String(song.artist[0]);
  songsOfArtist.set(key, [...(songsOfArtist.get(key) ?? []), song]);
}

const oof = new Map(
  fs
    .readFileSync(OOF_FILE, "utf8")
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line))
    .map((row) => [row.id, row]),
);
/** Audio per song id: out-of-fold for the eval, the stored features for the catalog estimate. */
const audioOf = onCatalog
  ? new Map(stored.map((f) => [String(f.song), f]))
  : oof;

/** The first artist with a prior: a feature's artist knows nothing about the song's genre. */
const artistPrior = (song) =>
  song.artist.map((id) => artistById.get(String(id))?.genreNodes).find((p) => p?.length) ?? null;

const sourcesOf = (song) => {
  const id = String(song._id);
  const otherAudio = (songsOfArtist.get(String(song.artist[0])) ?? [])
    .filter((s) => String(s._id) !== id)
    .map((s) => audioOf.get(String(s._id)))
    .filter(Boolean);
  return sourcesFrom(
    {
      audio: audioOf.get(id),
      artistPrior: artistPrior(song),
      albumPrior: albumById.get(String(song.albumId))?.genreNodes,
      otherAudio,
      oldTags: song.genreNodes,
    },
    bySlug,
  );
};

const flagInput = (song) => flagInputOf(song, audioOf.get(String(song._id)));

// --- the golden songs that can be scored ---

const scored = golden
  .filter((g) => g.root && songById.has(g.id) && oof.has(g.id))
  .map((g) => ({ g, song: songById.get(g.id), fold: oof.get(g.id).fold }))
  .map((row) => ({ ...row, tune: TUNE_FOLDS.has(row.fold), sources: sourcesOf(row.song) }));

// --- LLM: arbiter for the genre, plus language, kind and lyrics theme ---

const cardOf = (song, fused, withLyrics = true) =>
  cardFrom(
    {
      song,
      withLyrics,
      artistNames: song.artist.map((id) => artistById.get(String(id))?.name).filter(Boolean),
      albumTitle: albumById.get(String(song.albumId))?.title,
      artistPrior: artistPrior(song),
      albumPrior: albumById.get(String(song.albumId))?.genreNodes,
      audio: audioOf.get(String(song._id)),
    },
    fused,
  );

const promptFor = (batch) => buildPrompt(taxonomy, batch);
const fields = answerFields(bySlug);

const PARAMS_FILE = new URL("fusion-params.json", WORK);
/** Parameters tuned by the last --eval, else the defaults. */
const tunedParams = () =>
  fs.existsSync(PARAMS_FILE)
    ? { ...DEFAULT_PARAMS, ...JSON.parse(fs.readFileSync(PARAMS_FILE, "utf8")).params }
    : DEFAULT_PARAMS;

/** Every golden song gets the question, also undisputed ones: the eval picks the threshold. */
const llmItems = () =>
  scored.map(({ song, sources }) => ({
    key: String(song._id),
    card: cardOf(song, fuseGenre(sources, bySlug, tunedParams())),
  }));

// --- tuning ---

const percent = (part, whole) => (whole ? `${Math.round((part / whole) * 100)}%` : "—");
const share = (part, whole) => (whole ? Math.round((part / whole) * 1000) / 1000 : null);

const forcedRoot = (rows, params) =>
  share(rows.filter((r) => fuseGenre(r.sources, bySlug, params).bestRoot === r.g.root).length, rows.length);
const styledRows = (rows) => rows.filter((r) => r.g.style && r.g.style !== NO_STYLE);
const forcedStyle = (rows, params) => {
  const styled = styledRows(rows);
  return share(styled.filter((r) => fuseGenre(r.sources, bySlug, params).bestStyle === r.g.style).length, styled.length);
};

const grid = (axes) =>
  Object.entries(axes).reduce(
    (combos, [name, values]) => combos.flatMap((c) => values.map((v) => ({ ...c, [name]: v }))),
    [{}],
  );

/** Best weights on the tune folds; ties go to the first (smaller weights, old tags off). */
const tuneWeights = (rows) => {
  let params = { ...DEFAULT_PARAMS };
  let best = -1;
  for (const root of grid({ audio: [1], artist: [0.5, 1, 2, 3], album: [0, 0.5, 1], artistAudio: [0, 0.5, 1, 2], oldTags: [0, 0.25, 0.5] })) {
    const score = forcedRoot(rows, { ...params, root });
    if (score > best) [best, params] = [score, { ...params, root }];
  }
  best = -1;
  for (const veto of grid({ veto: [0.01, 0.02], vetoOverride: [2, 1, 0.66], vetoExempt: [[], ["soundtrack"]] })) {
    const score = forcedRoot(rows, { ...params, ...veto });
    if (score > best) [best, params] = [score, { ...params, ...veto }];
  }
  best = -1;
  for (const style of grid({ audio: [0.5, 1], artist: [1, 2, 4], album: [0, 1], artistAudio: [0, 0.5, 1], oldTags: [0, 0.5] })) {
    const score = forcedStyle(rows, { ...params, style });
    if (score > best) [best, params] = [score, { ...params, style }];
  }
  return params;
};

/** Lowest threshold whose kept answers are right at least `precision` of the time. */
const lowestThreshold = (points, precision) => {
  const steps = [...new Set(points.map((p) => p.confidence))].sort((a, b) => a - b);
  for (const t of steps) {
    const kept = points.filter((p) => p.confidence >= t);
    if (kept.length && kept.filter((p) => p.right).length / kept.length >= precision) return t;
  }
  return 1;
};

const tuneThresholds = (rows, params) => {
  const fused = rows.map((r) => ({ r, f: fuseGenre(r.sources, bySlug, params) }));
  const rootMin = lowestThreshold(
    fused.map(({ r, f }) => ({ confidence: f.rootConfidence, right: f.bestRoot === r.g.root })),
    ROOT_PRECISION,
  );
  const styleMin = lowestThreshold(
    fused
      .filter(({ r, f }) => f.bestRoot === r.g.root && r.g.style)
      .map(({ r, f }) => ({
        // The style confidence of a song whose root is kept.
        confidence: f.rootConfidence >= rootMin ? f.styleConfidence : 0,
        right: f.bestStyle === r.g.style,
      })),
    STYLE_PRECISION,
  );
  return { ...params, rootMin, styleMin };
};

// --- scoring ---

const scoreGenre = (rows, decide) => {
  const out = rows.map((r) => ({ r, d: decide(r) }));
  const rootSet = out.filter((o) => o.d.root);
  const rootRight = rootSet.filter((o) => o.d.root === o.r.g.root).length;
  const withStyleLabel = out.filter((o) => o.r.g.style);
  const styleSet = withStyleLabel.filter((o) => o.d.style);
  const styleRight = styleSet.filter((o) => o.d.style === o.r.g.style).length;
  const styledLabel = withStyleLabel.filter((o) => o.r.g.style !== NO_STYLE);
  return {
    n: rows.length,
    rootCoverage: share(rootSet.length, rows.length),
    rootPrecision: share(rootRight, rootSet.length),
    rootAccuracy: share(rootRight, rows.length),
    styleCoverage: share(styleSet.length, withStyleLabel.length),
    stylePrecision: share(styleRight, styleSet.length),
    styleAccuracy: share(
      styledLabel.filter((o) => o.d.style === o.r.g.style).length,
      styledLabel.length,
    ),
  };
};

const fixed = (root, style) => ({ root, style });
const baselines = {
  "Старые теги": (r) => fixed(r.song.genreNodes?.at(-1) ?? null, r.song.genreNodes?.length > 1 ? r.song.genreNodes[0] : null),
  "Приор артиста": (r) => {
    const prior = artistPrior(r.song) ?? [];
    return fixed(topRoot(prior, bySlug), topStyle(prior, bySlug));
  },
  "Только аудио (top-1)": (r) => {
    const f = fuseGenre({ audio: r.sources.audio }, bySlug, { ...DEFAULT_PARAMS, rootMin: 0, styleMin: 0 });
    return fixed(f.bestRoot, f.bestStyle);
  },
};

const genreRow = (name, s) =>
  `| ${name} | ${s.n} | ${percent(s.rootCoverage * s.n, s.n)} | ${s.rootPrecision ?? "—"} | ${s.rootAccuracy} | ${percent(s.styleCoverage * 100, 100)} | ${s.stylePrecision ?? "—"} | ${s.styleAccuracy} |`;

const evaluate = () => {
  const answers = fs.existsSync(LLM_FILE) ? JSON.parse(fs.readFileSync(LLM_FILE, "utf8")) : null;
  const tune = scored.filter((r) => r.tune);
  const test = scored.filter((r) => !r.tune);
  const weights = tuneWeights(tune);
  let params = tuneThresholds(tune, weights);

  // Dispute thresholds and the arbiter model: best root+style accuracy on the tune folds.
  const answerOf = (model, r) => answers?.[model]?.[String(r.song._id)];
  const withArbiter = (p, model) => (r) =>
    applyArbiter(fuseGenre(r.sources, bySlug, p), answerOf(model, r)?.genre, bySlug, p);
  const objective = (s) => s.rootAccuracy + s.styleAccuracy - 0.5 * (1 - s.rootPrecision);
  let arbiterModel = null;
  const sweep = [];
  if (answers) {
    let best = objective(scoreGenre(tune, (r) => fuseGenre(r.sources, bySlug, params)));
    let chosen = { ...params, disputeRoot: 0, disputeStyle: 0 };
    for (const model of LABEL_MODELS) {
      for (const disputeRoot of [0, 0.4, 0.5, 0.6, 0.7, 0.8]) {
        for (const disputeStyle of [0, 0.3, 0.4, 0.5, 0.6, 0.7]) {
          for (const arbiterConfidence of new Set([params.rootMin, Math.max(params.rootMin, params.styleMin)])) {
            const p = { ...params, disputeRoot, disputeStyle, arbiterConfidence };
            const s = scoreGenre(tune, withArbiter(p, model));
            const disputed = tune.filter((r) => fuseGenre(r.sources, bySlug, p).disputed).length;
            sweep.push({ model, disputeRoot, disputeStyle, arbiterConfidence, disputed: share(disputed, tune.length), ...s });
            if (objective(s) > best + 1e-9) [best, chosen, arbiterModel] = [objective(s), p, model];
          }
        }
      }
    }
    params = chosen;
  } else {
    params = { ...params, disputeRoot: 0, disputeStyle: 0 };
  }

  const final = arbiterModel ? withArbiter(params, arbiterModel) : (r) => fuseGenre(r.sources, bySlug, params);
  const noArbiter = (r) => fuseGenre(r.sources, bySlug, params);
  const disputedShare = (rows) => share(rows.filter((r) => noArbiter(r).disputed).length, rows.length);

  const genreTable = (rows) =>
    [
      ...Object.entries(baselines).map(([name, decide]) => genreRow(name, scoreGenre(rows, decide))),
      genreRow("Fusion без арбитра", scoreGenre(rows, noArbiter)),
      ...(arbiterModel ? [genreRow(`Fusion + арбитр (${arbiterModel})`, scoreGenre(rows, final))] : []),
    ].join("\n");

  // Flags
  const flagRows = scored.map((r) => {
    const input = flagInput(r.song);
    const answer = arbiterModel ? answerOf(arbiterModel, r) : null;
    return {
      r,
      lang: ruleLanguage(input),
      kind: ruleKind(input),
      decided: decideFlags(input, answer),
      answers: LABEL_MODELS.map((m) => answerOf(m, r)),
    };
  });
  const langRows = flagRows.filter((f) => f.r.g.language);
  const sureLang = langRows.filter((f) => f.lang.sure);
  const langLine = (name, pick, rows = langRows) => {
    const said = rows.filter((f) => pick(f));
    return `| ${name} | ${percent(said.length, rows.length)} | ${share(said.filter((f) => pick(f) === f.r.g.language).length, said.length) ?? "—"} |`;
  };
  const isSkitKind = (kind) => kind && kind !== "song";
  const skitLine = (name, pick) => {
    const rows = flagRows.filter((f) => f.r.g.isSkit != null);
    const tp = rows.filter((f) => isSkitKind(pick(f)) && f.r.g.isSkit).length;
    const fp = rows.filter((f) => isSkitKind(pick(f)) && !f.r.g.isSkit).length;
    const fn = rows.filter((f) => !isSkitKind(pick(f)) && f.r.g.isSkit).length;
    return `| ${name} | ${tp} | ${fp} | ${fn} | ${share(tp, tp + fp) ?? "—"} | ${share(tp, tp + fn) ?? "—"} |`;
  };
  const themes = (model) => {
    const counts = {};
    for (const f of flagRows) {
      const t = answerOf(model, f.r)?.lyricsTheme;
      if (t && plainLyrics(f.r.song.lyrics)) counts[t] = (counts[t] ?? 0) + 1;
    }
    return LYRICS_THEMES.map((t) => `${t} ${counts[t] ?? 0}`).join(", ");
  };
  const themeAgree = () => {
    const rows = flagRows.filter((f) => plainLyrics(f.r.song.lyrics) && f.answers.every(Boolean));
    return `${rows.filter((f) => f.answers[0].lyricsTheme === f.answers[1].lyricsTheme).length} из ${rows.length}`;
  };

  // Per-song results for inspection.
  const results = scored.map((r) => {
    const f = final(r);
    return {
      id: r.g.id,
      artist: artistById.get(String(r.song.artist[0]))?.name,
      title: r.song.title,
      fold: r.fold,
      golden: { root: r.g.root, style: r.g.style, language: r.g.language, isSkit: r.g.isSkit },
      fused: { root: f.root, style: f.style, rootConfidence: f.rootConfidence, styleConfidence: f.styleConfidence, disputed: f.disputed, arbiter: f.arbiter ?? null, vetoed: f.vetoed },
      flags: flagRows.find((x) => x.r === r).decided,
      answers: Object.fromEntries(LABEL_MODELS.map((m) => [m, answerOf(m, r) ?? null])),
    };
  });
  fs.writeFileSync(RESULT_FILE, JSON.stringify(results, null, 1));
  const wrong = results.filter((x) => x.fold >= 5).filter((x) => x.fused.root && x.fused.root !== x.golden.root);

  const sweepTop = sweep
    .filter((s) => s.model === arbiterModel)
    .sort((a, b) => objective(b) - objective(a))
    .slice(0, 8)
    .map((s) => `| ${s.disputeRoot} | ${s.disputeStyle} | ${s.arbiterConfidence} | ${percent(s.disputed * 100, 100)} | ${s.rootPrecision} | ${s.rootAccuracy} | ${s.stylePrecision} | ${s.styleAccuracy} |`);

  const header = "| Способ | Треков | Корень ставится | Точность корня | root верно из всех | Стиль ставится | Точность стиля | style верно из стилевых |\n|---|---|---|---|---|---|---|---|";
  const text = `# Фаза 3B: fusion и арбитр

Golden: ${scored.length} треков с корнем и OOF-аудио (аудио от голов, не видевших артиста). Подбор на фолдах 0–4 (${tune.length}), итог на 5–9 (${test.length}), разбиение по артистам.

## Подобранные параметры (на фолдах 0–4)

- Веса корня: ${JSON.stringify(params.root)}; веса стиля: ${JSON.stringify(params.style)}.
- Порог корня ${params.rootMin} (точность ≥ ${ROOT_PRECISION} на подборе), стиля ${params.styleMin} (≥ ${STYLE_PRECISION}).
- Вето: p корня по аудио < ${params.veto}, кроме ${JSON.stringify(params.vetoExempt)} и корней, в которых приор артиста уверен на ≥ ${params.vetoOverride}. Отсекает верный корень у ${scored.filter((r) => fuseGenre(r.sources, bySlug, params).vetoed.includes(r.g.root)).length} из ${scored.length} golden.
- Арбитр: ${arbiterModel ?? "ответов LLM нет, без арбитра"}; спорный, если уверенность корня < ${params.disputeRoot} или стиля < ${params.disputeStyle}; принятый ответ получает уверенность ${params.arbiterConfidence}.
- Доля спорных: golden ${percent(disputedShare(scored) * 100, 100)}.

## Жанр: итог на фолдах 5–9

${header}
${genreTable(test)}

## Жанр: фолды 0–4 (на них подбиралось)

${header}
${genreTable(tune)}

«Корень ставится» — доля треков с корнем выше порога, «точность» — среди поставленных, «верно из всех» — пустой ответ считается ошибкой. У старых тегов и приора порогов нет.

${sweepTop.length ? `## Пороги спора (фолды 0–4, лучшие 8)\n\n| Корень < | Стиль < | Уверенность ответа | Спорных | Точность корня | root из всех | Точность стиля | style из стилевых |\n|---|---|---|---|---|---|---|---|\n${sweepTop.join("\n")}\n` : ""}
## Язык (все ${langRows.length} golden с языком)

| Способ | Отвечает | Точность |
|---|---|---|
${langLine("Правила (уверенные)", (f) => (f.lang.sure ? f.lang.language : null))}
${LABEL_MODELS.map((m, i) => langLine(`LLM ${m}`, (f) => f.answers[i]?.language)).join("\n")}
${langLine("LLM там, где правила не уверены", (f) => (f.lang.sure ? null : f.decided.language), langRows.filter((f) => !f.lang.sure))}
${langLine("Итог (правила + LLM)", (f) => f.decided.language)}

Правила уверены у ${percent(sureLang.length, langRows.length)} треков.

## Скиты, интро, интерлюдии (golden isSkit)

| Способ | Верно найдено | Ложные | Пропущены | Точность | Полнота |
|---|---|---|---|---|---|
${skitLine("Кандидаты правил", (f) => f.kind.kind)}
${LABEL_MODELS.map((m, i) => skitLine(`LLM ${m} (все треки)`, (f) => f.answers[i]?.kind)).join("\n")}
${skitLine("Итог (кандидаты → LLM)", (f) => f.decided.kind)}

## Тема текста (разметки нет)

${LABEL_MODELS.map((m) => `- ${m}: ${themes(m)}`).join("\n")}
- Модели согласны: ${themeAgree()}.

## Ошибки корня на фолдах 5–9 (до 20)

| Артист | Трек | Golden | Fusion | Уверенность | Арбитр |
|---|---|---|---|---|---|
${wrong.slice(0, 20).map((x) => `| ${x.artist} | ${x.title} | ${x.golden.root}/${x.golden.style ?? "—"} | ${x.fused.root}/${x.fused.style ?? "—"} | ${x.fused.rootConfidence} | ${x.fused.arbiter ?? "—"} |`).join("\n")}

Все треки: \`phase3/fusion-golden.json\`.
`;
  const file = new URL(`${new Date().toISOString().slice(0, 10)}-phase3b.md`, DIR);
  fs.writeFileSync(file, text);
  fs.writeFileSync(PARAMS_FILE, JSON.stringify({ params, arbiterModel }, null, 1));
  console.log(text);
  console.log(`Report: ${file.pathname}`);
};

// --- estimate on the whole catalog (stored features, in-sample: only the size matters) ---

const estimate = () => {
  const params = tunedParams();
  const rows = songs.filter((s) => audioOf.has(String(s._id)));
  const disputed = rows.filter((s) => fuseGenre(sourcesOf(s), bySlug, params).disputed);
  const flagged = rows.filter((s) => needsFlagsLlm(flagInput(s)));
  const unsureLang = rows.filter((s) => !ruleLanguage(flagInput(s)).sure);
  const skitCandidates = rows.filter((s) => !ruleKind(flagInput(s)).sure);
  const asked = rows.filter((s) => disputed.includes(s) || flagged.includes(s));
  let chars = 0;
  for (let i = 0; i < asked.length; i += BATCH) {
    chars += promptFor(
      asked.slice(i, i + BATCH).map((s) => ({ card: cardOf(s, fuseGenre(sourcesOf(s), bySlug, params)) })),
    ).length;
  }
  console.log(
    [
      `Catalog ${rows.length} songs with features. Disputed genre: ${disputed.length} (${percent(disputed.length, rows.length)}).`,
      `Language unsure by rules: ${unsureLang.length}; skit candidates: ${skitCandidates.length}; with lyrics (theme): ${rows.filter((s) => plainLyrics(s.lyrics)).length}.`,
      `Asked the LLM: ${asked.length}, ${Math.ceil(asked.length / BATCH)} requests per model, ~${Math.round(chars / 3 / 1000)}k input tokens per model.`,
      `Golden (--llm): ${scored.length} songs, ~${Math.round(llmItems().reduce((n, i) => n + JSON.stringify(i.card).length, 0) / 3 / 1000 + (Math.ceil(scored.length / BATCH) * 6))}k input tokens per model.`,
    ].join("\n"),
  );
};

// --- catalog retag (3C): only flash, answers cached, nothing is written without --write ---

/** Songs with stored audio features: the only ones that can be tagged. */
const catalogRows = () =>
  songs
    .filter((s) => audioOf.has(String(s._id)))
    .map((song) => ({ song, sources: sourcesOf(song), flagInput: flagInput(song) }));

/** Without --theme the lyrics theme is not asked (the big part of the cost): only what rules and fusion can't settle. */
const needsAsking = (r, params) =>
  fuseGenre(r.sources, bySlug, params).disputed ||
  (args.theme
    ? needsFlagsLlm(r.flagInput)
    : !ruleLanguage(r.flagInput).sure || !ruleKind(r.flagInput).sure);
/** The excerpt is shown for the theme, to the arbiter of a disputed genre (as in 3B), or when the rules can't tell the language. */
const showLyrics = (r, params) =>
  args.theme || !ruleLanguage(r.flagInput).sure || fuseGenre(r.sources, bySlug, params).disputed;

const asking = (rows, params) => rows.filter((r) => needsAsking(r, params));

const catalogLlm = async () => {
  const params = tunedParams();
  const items = asking(catalogRows(), params).map((r) => ({
    key: String(r.song._id),
    card: cardOf(r.song, fuseGenre(r.sources, bySlug, params), showLyrics(r, params)),
  }));
  console.log(`Asking ${TAGGING_MODEL}: ${items.length} songs (cached answers are skipped).`);
  fs.mkdirSync(WORK, { recursive: true });
  await labelWithModels({ items, promptFor, fields, cacheFile: CATALOG_LLM_FILE, batchSize: BATCH, models: [TAGGING_MODEL] });
};

const tally = (values) => {
  const counts = {};
  for (const v of values) counts[v ?? "—"] = (counts[v ?? "—"] ?? 0) + 1;
  return Object.entries(counts).sort((a, b) => b[1] - a[1]).map(([k, n]) => `${k} ${n}`).join(", ");
};

const retag = async () => {
  const params = tunedParams();
  const answers = fs.existsSync(CATALOG_LLM_FILE)
    ? (JSON.parse(fs.readFileSync(CATALOG_LLM_FILE, "utf8"))[TAGGING_MODEL] ?? {})
    : {};
  const rows = catalogRows().map((r) => ({
    ...r,
    asked: needsAsking(r, params),
    tags: tagsFrom({ ...r, answer: answers[String(r.song._id)] ?? null, theme: !!args.theme }, bySlug, params),
  }));
  const unanswered = rows.filter((r) => r.asked && !answers[String(r.song._id)]);
  const withRoot = rows.filter((r) => r.tags.nodes.length);
  const styled = rows.filter((r) => r.tags.nodes.length > 1);
  const changedRoot = rows.filter((r) => r.song.genreNodes?.at(-1) !== r.tags.nodes.at(-1));
  const lines = [
    `# Фаза 3C: ретег каталога (${new Date().toISOString().slice(0, 10)})`,
    "",
    `Треков с признаками: ${rows.length} из ${songs.length}. Спросили LLM (${TAGGING_MODEL}): ${rows.filter((r) => r.asked).length}, ответа нет: ${unanswered.length}.`,
    `Корень поставлен: ${percent(withRoot.length, rows.length)}, стиль: ${percent(styled.length, rows.length)}. Корень отличается от старых тегов: ${percent(changedRoot.length, rows.length)}.`,
    `Арбитр: ${tally(rows.map((r) => (r.tags.arbiter ? (r.tags.arbiter === UNKNOWN ? UNKNOWN : "выбрал") : null)))}.`,
    `Корни: ${tally(rows.map((r) => r.tags.nodes.at(-1)))}.`,
    `Язык: ${tally(rows.map((r) => r.tags.language))}.`,
    `Тип: ${tally(rows.map((r) => r.tags.kind))}.`,
    `Тема текста: ${tally(rows.map((r) => r.tags.lyricsTheme))}.`,
    "",
    "## Выборка (20 случайных; старые → новые)",
    "",
    ...[...rows]
      .sort(() => Math.random() - 0.5)
      .slice(0, 20)
      .map((r) => `- ${artistById.get(String(r.song.artist[0]))?.name} — ${r.song.title}: ${JSON.stringify(r.song.genreNodes ?? [])} → ${JSON.stringify(r.tags.nodes)} (${r.tags.rootConfidence}/${r.tags.styleConfidence}${r.tags.arbiter ? ", арбитр " + r.tags.arbiter : ""}), ${r.tags.language}, ${r.tags.kind}, ${r.tags.lyricsTheme}`),
    "",
  ];
  const report = new URL(`${new Date().toISOString().slice(0, 10)}-phase3c.md`, DIR);
  fs.writeFileSync(report, lines.join("\n"));
  console.log(lines.slice(0, 9).join("\n"));
  console.log(`Report: ${report.pathname}`);

  if (!args.write) return console.log("Dry run: nothing written. --write to save tagsV2.");
  if (unanswered.length) {
    return console.error(`${unanswered.length} songs have no LLM answer yet: run --catalog-llm first.`);
  }
  await mongoose.connect(process.env.MONGO_URI, { autoIndex: false, autoCreate: false });
  const result = await Song.bulkWrite(
    rows.map((r) => ({ updateOne: { filter: { _id: r.song._id }, update: { $set: { tagsV2: r.tags } } } })),
    { ordered: false },
  );
  console.log(`Written tagsV2: ${result.modifiedCount} modified of ${rows.length}.`);
  await mongoose.disconnect();
};

if (args.estimate) estimate();
else if (args["catalog-llm"]) await catalogLlm();
else if (args.retag) await retag();
else if (args.llm) {
  fs.mkdirSync(WORK, { recursive: true });
  await labelWithModels({ items: llmItems(), promptFor, fields, cacheFile: LLM_FILE, batchSize: BATCH });
} else evaluate();
