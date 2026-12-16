#!/usr/bin/env node
/**
 * Read-only: measures tags, audio vectors, mixes and hubs against docs/recs-eval/golden.csv.
 * Writes docs/recs-eval/<date>-phase<n>.md (and .json with the same numbers), prints a short table.
 *
 *   cd backend && node src/scripts/jobs/recsEval.js --phase=0 \
 *     --before=2026-12-13-mixes-before.json --after=2026-12-13-mixes-after.json [--confirmed]
 *
 * --before / --after are snapshotMixes.js files in docs/recs-eval. --confirmed: a person has
 * checked golden.csv; without it the report says the numbers are a draft.
 * --replaced: --after holds new mixes with new ids (previewDailyMixes.js); every mix in it is
 * compared with the --before mixes of the same type and user, not by id.
 */
import "dotenv/config";
import fs from "node:fs";
import { parseArgs } from "node:util";
import mongoose from "mongoose";
import { Song } from "../../models/song.model.js";
import { Hub } from "../../models/hub.model.js";
import { LikedSong } from "../../models/likedSong.model.js";
import { ListenHistory } from "../../models/listenHistory.model.js";
import "../../models/artist.model.js";
import "../../models/genre.model.js";
import { MIN_DURATION_SEC as MIX_MIN_DURATION_SEC } from "../../lib/recommendations/mixBuilder.js";
import {
  legacyRootOf,
  NO_STYLE,
  parseCsv,
  readGoldenLabels,
} from "../../lib/recommendations/goldenSet.js";
import { indexNodes, readTaxonomy, songGenreNodes } from "../../lib/recommendations/taxonomy.js";
import { readTagMapping } from "../../lib/recommendations/tagMapping.js";
import {
  accuracy,
  knnRoot,
  mean,
  mixMetrics,
  normalize,
  precisionRecall,
  referenceRoots,
  summarizeMixes,
} from "../../lib/recommendations/evalMetrics.js";

const DIR = new URL("../../../../docs/recs-eval/", import.meta.url);
const MIX_TYPES = ["PERSONAL_MIX", "GENRE_MIX", "MOOD_MIX"];
const WORST_MIXES = 15;

const { values: args } = parseArgs({
  options: {
    phase: { type: "string" },
    before: { type: "string" },
    after: { type: "string" },
    confirmed: { type: "boolean", default: false },
    replaced: { type: "boolean", default: false },
  },
});
if (!args.phase || !args.before || !args.after) {
  console.error("Usage: recsEval.js --phase=<n> --before=<snapshot.json> --after=<snapshot.json> [--confirmed] [--replaced]");
  process.exit(1);
}
const read = (name) => fs.readFileSync(new URL(name, DIR), "utf8");
const taxonomy = readTaxonomy();
const nodes = indexNodes(taxonomy.nodes);
const { genreTargets } = readTagMapping(taxonomy);
const goldenRows = parseCsv(read("golden.csv"));
const golden = readGoldenLabels(goldenRows, nodes);
// draftGoldenStyles.js marks the rows to look at; a person clears the mark.
const uncheckedStyles = goldenRows.filter((r) => r.styleCheck === "check").length;
const snapshots = { before: JSON.parse(read(args.before)), after: JSON.parse(read(args.after)) };

await mongoose.connect(process.env.MONGO_URI, { autoIndex: false, autoCreate: false });
const docs = await Song.find()
  .select("title artist duration genres audioFeatures.embedding")
  .populate("artist", "name")
  .populate("genres", "name")
  .lean();
const hubs = await Hub.find().select("name localizedNames").lean();
const userIds = [...new Set(snapshots.after.mixes.map((m) => m.madeFor).filter(Boolean))];
const likes = await LikedSong.find({ user: { $in: userIds } }).select("user song likedAt").lean();
const listens = await ListenHistory.find({ user: { $in: userIds } })
  .select("user song listenedAt")
  .lean();
await mongoose.disconnect();

const songs = docs.map((d) => ({
  id: String(d._id),
  name: `${d.artist.map((a) => a.name).join(", ")} — ${d.title}`,
  artistIds: d.artist.map((a) => String(a._id)),
  duration: d.duration,
  legacyRoot: legacyRootOf(d.genres.map((g) => g.name)),
  // Old tags through the tag mapping: what Song.genreNodes holds until phase 3.
  treeNodes: songGenreNodes(d.genres.map((g) => g.name), genreTargets, nodes),
  vector: d.audioFeatures?.embedding?.length ? normalize(d.audioFeatures.embedding) : null,
}));
const songById = new Map(songs.map((s) => [s.id, s]));
const withVector = songs.filter((s) => s.vector);

// --- tags and vectors on the golden set ---

const labelled = golden.filter((g) => songById.has(g.id));
const goldenRoots = new Map(labelled.filter((g) => g.root).map((g) => [g.id, g.root]));
// Judged against the hand labels, so these must not contain them.
const unaidedRoots = referenceRoots(songs);

const countBy = (items, key) => {
  const counts = new Map();
  for (const item of items) counts.set(key(item), (counts.get(key(item)) || 0) + 1);
  return counts;
};
const catalogSizes = countBy(songs, (s) => s.legacyRoot);
const goldenSizes = countBy(
  labelled.filter((g) => g.root),
  (g) => songById.get(g.id).legacyRoot,
);

const PREDICTORS = {
  "Старые теги": (s) => s.legacyRoot,
  "Старые теги + большинство артиста": (s) => unaidedRoots.get(s.id),
  "MusiCNN, 10 соседей": (s) =>
    s.vector ? knnRoot(s, withVector, unaidedRoots) : null,
};
const tagRows = Object.entries(PREDICTORS).map(([name, predict]) => {
  const pairs = labelled.map((g) => {
    const song = songById.get(g.id);
    return {
      expected: g.root,
      predicted: g.root ? predict(song) : null,
      weight: catalogSizes.get(song.legacyRoot) / (goldenSizes.get(song.legacyRoot) || 1),
    };
  });
  return {
    name,
    golden: accuracy(pairs.map(({ weight: _weight, ...p }) => p)),
    catalog: accuracy(pairs),
    byRoot: Object.fromEntries(
      [...new Set(goldenRoots.values())].map((root) => [
        root,
        accuracy(pairs.filter((p) => p.expected === root).map(({ weight: _weight, ...p }) => p)),
      ]),
    ),
  };
});

const skitRule = precisionRecall(
  labelled.map((g) => ({
    expected: g.isSkit,
    predicted: songById.get(g.id).duration < MIX_MIN_DURATION_SEC,
  })),
);

// --- styles: the same, one level down ---

const treeStyle = (s) => (s.treeNodes.length > 1 ? s.treeNodes[0] : NO_STYLE);
const styleByTags = new Map(songs.map((s) => [s.id, treeStyle(s)]));
const STYLE_PREDICTORS = {
  "Старые теги → дерево": (s) => styleByTags.get(s.id),
  "MusiCNN, 10 соседей": (s) => (s.vector ? knnRoot(s, withVector, styleByTags) : null),
};
const styled = labelled.filter((g) => g.style);
const styleRows = Object.entries(STYLE_PREDICTORS).map(([name, predict]) => {
  const pairs = styled.map((g) => ({ expected: g.style, predicted: predict(songById.get(g.id)) }));
  return {
    name,
    all: accuracy(pairs),
    withStyle: accuracy(pairs.filter((p) => p.expected !== NO_STYLE)),
  };
});
const rootByTree = accuracy(
  labelled.map((g) => ({ expected: g.root, predicted: songById.get(g.id).treeNodes.at(-1) ?? null })),
);

// --- audio v2: written by embedding/train_heads.py, on songs whose artists it did not see ---

const V2_FILE = new URL("phase2/heads-eval.json", DIR);
const audioV2 = fs.existsSync(V2_FILE) ? JSON.parse(fs.readFileSync(V2_FILE, "utf8")) : null;

// --- mixes ---

const roots = referenceRoots(songs, goldenRoots);
const goldenSkits = new Map(labelled.map((g) => [g.id, g.isSkit]));
const isSkit = (s) => goldenSkits.get(s.id) ?? s.duration < MIX_MIN_DURATION_SEC;

const judge = (mix) => ({
  ...mixMetrics(
    mix.songs
      .map((id) => songById.get(id))
      .filter(Boolean)
      .map((s) => ({ id: s.id, root: roots.get(s.id), vector: s.vector, isSkit: isSkit(s) })),
  ),
  id: mix._id,
  type: mix.type,
  name: `${mix.title}${mix.sourceName && mix.type === "PERSONAL_MIX" ? ` (${mix.sourceName})` : ""}`,
});

// Mixes that were too small to rebuild kept their old songs: they say nothing about the change.
const songsBefore = new Map(snapshots.before.mixes.map((m) => [m._id, m.songs.join()]));
const ownerKey = (m) => `${m.type}:${m.madeFor ?? ""}`;
const replacedOwners = new Set(snapshots.after.mixes.map(ownerKey));
const rebuilt = new Set(
  args.replaced
    ? [
        ...snapshots.after.mixes.map((m) => m._id),
        ...snapshots.before.mixes.filter((m) => replacedOwners.has(ownerKey(m))).map((m) => m._id),
      ]
    : snapshots.after.mixes
        .filter((m) => songsBefore.has(m._id) && songsBefore.get(m._id) !== m.songs.join())
        .map((m) => m._id),
);
if (args.replaced) {
  snapshots.before.mixes = snapshots.before.mixes.filter((m) => replacedOwners.has(ownerKey(m)));
}
const judged = {
  before: snapshots.before.mixes.map(judge),
  after: snapshots.after.mixes.map(judge),
};
const mixRows = [
  ...MIX_TYPES.map((type) => [type, (m) => m.type === type && rebuilt.has(m.id)]),
  ["Все перегенерированные", (m) => rebuilt.has(m.id)],
  ["Все миксы в базе", () => true],
].map(([name, test]) => ({
  name,
  before: summarizeMixes(judged.before.filter(test)),
  after: summarizeMixes(judged.after.filter(test)),
}));

const worst = judged.after
  .filter((m) => rebuilt.has(m.id) && m.outliers.length)
  .sort((a, b) => b.outlierShare - a.outlierShare || a.coherence - b.coherence)
  .slice(0, WORST_MIXES);

// --- novelty of the daily mixes: the same users before and after ---

const before = (docsOfUser, dateField, moment) =>
  docsOfUser.filter((d) => d[dateField] < moment).map((d) => `${d.user}:${d.song}`);
const noveltyOf = (snapshot, previous) => {
  const moment = new Date(snapshot.takenAt);
  const known = new Set([
    ...before(likes, "likedAt", moment),
    ...before(listens, "listenedAt", moment),
  ]);
  const personalSongs = (mixes) =>
    mixes
      .filter((m) => m.type === "PERSONAL_MIX" && rebuilt.has(m._id))
      .flatMap((m) => m.songs.map((id) => `${m.madeFor}:${id}`));
  const own = personalSongs(snapshot.mixes);
  const seen = previous && new Set(personalSongs(previous.mixes));
  return {
    unfamiliar: mean(own.map((key) => (known.has(key) ? 0 : 1))),
    repeated: seen ? mean(own.map((key) => (seen.has(key) ? 1 : 0))) : null,
  };
};
const novelty = {
  before: noveltyOf(snapshots.before),
  after: noveltyOf(snapshots.after, snapshots.before),
};

// --- hubs ---

const hubLabels = Object.fromEntries(
  ["en", "ru", "uk"].map((lang) => {
    const counts = countBy(hubs, (h) => (h.localizedNames?.[lang] || h.name).toLowerCase());
    return [lang, [...counts].filter(([, n]) => n > 1).map(([label, n]) => `${label} ×${n}`)];
  }),
);

// --- report ---

const num = (value) => (value == null ? "—" : value.toFixed(2));
const table = (header, rows) =>
  [header, header.map(() => "---"), ...rows].map((cells) => `| ${cells.join(" | ")} |`).join("\n");
const change = (row, field) => `${num(row.before[field])} → ${num(row.after[field])}`;
const songName = (id) => songById.get(id).name.replaceAll("|", "/");

const status = args.confirmed
  ? "проверен пользователем"
  : "ЧЕРНОВИК Gemini, пользователь его ещё не проверил: цифры предварительные";
const unknown = labelled.length - goldenRoots.size;

const tagTable = table(
  ["Источник корня", "root@1, набор", "root@1, каталог"],
  tagRows.map((r) => [r.name, num(r.golden.value), num(r.catalog.value)]),
);
const mixTable = table(
  ["Миксы", "Шт.", "Коэрентность", "Доля выбросов", "Чистых (≥ 90%)", "Скиты", "Размер"],
  mixRows.map((r) => [
    r.name,
    r.after.mixes === r.before.mixes ? r.after.mixes : `${r.before.mixes} → ${r.after.mixes}`,
    change(r, "coherence"),
    change(r, "outlierShare"),
    change(r, "cleanShare"),
    `${r.before.skits} → ${r.after.skits}`,
    change(r, "meanSize"),
  ]),
);

const date = new Date().toLocaleDateString("sv");
const styleTable = styled.length
  ? table(
      ["Источник стиля", "style@1, все", "style@1, где стиль есть"],
      styleRows.map((r) => [r.name, num(r.all.value), num(r.withStyle.value)]),
    ) +
    `\n\nТреков со стилем-меткой: ${styled.length}, из них стиль из дерева у ${styleRows[0].withStyle.n}, остальные «${NO_STYLE}».` +
    (uncheckedStyles
      ? `\n\n**Стили — ЧЕРНОВИК Gemini: ${uncheckedStyles} строк с пометкой check ещё не проверены, цифры предварительные.**`
      : "")
  : "Стилей в golden.csv нет.";

const report = `# recsEval: фаза ${args.phase} (${date})

Золотой набор: ${labelled.length} треков, корень известен у ${goldenRoots.size} (без корня ${unknown}). Статус: **${status}**.
${golden.length - labelled.length ? `\nНет в каталоге: ${golden.length - labelled.length} треков набора.\n` : ""}
## Теги

${tagTable}

«Набор»: набор выровнен по жанрам, редкие корни весят больше. «Каталог»: с поправкой на размер корней в каталоге. У старых тегов нет корней latin, afrobeats и soundtrack, там всегда промах. Соседи MusiCNN: без треков того же артиста.

${table(
  ["Корень", "Треков", ...tagRows.map((r) => r.name)],
  Object.keys(tagRows[0].byRoot)
    .sort((a, b) => tagRows[0].byRoot[b].n - tagRows[0].byRoot[a].n)
    .map((root) => [
      root,
      tagRows[0].byRoot[root].n,
      ...tagRows.map((r) => num(r.byRoot[root].value)),
    ]),
)}

Скиты: тега нет. Правило «короче ${MIX_MIN_DURATION_SEC} с»: precision ${num(skitRule.precision)}, recall ${num(skitRule.recall)} (скитов в наборе ${skitRule.positives}). Короткие треки в наборе взяты с избытком, на каталог эти цифры не переносятся.
Корень по дереву (старые теги → tag-mapping.csv): root@1 на наборе ${num(rootByTree.value)}.

## Стили

${styleTable}

Язык: старые теги его не хранят, baseline нет.
${audioV2 ? `
## Аудио v2 (только звук, без треков тех же артистов в обучении)

${table(
  ["Метрика", "Значение"],
  Object.entries(audioV2).map(([name, value]) => [name, Number.isInteger(value) ? value : num(value)]),
)}

Узлы: root/style по набору из ${audioV2.golden} треков (стиль у ${audioV2.styled}). Оси: корреляция Спирмена с разметкой двух LLM, на слух не проверена. Сравнивать root@1 с корнем по дереву у старых тегов выше: жанр по одному аудио не ставится, это вход для fusion (3B).
` : ""}
## Миксы: до → после

${args.before} → ${args.after}. ${
  args.replaced
    ? `Новые миксы сравниваются со старыми тех же пользователей и типа (${replacedOwners.size}), не по id. «Все миксы в базе» здесь — только они.`
    : `Перегенерировано ${rebuilt.size}, остальные остались со старым составом.`
}

${mixTable}

Корень трека для выбросов: золотая метка, иначе корень ≥ 70% треков артиста (от 5 треков), иначе старый тег. Скит: золотая метка, иначе короче ${MIX_MIN_DURATION_SEC} с. Коэрентность: средний попарный косинус MusiCNN. Миксы «после» фазы 0 подобраны по этому же вектору, поэтому её рост ожидаем и сам по себе ничего не доказывает.

Новизна миксов дня: незнакомых треков ${num(novelty.before.unfamiliar)} → ${num(novelty.after.unfamiliar)}; повторов из прошлого снимка ${num(novelty.after.repeated)}.

### Худшие миксы после

${worst
  .map(
    (m) =>
      `- **${m.name}** (${m.type}, ${m.size} треков, ${m.root}): выбросов ${num(m.outlierShare)}, коэрентность ${num(m.coherence)}. ` +
      m.outliers.slice(0, 5).map((id) => `${songName(id)} [${roots.get(id)}]`).join("; ") +
      (m.outliers.length > 5 ? "; …" : ""),
  )
  .join("\n")}

## Хабы

Плиток: ${hubs.length}. Одинаковые подписи: ${Object.entries(hubLabels)
  .map(([lang, labels]) => `${lang} ${labels.length}${labels.length ? ` (${labels.join(", ")})` : ""}`)
  .join("; ")}.
`;

const base = `${date}-phase${args.phase}`;
fs.writeFileSync(new URL(`${base}.md`, DIR), report);
fs.writeFileSync(
  new URL(`${base}.json`, DIR),
  JSON.stringify(
    { confirmed: args.confirmed, audioV2, tags: tagRows, styles: styleRows, rootByTree, skitRule, mixes: mixRows, novelty, hubs: { tiles: hubs.length, duplicateLabels: hubLabels } },
    null,
    1,
  ),
);
console.log(`${tagTable}\n\n${styleTable}\n\n${mixTable}\n\ndocs/recs-eval/${base}.md (golden set: ${args.confirmed ? "confirmed" : "draft"})`);
