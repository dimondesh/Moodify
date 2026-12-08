/**
 * Pure search matching: transliteration, typo tolerance, wrong keyboard layout,
 * ranking and lyric lines. No DB access — see searchIndex.service.js.
 */

const CYRILLIC = {
  а: "a", б: "b", в: "v", г: "g", ґ: "g", д: "d", е: "e", ё: "e", є: "e",
  ж: "zh", з: "z", и: "i", і: "i", ї: "i", й: "i", к: "k", л: "l", м: "m",
  н: "n", о: "o", п: "p", р: "r", с: "s", т: "t", у: "u", ф: "f", х: "h",
  ц: "ts", ч: "ch", ш: "sh", щ: "sh", ъ: "", ы: "i", ь: "", э: "e", ю: "iu",
  я: "ia",
};

// Applied to both the query and the catalog, so spellings only have to converge.
const FOLDS = [
  [/\$/g, "s"],
  [/x+/g, "ks"],
  [/shch|sch/g, "sh"],
  [/kh/g, "h"],
  [/ph/g, "f"],
  [/ck/g, "k"],
  [/c(?=[eiy])/g, "s"],
  [/c(?!h)/g, "k"],
  [/q/g, "k"],
  [/w/g, "v"],
  [/dzh/g, "j"],
  [/[yj]/g, "i"],
  [/(\p{L})\1+/gu, "$1"],
];

export function normalize(value) {
  let s = String(value ?? "")
    .normalize("NFC")
    .toLowerCase()
    // Before NFKD: it would split й/ё into a base letter and a mark.
    .replace(/[а-џґ]/g, (ch) => CYRILLIC[ch] ?? ch)
    .normalize("NFKD")
    .replace(/\p{M}+/gu, "")
    .replace(/['’ʼ`]/g, "");
  for (const [pattern, replacement] of FOLDS) {
    s = s.replace(pattern, replacement);
  }
  return s.replace(/[^\p{L}\p{N}]+/gu, " ").trim();
}

const EN_KEYS = "qwertyuiop[]asdfghjkl;'zxcvbnm,.`";
const RU_KEYS = "йцукенгшщзхъфывапролджэячсмитьбюё";

/** The query as typed with the other keyboard layout on, or null if mixed. */
export function swapLayout(value) {
  const s = String(value ?? "").toLowerCase();
  const isCyrillic = /[а-яё]/.test(s);
  if (isCyrillic === /[a-z]/.test(s)) return null;
  const [from, to] = isCyrillic ? [RU_KEYS, EN_KEYS] : [EN_KEYS, RU_KEYS];
  return Array.from(s, (ch) => to[from.indexOf(ch)] ?? ch).join("");
}

/** Damerau-Levenshtein (adjacent swaps), true if distance <= max. */
function withinDistance(a, b, max) {
  if (Math.abs(a.length - b.length) > max) return false;
  let prevPrev = [];
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i += 1) {
    const row = [i];
    let best = i;
    for (let j = 1; j <= b.length; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let d = Math.min(prev[j] + 1, row[j - 1] + 1, prev[j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        d = Math.min(d, prevPrev[j - 2] + 1);
      }
      row.push(d);
      if (d < best) best = d;
    }
    if (best > max) return false;
    prevPrev = prev;
    prev = row;
  }
  return prev[b.length] <= max;
}

const FUZZY_QUALITY = 0.3;
const MAX_QUERY_CHARS = 200;
const MAX_QUERY_TOKENS = 12;

export function parseQuery(value) {
  const phrase = normalize(String(value ?? "").slice(0, MAX_QUERY_CHARS));
  const tokens = phrase.split(" ").filter(Boolean).slice(0, MAX_QUERY_TOKENS);
  // Per query token: word -> quality. Words repeat a lot across the catalog.
  return { phrase, tokens, cache: tokens.map(() => new Map()) };
}

function wordQuality(token, word) {
  if (word === token) return 1;
  if (word.startsWith(token)) return 0.8;
  if (token.length >= 3 && word.includes(token)) return 0.5;
  const max = token.length >= 8 ? 2 : token.length >= 4 ? 1 : 0;
  return max && withinDistance(token, word, max) ? FUZZY_QUALITY : 0;
}

function bestQuality(query, index, words) {
  const token = query.tokens[index];
  const cache = query.cache[index];
  let best = 0;
  for (const word of words) {
    let quality = cache.get(word);
    if (quality === undefined) {
      quality = wordQuality(token, word);
      cache.set(word, quality);
    }
    if (quality > best) best = quality;
  }
  return best;
}

/** Consonants only: "биг бейби тейп" and "Big Baby Tape" sound alike. */
const skeleton = (key) =>
  key.replace(/[aeiouh ]/g, "").replace(/(.)\1+/g, "$1");

/** Precomputed searchable form: `names` are titles, `extras` e.g. artist names. */
export function toEntry(id, names, extras = [], weight = 0) {
  const nameKeys = names.map(normalize).filter(Boolean);
  const extraKeys = extras.map(normalize).filter(Boolean);
  const words = (keys) => keys.flatMap((key) => key.split(" "));
  return {
    id,
    weight,
    names: nameKeys,
    extras: extraKeys,
    nameWords: words(nameKeys),
    extraWords: words(extraKeys),
    compact: [...nameKeys, ...extraKeys].map((key) => key.replaceAll(" ", "")),
    skeletons: [...nameKeys, ...extraKeys].map(skeleton),
  };
}

/** null if some query word matches nothing in the entry. */
export function scoreEntry(query, entry) {
  const { phrase, tokens } = query;
  if (!tokens.length) return null;

  let total = 0;
  let fuzzy = false;
  let matched = true;
  for (let i = 0; i < tokens.length; i += 1) {
    const inName = bestQuality(query, i, entry.nameWords);
    // Artist matches rank slightly below title matches.
    const inExtra = bestQuality(query, i, entry.extraWords);
    const best = Math.max(inName, inExtra * 0.9);
    if (!best) {
      matched = false;
      break;
    }
    if (Math.max(inName, inExtra) <= FUZZY_QUALITY) fuzzy = true;
    total += best;
  }

  if (!matched) {
    // "bigbabytape" should still find "Big Baby Tape".
    const compact = phrase.replaceAll(" ", "");
    if (compact.length < 4) return null;
    if (entry.compact.some((key) => key.includes(compact))) {
      return { score: 40, fuzzy: false };
    }
    // Whole name by sound, ranked as a typo.
    const sound = skeleton(phrase);
    if (sound.length < 4 || !entry.skeletons.includes(sound)) return null;
    return { score: 20, fuzzy: true };
  }

  let score = (total / tokens.length) * 100;
  if (entry.names.includes(phrase)) score += 100;
  else if (entry.names.some((key) => key.startsWith(phrase))) score += 40;
  else if (entry.extras.includes(phrase)) score += 30;
  return { score, fuzzy };
}

/** Hits ordered by relevance, then weight. Typo matches only if nothing else. */
export function rankHits(query, entries) {
  const hits = [];
  for (const entry of entries) {
    const hit = scoreEntry(query, entry);
    if (hit) hits.push({ ...hit, id: entry.id, weight: entry.weight });
  }
  const strict = hits.filter((hit) => !hit.fuzzy);
  return (strict.length ? strict : hits).sort(
    (a, b) => b.score - a.score || b.weight - a.weight,
  );
}

export const rank = (query, entries) =>
  rankHits(query, entries).map((hit) => hit.id);

/**
 * The single best match across `[kind, hits]` pairs: exact spelling beats a
 * typo, then score; on a tie the earlier pair wins.
 */
export function pickTop(pools) {
  let top = null;
  for (const [kind, hits] of pools) {
    const hit = hits[0];
    if (!hit) continue;
    const better =
      !top ||
      (top.fuzzy && !hit.fuzzy) ||
      (top.fuzzy === hit.fuzzy && hit.score > top.score);
    if (better) top = { kind, id: hit.id, score: hit.score, fuzzy: hit.fuzzy };
  }
  return top && { kind: top.kind, id: top.id };
}

/** LRC or plain text -> original lines plus one normalized string to scan. */
export function toLyricsEntry(lyrics) {
  const lines = [];
  const starts = [];
  let text = " ";
  for (const raw of String(lyrics ?? "").split("\n")) {
    const line = raw.replace(/\[[^\]]*\]|<[\d:.]+>/g, "").trim();
    const key = normalize(line);
    if (!key) continue;
    starts.push(text.length);
    lines.push(line);
    text += `${key} `;
  }
  return lines.length ? { lines, starts, text } : null;
}

/** Whether the query is long enough to be a quote rather than a name. */
export const isLyricsQuery = ({ tokens, phrase }) =>
  tokens.length >= 2 && phrase.length >= 7;

/** The lyric line where the phrase starts (it may run into the next), or null. */
export function findLyricsLine(query, entry) {
  const at = entry.text.indexOf(` ${query.phrase}`);
  if (at === -1) return null;
  let index = 0;
  while (index + 1 < entry.starts.length && entry.starts[index + 1] <= at + 1) {
    index += 1;
  }
  return entry.lines[index];
}
