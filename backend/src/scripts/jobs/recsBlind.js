#!/usr/bin/env node
/**
 * Phase 2: kNN accuracy of the candidate vectors on the golden set and the blind listening
 * set. Writes files only, no database. The metrics and the key stay unread until the songs
 * are rated, so this prints no numbers about them.
 *
 *   cd backend && node src/scripts/jobs/recsBlind.js [--dir <folder with pool and vectors>]
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { seededRandom } from "../../lib/recommendations/goldenSet.js";
import {
  buildBlindSet,
  centerVectors,
  knnAccuracy,
  pickSources,
} from "../../lib/recommendations/blindTest.js";

const EVAL_DIR = fileURLToPath(new URL("../../../../docs/recs-eval/", import.meta.url));
const dirArg = process.argv.indexOf("--dir");
const dir = dirArg > 0 ? path.resolve(process.argv[dirArg + 1]) : path.join(EVAL_DIR, "phase2");
const file = (name) => pathToFileURL(path.join(dir, name));
const read = (name) => fs.readFileSync(file(name), "utf8");

if (fs.existsSync(file("ratings.json"))) {
  console.error("ratings.json exists: rebuilding the set would orphan the ratings");
  process.exit(1);
}

const pool = JSON.parse(read("pool.json"));
const rows = new Map();
for (const name of ["vectors-local.jsonl", "vectors-muq.jsonl"]) {
  for (const line of read(name).split("\n").filter(Boolean)) {
    const row = JSON.parse(line);
    rows.set(row.id, { ...rows.get(row.id), ...row });
  }
}
const MODELS = ["musicnn50", "musicnn200", "muq", "effnet"];
const songs = pool.filter((t) => MODELS.every((m) => rows.get(t.id)?.[m]));
if (songs.length < pool.length * 0.99) {
  console.error(`only ${songs.length} of ${pool.length} songs have all the vectors`);
  process.exit(1);
}
const vectors = Object.fromEntries(
  MODELS.map((m) => [m, centerVectors(new Map(songs.map((s) => [s.id, rows.get(s.id)[m]])))]),
);

// --- metrics ---

const golden = songs.filter((s) => s.golden);
const hipHop = golden.filter((s) => s.root === "hip-hop");
const roots = [...new Set(golden.map((s) => s.root).filter(Boolean))]
  .map((root) => ({ root, queries: golden.filter((s) => s.root === root) }))
  .sort((a, b) => b.queries.length - a.queries.length);
const NEIGHBOURS = { golden, pool: songs };

const results = {};
for (const model of MODELS) {
  results[model] = {};
  for (const [source, neighbours] of Object.entries(NEIGHBOURS)) {
    const knn = (queries, among, field) => knnAccuracy(queries, among, vectors[model], field);
    results[model][source] = {
      root: knn(golden, neighbours, "root"),
      style: knn(golden, neighbours, "style"),
      hipHopStyle: knn(hipHop, neighbours.filter((s) => s.root === "hip-hop"), "style"),
      byRoot: Object.fromEntries(roots.map((r) => [r.root, knn(r.queries, neighbours, "root")])),
    };
  }
}

const score = (model) =>
  Object.values(results[model]).reduce((sum, r) => sum + r.root.accuracy + r.style.accuracy, 0);
const musicnn = score("musicnn200") > score("musicnn50") ? "musicnn200" : "musicnn50";

const share = ({ accuracy }) => (accuracy === null ? "—" : accuracy.toFixed(2));
const table = (source) => {
  const line = (label, total, pick) =>
    `| ${label} | ${total} | ${MODELS.map((m) => share(pick(results[m][source]))).join(" | ")} |`;
  const first = results[MODELS[0]][source];
  return [
    `| | треков | ${MODELS.join(" | ")} |`,
    `|---|---|${MODELS.map(() => "---").join("|")}|`,
    line("root", first.root.total, (r) => r.root),
    line("style", first.style.total, (r) => r.style),
    line("style внутри Хип-хопа", first.hipHopStyle.total, (r) => r.hipHopStyle),
    ...roots.map((r) => line(`root: ${r.root}`, first.byRoot[r.root].total, (x) => x.byRoot[r.root])),
  ].join("\n");
};
const date = new Date().toISOString().slice(0, 10);
fs.writeFileSync(
  path.join(dir, "..", `${date}-phase2a.md`),
  `# Фаза 2A: kNN-точность кандидатов

Не показывать пользователю до оценок слепого прослушивания.

Пул ${songs.length} треков, средний вектор вычтен, k = 10, соседи того же артиста не голосуют.
Запросы — только golden. На прослушивание из MusiCNN идёт ${musicnn}.

## Соседи из golden (проверенные метки)

${table("golden")}

## Соседи из всего пула (вне golden метки из старых тегов)

${table("pool")}
`,
);

// --- blind set ---

const random = seededRandom(3);
const sources = pickSources(songs, { random });
const models = { [musicnn]: vectors[musicnn], muq: vectors.muq, effnet: vectors.effnet };
const { items, key } = buildBlindSet(sources, songs, models, { random });

fs.writeFileSync(
  file("blind.json"),
  JSON.stringify(
    items.map(({ source, sets }) => ({
      id: source.id,
      title: source.title,
      artist: source.artists.join(", "),
      url: source.url,
      sets: sets.map((set) => set.map((s) => ({ url: s.url }))),
    })),
    null,
    1,
  ),
);
fs.writeFileSync(file("blind-key.json"), JSON.stringify(key, null, 1));

const short = items.flatMap((i) => i.sets).filter((set) => set.length < 5).length;
console.log(
  `blind set: ${items.length} sources (controls ${sources.filter((s) => s.control).length}), ` +
    `${items.length * 3} sets, ${short} shorter than 5; metrics written, not shown`,
);
