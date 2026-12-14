#!/usr/bin/env node
/**
 * Genre priors for artists and albums. Answers are cached in docs/recs-eval/phase3, so every
 * stage can be run again without asking twice. Only --write touches the database
 * (Artist.genreNodes, Album.genreNodes; nothing else).
 *
 *   cd backend && node src/scripts/jobs/artistPriors.js --musicbrainz   # ~25 min, 1 request/s
 *                 node src/scripts/jobs/artistPriors.js --estimate      # size of the Gemini run
 *                 node src/scripts/jobs/artistPriors.js --llm           # paid
 *                 node src/scripts/jobs/artistPriors.js --dry-run       # report and summary
 *                 node src/scripts/jobs/artistPriors.js --write
 */
import "dotenv/config";
import fs from "node:fs";
import { parseArgs } from "node:util";
import mongoose from "mongoose";
import { SchemaType } from "@google/generative-ai";
import { Artist } from "../../models/artist.model.js";
import { Album } from "../../models/album.model.js";
import { Song } from "../../models/song.model.js";
import { searchArtist, searchReleaseGroup } from "../../lib/integrations/musicbrainz.service.js";
import { LABEL_MODELS, labelWithModels } from "../../lib/recommendations/geminiLabels.js";
import {
  answerDistribution,
  combinePriors,
  matchArtist,
  matchReleaseGroup,
  musicbrainzSource,
  plainName,
  topRoot,
  topStyle,
  UNKNOWN,
} from "../../lib/recommendations/artistPriors.js";
import { NO_STYLE, parseCsv, readGoldenLabels } from "../../lib/recommendations/goldenSet.js";
import { indexNodes, readTaxonomy, ruleTarget } from "../../lib/recommendations/taxonomy.js";
import { readTagMapping } from "../../lib/recommendations/tagMapping.js";

const DIR = new URL("../../../../docs/recs-eval/", import.meta.url);
const WORK = new URL("phase3/", DIR);
const MB_FILE = new URL("musicbrainz.json", WORK);
const LLM_FILE = new URL("artist-llm-cache.json", WORK);
const BATCH = 25;
const ALBUMS_PER_ARTIST = 8;
const TRACKS_PER_ARTIST = 8;
const SAVE_EVERY = 25;
const WRITE_BATCH = 500;
const EXAMPLES = 10;

const { values: args } = parseArgs({
  options: {
    musicbrainz: { type: "boolean" },
    estimate: { type: "boolean" },
    llm: { type: "boolean" },
    "dry-run": { type: "boolean" },
    write: { type: "boolean" },
  },
});
if (Object.values(args).filter(Boolean).length !== 1) {
  console.error("Usage: artistPriors.js --musicbrainz | --estimate | --llm | --dry-run | --write");
  process.exit(1);
}
fs.mkdirSync(WORK, { recursive: true });

const taxonomy = readTaxonomy();
const bySlug = indexNodes(taxonomy.nodes);

await mongoose.connect(process.env.MONGO_URI, { autoIndex: false, autoCreate: false });
const artists = await Artist.find().select("name genreNodes").sort({ _id: 1 }).lean();
const albums = await Album.find()
  .select("title artist releaseYear genreNodes")
  .sort({ _id: 1 })
  .lean();
const songs = await Song.find().select("title artist albumId lyrics").sort({ _id: 1 }).lean();
if (!args.write) await mongoose.disconnect();

const artistById = new Map(artists.map((a) => [String(a._id), a]));
const namesOf = (album) => album.artist.map((id) => artistById.get(String(id))?.name).filter(Boolean);
const group = (items, keysOf) => {
  const groups = new Map();
  for (const item of items) {
    for (const key of keysOf(item)) groups.set(String(key), [...(groups.get(String(key)) ?? []), item]);
  }
  return groups;
};
const albumsOf = group(albums, (a) => a.artist);
const songsOf = group(songs, (s) => s.artist);

const cache = fs.existsSync(MB_FILE)
  ? JSON.parse(fs.readFileSync(MB_FILE, "utf8"))
  : { albums: {}, artists: {} };

// --- MusicBrainz ---

const fetchMusicbrainz = async () => {
  let done = 0;
  let failed = 0;
  const save = () => fs.writeFileSync(MB_FILE, JSON.stringify(cache));
  const lookup = async (bucket, key, request) => {
    if (cache[bucket][key]) return;
    try {
      cache[bucket][key] = await request();
      if (++done % SAVE_EVERY === 0) save();
      if (done % 100 === 0) console.log(`${done} requests`);
    } catch (error) {
      failed++;
      console.error(`${bucket} ${key}: ${error.message}`);
    }
  };
  for (const album of albums) {
    const names = namesOf(album);
    if (names.length) {
      await lookup("albums", String(album._id), () => searchReleaseGroup(album.title, names[0]));
    }
  }
  for (const artist of artists) {
    await lookup("artists", String(artist._id), () => searchArtist(artist.name));
  }
  save();
  console.log(`MusicBrainz: ${done} new requests, ${failed} failed (run again to retry)`);
};

/** What MusicBrainz says about each artist and album, as matched from the cache. */
const matchMusicbrainz = () => {
  const albumMatches = new Map();
  const mbidsOf = new Map();
  for (const album of albums) {
    const found = matchReleaseGroup(cache.albums[album._id], album.title, namesOf(album));
    if (!found) continue;
    albumMatches.set(String(album._id), found);
    for (const credit of found["artist-credit"] ?? []) {
      for (const id of album.artist) {
        const ours = plainName(artistById.get(String(id))?.name);
        if (![credit.name, credit.artist?.name].some((n) => plainName(n) === ours)) continue;
        mbidsOf.set(String(id), new Set(mbidsOf.get(String(id))).add(credit.artist.id));
      }
    }
  }
  const artistMatches = new Map();
  for (const artist of artists) {
    const match = matchArtist(cache.artists[artist._id], artist.name, mbidsOf.get(String(artist._id)) ?? new Set());
    if (match) artistMatches.set(String(artist._id), match);
  }
  return { albumMatches, artistMatches };
};

// --- Gemini ---

const nodeLine = (n) => `${n.slug}${n.parent ? ` (of ${n.parent})` : " (root)"}: ${n.scope}`;
const promptFor = (batch) => `Say what genre each music artist plays. You can't hear them: use only what you actually know about this artist and these releases.

Nodes of the genre tree:
${taxonomy.nodes.map(nodeLine).join("\n")}

- Give up to 3 nodes with weights that sum to 1: how the artist's catalogue listed here splits between them.
- Prefer a style. Give a root only when you know the root but not the style, or none of its styles fits.
- "${UNKNOWN}" with weight 1 is a good answer and expected for obscure artists. Never guess from how a name or a title sounds.

Artists:
${batch.map(({ card }, n) => JSON.stringify({ n, ...card })).join("\n")}`;

const artistItems = artists.map((artist) => ({
  key: String(artist._id),
  card: {
    artist: artist.name,
    releases: (albumsOf.get(String(artist._id)) ?? [])
      .slice(0, ALBUMS_PER_ARTIST)
      .map((a) => (a.releaseYear ? `${a.title} (${a.releaseYear})` : a.title)),
    tracks: (songsOf.get(String(artist._id)) ?? []).slice(0, TRACKS_PER_ARTIST).map((s) => s.title),
  },
}));

const fields = {
  nodes: {
    type: SchemaType.ARRAY,
    items: {
      type: SchemaType.OBJECT,
      properties: {
        slug: { type: SchemaType.STRING, format: "enum", enum: [...bySlug.keys(), UNKNOWN] },
        weight: { type: SchemaType.NUMBER },
      },
      required: ["slug", "weight"],
    },
  },
};

const estimate = () => {
  let chars = 0;
  for (let i = 0; i < artistItems.length; i += BATCH) {
    chars += promptFor(artistItems.slice(i, i + BATCH)).length;
  }
  const batches = Math.ceil(artistItems.length / BATCH);
  // ~3 characters a token: Cyrillic names are denser than English.
  console.log(
    `${artistItems.length} artists, ${batches} requests per model (${LABEL_MODELS.join(", ")}), ` +
      `~${Math.round(chars / 3 / 1000)}k input tokens per model`,
  );
};

// --- priors ---

const tagTargets = () => {
  const { genreTargets } = readTagMapping(taxonomy);
  const byName = new Map([...genreTargets].map(([name, node]) => [plainName(name), node]));
  return (tag) => ruleTarget("genre", tag, taxonomy) ?? byName.get(plainName(tag)) ?? null;
};

const buildPriors = () => {
  if (!fs.existsSync(LLM_FILE)) throw new Error("Run --llm first");
  const answers = JSON.parse(fs.readFileSync(LLM_FILE, "utf8"));
  const unanswered = artists.filter((a) => LABEL_MODELS.some((m) => !answers[m]?.[a._id])).length;
  if (unanswered) throw new Error(`${unanswered} artists have no Gemini answer, run --llm`);

  const toNode = tagTargets();
  const { albumMatches, artistMatches } = matchMusicbrainz();
  const artistRows = artists.map((artist) => {
    const match = artistMatches.get(String(artist._id));
    const mb = musicbrainzSource(match?.artist.tags, toNode, match?.confirmed);
    const llm = LABEL_MODELS.map((name) => ({
      name,
      weights: answerDistribution(answers[name][artist._id], bySlug),
    }));
    return {
      artist,
      match,
      mb: combinePriors([mb], bySlug),
      llm: combinePriors(llm, bySlug),
      prior: combinePriors([...llm, mb], bySlug),
    };
  });
  const albumRows = albums.map((album) => ({
    album,
    prior: combinePriors(
      [musicbrainzSource(albumMatches.get(String(album._id))?.tags, toNode, true)],
      bySlug,
    ),
  }));
  return { artistRows, albumRows, albumMatches, answers };
};

const letters = (text, pattern) => (String(text ?? "").match(pattern) ?? []).length;
/** Russian or Ukrainian artist, by the lyrics, else by the names. */
const isCyrillic = (artist) => {
  const own = songsOf.get(String(artist._id)) ?? [];
  const lyrics = own.map((s) => s.lyrics ?? "").join(" ").replace(/\[[^\]]*\]/g, "");
  const cyrillic = letters(lyrics, /\p{Script=Cyrillic}/gu);
  const latin = letters(lyrics, /\p{Script=Latin}/gu);
  if (cyrillic + latin > 100) return cyrillic > latin;
  return /\p{Script=Cyrillic}/u.test([artist.name, ...own.map((s) => s.title)].join(" "));
};

const percent = (part, whole) => (whole ? `${Math.round((part / whole) * 100)}%` : "—");

const report = ({ artistRows, albumRows, albumMatches }) => {
  const groups = [
    ["ru/uk", artistRows.filter((r) => isCyrillic(r.artist))],
    ["остальные", artistRows.filter((r) => !isCyrillic(r.artist))],
    ["все", artistRows],
  ];
  const unknownRows = groups.map(([name, rows]) => {
    const share = (test) => percent(rows.filter(test).length, rows.length);
    return `| ${name} | ${rows.length} | ${share((r) => !r.match)} | ${share((r) => !r.mb.length)} | ${share((r) => !r.llm.length)} | ${share((r) => !r.prior.length)} | ${share((r) => !topStyle(r.prior, bySlug))} |`;
  });

  const both = artistRows.filter((r) => topRoot(r.mb, bySlug) && topRoot(r.llm, bySlug));
  const differ = both.filter((r) => topRoot(r.mb, bySlug) !== topRoot(r.llm, bySlug));

  const golden = readGoldenLabels(parseCsv(fs.readFileSync(new URL("golden.csv", DIR), "utf8")), bySlug);
  const songById = new Map(songs.map((s) => [String(s._id), s]));
  const rowByArtist = new Map(artistRows.map((r) => [String(r.artist._id), r]));
  const albumById = new Map(albumRows.map((r) => [String(r.album._id), r]));
  const predictors = {
    MusicBrainz: (song) => rowByArtist.get(String(song.artist[0]))?.mb,
    Gemini: (song) => rowByArtist.get(String(song.artist[0]))?.llm,
    "Приор артиста": (song) => rowByArtist.get(String(song.artist[0]))?.prior,
    "Приор альбома (MusicBrainz)": (song) => albumById.get(String(song.albumId))?.prior,
  };
  const accuracyRows = Object.entries(predictors).map(([name, priorOf]) => {
    const score = (items, pick, want) => {
      const said = items.map((g) => ({ g, got: pick(priorOf(songById.get(g.id)) ?? [], bySlug) }));
      const answered = said.filter((s) => s.got);
      const right = answered.filter((s) => s.got === want(s.g)).length;
      return `${percent(answered.length, items.length)} | ${percent(right, answered.length)}`;
    };
    const known = golden.filter((g) => g.root && songById.has(g.id));
    const styled = known.filter((g) => g.style && g.style !== NO_STYLE);
    return `| ${name} | ${score(known, topRoot, (g) => g.root)} | ${score(styled, topStyle, (g) => g.style)} |`;
  });

  const examples = differ
    .slice(0, 20)
    .map((r) => `| ${r.artist.name} | ${topRoot(r.mb, bySlug)} | ${topRoot(r.llm, bySlug)} |`);

  return `# Фаза 3A: приоры артистов и альбомов

Артистов ${artistRows.length}, альбомов ${albumRows.length}; в MusicBrainz найден релиз у ${albumMatches.size} альбомов, жанр есть у ${albumRows.filter((r) => r.prior.length).length}.

## Доля unknown по артистам

| Группа | Артистов | Нет в MusicBrainz | MB без жанра | Gemini unknown | Приор пуст | Без стиля |
|---|---|---|---|---|---|---|
${unknownRows.join("\n")}

## Расхождения MusicBrainz и Gemini по корню

Ответили оба: ${both.length}, расходятся ${differ.length} (${percent(differ.length, both.length)}).

| Артист | MusicBrainz | Gemini |
|---|---|---|
${examples.join("\n")}

## Точность по golden (первый артист трека)

Стили golden черновиком делал Gemini и проверял человек: у Gemini оценка стиля может быть завышена.

| Источник | Отвечает (корень) | root@1 из отвеченных | Отвечает (стиль) | style@1 из отвеченных |
|---|---|---|---|---|
${accuracyRows.join("\n")}
`;
};

const describe = (prior) => prior.map((n) => `${n.slug} ${n.confidence}`).join(", ") || "unknown";

const apply = async () => {
  const built = buildPriors();
  const text = report(built);
  const file = new URL(`${new Date().toISOString().slice(0, 10)}-phase3a.md`, DIR);
  fs.writeFileSync(file, text);
  console.log(text);
  console.log(`Report: ${file.pathname}`);

  const changed = (rows, key) =>
    rows.filter((r) => JSON.stringify(r[key].genreNodes) !== JSON.stringify(r.prior));
  const artistChanges = changed(built.artistRows, "artist");
  const albumChanges = changed(built.albumRows, "album");
  console.log(`To change: ${artistChanges.length} artists, ${albumChanges.length} albums (field genreNodes only)`);
  const step = Math.max(1, Math.floor(artistChanges.length / EXAMPLES));
  for (const { artist, prior } of artistChanges.filter((_, i) => i % step === 0).slice(0, EXAMPLES)) {
    console.log(`  ${artist.name}: ${artist.genreNodes ? describe(artist.genreNodes) : "—"} → ${describe(prior)}`);
  }
  if (!args.write) return console.log("Dry run: nothing written.");

  for (const [Model, rows, key] of [[Artist, artistChanges, "artist"], [Album, albumChanges, "album"]]) {
    let written = 0;
    for (let i = 0; i < rows.length; i += WRITE_BATCH) {
      // The driver, not the model: Album hides queued stubs and timestamps must not move.
      const result = await Model.collection.bulkWrite(
        rows.slice(i, i + WRITE_BATCH).map((r) => ({
          updateOne: { filter: { _id: r[key]._id }, update: { $set: { genreNodes: r.prior } } },
        })),
      );
      written += result.modifiedCount;
    }
    console.log(`${Model.modelName}.genreNodes written: ${written}`);
  }
  await mongoose.disconnect();
};

if (args.musicbrainz) await fetchMusicbrainz();
else if (args.estimate) estimate();
else if (args.llm) {
  await labelWithModels({ items: artistItems, promptFor, fields, cacheFile: LLM_FILE, batchSize: BATCH });
} else await apply();
