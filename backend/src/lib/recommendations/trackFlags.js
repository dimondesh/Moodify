// Vocal language and the kind of a track (song, skit, interlude, intro, outro) by rules, with an
// answer of the LLM where the rules aren't sure. Pure, no I/O. Thresholds come from the golden set
// (scripts/jobs/retagSongs.js, report phase3b).

export const KINDS = ["song", "skit", "interlude", "intro", "outro"];
export const LYRICS_THEMES = ["love", "sad", "party", "violence", "other", "none"];
/** Languages the rules can tell apart; the LLM may answer any ISO 639-1 code or "none". */
export const NO_VOCALS = "none";

export const FLAG_PARAMS = {
  /** No lyrics and the instrumental head at least this sure: no vocals. */
  instrumentalMin: 0.5,
  /** Letters of lyrics below which they say nothing about the language. */
  minLetters: 40,
  /** Share of letters a script needs to decide alone. */
  scriptShare: 0.7,
  /** Skit candidates (spec v2, end of docs/recs/phase-2.md). */
  speechMin: 0.5,
  speechMaxDuration: 120,
  titleMaxDuration: 150,
};

const TITLE_KIND = [
  ["skit", /(?<!\p{L})(skit|скит|скіт)(?!\p{L})/iu],
  ["interlude", /(?<!\p{L})(interlude|интерлюдия|інтерлюдія)(?!\p{L})/iu],
  ["intro", /(?<!\p{L})(intro|интро|інтро)(?!\p{L})/iu],
  ["outro", /(?<!\p{L})(outro|аутро)(?!\p{L})/iu],
];

/** "intro", "skit"… when the title says so, else null. */
export const titleKind = (title) =>
  TITLE_KIND.find(([, pattern]) => pattern.test(title ?? ""))?.[0] ?? null;

/** Lyrics without LRC timestamps and section tags like [Chorus]. */
export const plainLyrics = (lyrics) =>
  String(lyrics ?? "")
    .replace(/\[\d{1,2}:\d{2}(?:[.:]\d{1,3})?\]/g, "")
    .replace(/\[[^\]\n]{0,40}\]/g, "")
    .trim();

/** Share of non-empty lines that are dialogue ("— ..."), a hint of a skit. */
export const dialogueShare = (lyrics) => {
  const lines = plainLyrics(lyrics)
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);
  return lines.length ? lines.filter((l) => /^[—–-]\s/u.test(l)).length / lines.length : 0;
};

const count = (text, pattern) => (text.match(pattern) ?? []).length;

const STOPWORDS = {
  en: ["the", "you", "and", "i", "me", "my", "it", "is", "to", "in", "that", "don't", "i'm", "your", "with", "on", "what", "when"],
  es: ["que", "de", "la", "el", "y", "en", "yo", "tu", "te", "me", "mi", "no", "lo", "por", "con", "una", "pero", "para"],
  pt: ["que", "de", "eu", "você", "não", "é", "o", "a", "do", "da", "meu", "com", "pra", "uma", "isso", "mais", "tudo"],
  de: ["ich", "und", "die", "der", "nicht", "du", "das", "ist", "ein", "mich", "mit", "wir", "auf", "dich", "sie", "zu"],
  fr: ["je", "le", "la", "les", "et", "tu", "pas", "de", "que", "moi", "est", "un", "une", "dans", "mon", "qui", "ce"],
  it: ["che", "non", "il", "di", "e", "la", "per", "un", "mi", "ti", "io", "sono", "tu", "come", "ma", "con"],
};

/** Latin-script lyrics: the language whose common words clearly dominate, else null. */
const latinLanguage = (text) => {
  const words = text.toLowerCase().match(/[\p{L}']+/gu) ?? [];
  const hits = Object.entries(STOPWORDS)
    .map(([lang, list]) => {
      const set = new Set(list);
      return [lang, words.filter((w) => set.has(w)).length];
    })
    .sort((a, b) => b[1] - a[1]);
  const [[lang, best], [, second]] = hits;
  return best >= 8 && best >= 2 * second ? lang : null;
};

/**
 * @param {{lyrics?: string | null, instrumental?: number | null}} song instrumental: SongFeatures
 * @returns {{language: string | null, sure: boolean, rule: string}}
 */
export const ruleLanguage = ({ lyrics, instrumental }, params = FLAG_PARAMS) => {
  const text = plainLyrics(lyrics);
  const scripts = {
    cyrillic: count(text, /\p{Script=Cyrillic}/gu),
    latin: count(text, /\p{Script=Latin}/gu),
    hangul: count(text, /\p{Script=Hangul}/gu),
    arabic: count(text, /\p{Script=Arabic}/gu),
    kana: count(text, /[\p{Script=Hiragana}\p{Script=Katakana}]/gu),
  };
  const letters = Object.values(scripts).reduce((a, b) => a + b, 0);
  if (letters < params.minLetters) {
    if ((instrumental ?? 0) >= params.instrumentalMin) {
      return { language: NO_VOCALS, sure: true, rule: "no lyrics, instrumental audio" };
    }
    return { language: null, sure: false, rule: "no lyrics" };
  }
  const [script, n] = Object.entries(scripts).sort((a, b) => b[1] - a[1])[0];
  if (n / letters < params.scriptShare) return { language: null, sure: false, rule: "mixed scripts" };
  if (script === "hangul") return { language: "ko", sure: true, rule: "script" };
  if (script === "arabic") return { language: "ar", sure: true, rule: "script" };
  if (script === "kana") return { language: "ja", sure: true, rule: "script" };
  if (script === "cyrillic") {
    const uk = count(text, /[іїєґІЇЄҐ]/gu);
    const ru = count(text, /[ыэъёЫЭЪЁ]/gu);
    if (uk > 2 * ru && uk >= 3) return { language: "uk", sure: true, rule: "letters" };
    if (ru > 2 * uk && ru >= 3) return { language: "ru", sure: true, rule: "letters" };
    return { language: null, sure: false, rule: "cyrillic, unclear" };
  }
  const lang = latinLanguage(text);
  return lang
    ? { language: lang, sure: true, rule: "common words" }
    : { language: null, sure: false, rule: "latin, unclear" };
};

/**
 * Kind by rules. A sure answer needs no LLM; a candidate goes to the LLM.
 * @param {{title: string, duration: number, speech?: number | null, lyrics?: string | null}} song
 * @returns {{kind: string, sure: boolean, rule: string}}
 */
export const ruleKind = ({ title, duration, speech }, params = FLAG_PARAMS) => {
  const named = titleKind(title);
  if (named && duration < params.titleMaxDuration) return { kind: named, sure: false, rule: "title" };
  if ((speech ?? 0) > params.speechMin && duration < params.speechMaxDuration) {
    return { kind: "skit", sure: false, rule: "speech" };
  }
  return { kind: "song", sure: true, rule: "no sign" };
};

/**
 * Rules first; the LLM answer only where they weren't sure. Without an answer an unsure field
 * stays null (undecided), so the retag can see what is left.
 */
export const decideFlags = (song, answer, params = FLAG_PARAMS) => {
  const language = ruleLanguage(song, params);
  const kind = ruleKind(song, params);
  return {
    language: language.sure ? language.language : (answer?.language ?? null),
    languageBy: language.sure ? "rule" : answer?.language ? "llm" : null,
    kind: kind.sure ? kind.kind : (answer?.kind ?? null),
    kindBy: kind.sure ? "rule" : answer?.kind ? "llm" : null,
    lyricsTheme: plainLyrics(song.lyrics) ? (answer?.lyricsTheme ?? null) : "none",
  };
};

/** Does the song need the LLM for its flags (language, kind) or its lyrics theme? */
export const needsFlagsLlm = (song, params = FLAG_PARAMS) =>
  !ruleLanguage(song, params).sure || !ruleKind(song, params).sure || !!plainLyrics(song.lyrics);
