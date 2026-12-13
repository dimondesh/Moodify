// The hand-checked set of songs the recommendation metrics are measured on:
// which songs get in, its labels and its CSV format. Pure, no DB access.

export const ROOTS = [
  "hip-hop",
  "rock",
  "metal",
  "punk-hardcore",
  "pop",
  "electronic",
  "ambient",
  "rnb-soul",
  "jazz",
  "blues",
  "classical",
  "folk-country",
  "latin",
  "afrobeats",
  "reggae",
  "soundtrack",
];
export const UNKNOWN = "unknown";
/** A golden label: the root is known and none of its styles fits. */
export const NO_STYLE = "none";

/**
 * The old AI tagger puts its one core genre first, so genres[0] decides the old root.
 * It has no core genre for Latin, Afrobeats and soundtracks: those roots are always a miss for it.
 */
const ROOT_BY_CORE_GENRE = {
  "Hip-Hop": "hip-hop",
  Rock: "rock",
  Alternative: "rock",
  Indie: "rock",
  Metal: "metal",
  Punk: "punk-hardcore",
  Pop: "pop",
  Electronic: "electronic",
  Techno: "electronic",
  House: "electronic",
  Ambient: "ambient",
  "R&B": "rnb-soul",
  Soul: "rnb-soul",
  Funk: "rnb-soul",
  Jazz: "jazz",
  Blues: "blues",
  Classical: "classical",
  Folk: "folk-country",
  Country: "folk-country",
  Reggae: "reggae",
};

export const legacyRootOf = (genreNames) => ROOT_BY_CORE_GENRE[genreNames?.[0]] ?? null;

const SKIT_TITLE =
  /(?<!\p{L})(skit|intro|outro|interlude|скит|интро|аутро|интерлюдия)(?!\p{L})/iu;
export const hasSkitTitle = (title) => SKIT_TITLE.test(title || "");

/** Same sample for the same catalog (mulberry32). */
export const seededRandom = (seed) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

const shuffle = (items, random) => {
  const result = [...items];
  for (let i = result.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [result[i], result[j]] = [result[j], result[i]];
  }
  return result;
};

/**
 * Skit candidates first, then every old root by the square root of its size, so that rap
 * doesn't take a third of the set and small roots still get measured.
 * @param {{id: string, artistIds: string[], legacyRoot: string | null, skitCandidate: boolean}[]} songs
 */
export const sampleGolden = (
  songs,
  { size = 250, skitCount = 40, maxPerArtist = 2, random = seededRandom(1) } = {},
) => {
  const picked = [];
  const perArtist = new Map();
  const take = (pool, count) => {
    let taken = 0;
    for (const song of pool) {
      if (taken >= count) break;
      if (song.artistIds.some((id) => (perArtist.get(id) || 0) >= maxPerArtist)) continue;
      song.artistIds.forEach((id) => perArtist.set(id, (perArtist.get(id) || 0) + 1));
      picked.push(song);
      taken++;
    }
  };

  const shuffled = shuffle(songs, random);
  take(
    shuffled.filter((s) => s.skitCandidate),
    skitCount,
  );

  const byRoot = new Map();
  for (const song of shuffled) {
    if (song.skitCandidate) continue;
    const key = song.legacyRoot ?? UNKNOWN;
    byRoot.set(key, [...(byRoot.get(key) || []), song]);
  }
  // Small roots first: what they can't fill goes to the bigger ones.
  const groups = [...byRoot.values()].sort((a, b) => a.length - b.length);
  let weightLeft = groups.reduce((sum, g) => sum + Math.sqrt(g.length), 0);
  for (const group of groups) {
    const weight = Math.sqrt(group.length);
    take(group, Math.round(((size - picked.length) * weight) / weightLeft));
    weightLeft -= weight;
  }
  return picked;
};

// --- CSV ---

const escapeCell = (value) => {
  const text = String(value ?? "");
  return /[",;\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
};

/** With a BOM: Excel reads Cyrillic as UTF-8 only then. */
export const toCsv = (columns, rows) =>
  "﻿" +
  [columns, ...rows.map((row) => columns.map((c) => row[c]))]
    .map((cells) => cells.map(escapeCell).join(","))
    .join("\n") +
  "\n";

/** Reads commas and semicolons: spreadsheets with a Russian locale save the latter. */
export const parseCsv = (text) => {
  const source = text.replace(/^﻿/, "");
  const header = source.slice(0, source.search(/\r?\n|$/));
  const delimiter = header.split(";").length > header.split(",").length ? ";" : ",";

  const lines = [[""]];
  let quoted = false;
  for (let i = 0; i < source.length; i++) {
    const char = source[i];
    const line = lines[lines.length - 1];
    if (quoted) {
      if (char !== '"') line[line.length - 1] += char;
      else if (source[i + 1] === '"') line[line.length - 1] += source[++i];
      else quoted = false;
    } else if (char === '"') quoted = true;
    else if (char === delimiter) line.push("");
    else if (char === "\n") lines.push([""]);
    else if (char !== "\r") line[line.length - 1] += char;
  }
  const [columns, ...rows] = lines.filter((cells) => cells.some((c) => c !== ""));
  return rows.map((cells) => Object.fromEntries(columns.map((c, i) => [c, cells[i] ?? ""])));
};

/**
 * Labels typed by hand: a typo must stop the run, not count as a wrong tag.
 * @param {Map<string, {parent: string | null}>} [nodes] the genre tree; without it styles aren't read
 */
export const readGoldenLabels = (rows, nodes) =>
  rows.map((row, index) => {
    const root = row.root.trim().toLowerCase();
    const isSkit = row.isSkit.trim().toLowerCase();
    const where = `golden.csv row ${index + 2} (${row.artist} - ${row.title})`;
    if (root && root !== UNKNOWN && !ROOTS.includes(root)) {
      throw new Error(`${where}: unknown root "${row.root}", allowed: ${ROOTS.join(", ")}, ${UNKNOWN}`);
    }
    if (!["yes", "no", ""].includes(isSkit)) {
      throw new Error(`${where}: isSkit is "${row.isSkit}", expected yes or no`);
    }
    const style = (row.style ?? "").trim().toLowerCase();
    const styled = style && style !== UNKNOWN;
    if (nodes && styled && style !== NO_STYLE && nodes.get(style)?.parent !== root) {
      throw new Error(`${where}: "${row.style}" is not a style of ${root}, use one of its styles, ${NO_STYLE} or ${UNKNOWN}`);
    }
    return {
      ...(nodes && { style: styled ? style : null }),
      id: row.id.trim(),
      root: root && root !== UNKNOWN ? root : null,
      isSkit: isSkit ? isSkit === "yes" : null,
    };
  });
