// Phase 3: what the LLM is asked about a track (genre arbiter, language, kind, lyrics theme) and how
// the answer and the rules become the song's `tagsV2`. Shared by scripts/jobs/retagSongs.js (catalog,
// golden eval) and the ingest step (songTags.service.js). Pure, no I/O.

import { SchemaType } from "@google/generative-ai";
import {
  applyArbiter,
  DEFAULT_PARAMS,
  fuseGenre,
  fusedNodes,
  meanProbabilities,
  sourceMasses,
  UNKNOWN,
} from "./fusion.js";
import {
  decideFlags,
  dialogueShare,
  KINDS,
  LYRICS_THEMES,
  NO_VOCALS,
  needsFlagsLlm,
  plainLyrics,
} from "./trackFlags.js";

export const TAGS_VERSION = 1;
export const LANGUAGES = ["en", "ru", "uk", "es", "pt", "de", "fr", "it", "ko", "ja", "ar", "tr", "pl", "yo", "other", NO_VOCALS];
export const LYRICS_CHARS = 700;

/** Model of the catalog retag and the ingest: flash was better than pro on the golden set (3B). */
export const TAGGING_MODEL = "gemini-3.8-flash";

const describe = (list, key) =>
  (list ?? []).slice(0, 5).map((n) => `${n.slug} ${Math.round(n[key] * 100) / 100}`).join(", ") ||
  UNKNOWN;
const nodeLine = (n) => `${n.slug}${n.parent ? ` (of ${n.parent})` : " (root)"}: ${n.scope}`;

/**
 * Everything the five sources know about a song.
 * @param {{audio, artistPrior, albumPrior, otherAudio: object[], oldTags?: string[]}} known
 */
export const sourcesOf = (known, bySlug) => ({
  audio: sourceMasses("probabilities", known.audio, bySlug),
  artist: sourceMasses("prior", known.artistPrior, bySlug),
  album: sourceMasses("prior", known.albumPrior, bySlug),
  artistAudio: sourceMasses(
    "probabilities",
    known.otherAudio?.length ? meanProbabilities(known.otherAudio) : null,
    bySlug,
  ),
  oldTags: sourceMasses("labels", known.oldTags, bySlug),
});

export const flagInputOf = (song, audio) => ({
  title: song.title,
  duration: song.duration,
  lyrics: song.lyrics,
  speech: audio?.speech,
  instrumental: audio?.instrumental,
});

/** What the LLM sees of one track. */
export const cardOf = ({ song, artistNames, albumTitle, artistPrior, albumPrior, audio, withLyrics = true }, fused) => ({
  artist: artistNames.join(", "),
  album: albumTitle ?? null,
  title: song.title,
  seconds: Math.round(song.duration),
  artistPrior: describe(artistPrior, "confidence"),
  albumPrior: describe(albumPrior, "confidence"),
  audioNodes: describe(audio?.nodes, "p"),
  speechLike: audio?.speech != null ? Math.round(audio.speech * 100) / 100 : null,
  dialogueLines: Math.round(dialogueShare(song.lyrics) * 100) / 100,
  candidates: fused.candidates,
  lyrics: withLyrics ? (plainLyrics(song.lyrics)?.slice(0, LYRICS_CHARS) ?? null) : null,
});

export const promptFor = (taxonomy, batch) => `For each music track answer four things. You can't hear it: use what you actually know about the artist and the release, the hints below and the lyrics excerpt.

1. genre: one of the track's "candidates", the most specific one you are sure of: a style, or its root when no style fits or you only know the root. "${UNKNOWN}" is a good answer when you are not sure. Never guess from how a name or a title sounds.
   artistPrior / albumPrior are what MusicBrainz and other models say about the artist and album (may be wrong). audioNodes come from a model that heard the track: right about the root ~83% of the time above 0.8, ~29% below 0.4.
2. language: the language of the vocals; "${NO_VOCALS}" for an instrumental; "other" if not listed. Use the lyrics; without them, what you know of the track.
3. kind: "song" for a normal track. "skit" for a spoken sketch, dialogue or voice message; "intro", "outro" or "interlude" for a short piece that opens, closes or links an album. A complete song with verses and a hook is a "song" even if its title says intro.
   speechLike is the audio model's probability of a skit; dialogueLines is the share of lyric lines that start with a dash.
4. lyricsTheme, from the excerpt: love (romantic love, desire), sad (sadness, loss, loneliness), party (partying, dancing, fun), violence (violence, threats, fights, crime), other, or none when there are no lyrics.

Nodes of the genre tree:
${taxonomy.nodes.map(nodeLine).join("\n")}

Tracks:
${batch.map(({ card }, n) => JSON.stringify({ n, ...card })).join("\n")}`;

export const answerFields = (bySlug) => ({
  genre: { type: SchemaType.STRING, format: "enum", enum: [...bySlug.keys(), UNKNOWN] },
  language: { type: SchemaType.STRING, format: "enum", enum: LANGUAGES },
  kind: { type: SchemaType.STRING, format: "enum", enum: KINDS },
  lyricsTheme: { type: SchemaType.STRING, format: "enum", enum: LYRICS_THEMES },
});

/** Does the LLM have to be asked about this song: genre in dispute, or flags the rules can't set. */
export const needsLlm = ({ sources, flagInput }, bySlug, params = DEFAULT_PARAMS) =>
  fuseGenre(sources, bySlug, params).disputed || needsFlagsLlm(flagInput);

/**
 * The `tagsV2` of a song. `answer` is the LLM's answer, null when it wasn't asked or failed:
 * a disputed genre then stays as the fusion left it, flags the rules couldn't set stay null.
 */
export const tagsFrom = ({ sources, flagInput, answer, theme = true }, bySlug, params = DEFAULT_PARAMS) => {
  const fused = applyArbiter(fuseGenre(sources, bySlug, params), answer?.genre, bySlug, params);
  const flags = decideFlags(flagInput, answer);
  return {
    version: TAGS_VERSION,
    nodes: fusedNodes(fused),
    rootConfidence: fused.rootConfidence,
    styleConfidence: fused.styleConfidence,
    arbiter: fused.arbiter ?? null,
    language: flags.language,
    kind: flags.kind,
    lyricsTheme: theme ? flags.lyricsTheme : null,
    at: new Date(),
  };
};
