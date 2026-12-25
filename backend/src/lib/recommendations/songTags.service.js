// Ingest step of phase 3: tag a new song (genre fusion + arbiter, language, kind, lyrics theme) and
// store it as Song.tagsV2. Called from applyAudioAnalysis, after the song's
// SongFeatures exist. The catalog was tagged by scripts/jobs/retagSongs.js with the same code.

import { GoogleGenerativeAI, SchemaType } from "@google/generative-ai";
import { Album } from "../../models/album.model.js";
import { Artist } from "../../models/artist.model.js";
import { Song } from "../../models/song.model.js";
import { SongFeatures } from "../../models/songFeatures.model.js";
import { reportGeminiError } from "../integrations/serviceHealth.service.js";
import { DEFAULT_PARAMS, fuseGenre } from "./fusion.js";
import {
  answerFields,
  cardOf,
  flagInputOf,
  needsLlm,
  promptFor,
  sourcesOf,
  tagsFrom,
  TAGGING_MODEL,
} from "./songTags.js";
import { indexNodes, readTaxonomy } from "./taxonomy.js";

let tree = null;
const loadTree = () => {
  if (!tree) {
    const taxonomy = readTaxonomy();
    tree = { taxonomy, bySlug: indexNodes(taxonomy.nodes) };
  }
  return tree;
};

/** One request for one song; null on any failure (the song is then tagged without the LLM). */
const askModel = async (card) => {
  const { taxonomy, bySlug } = loadTree();
  try {
    const genAI = new GoogleGenerativeAI(process.env.GEMINI_API_KEY);
    const result = await genAI.getGenerativeModel({ model: TAGGING_MODEL }).generateContent({
      contents: [{ role: "user", parts: [{ text: promptFor(taxonomy, [{ card }]) }] }],
      generationConfig: {
        responseMimeType: "application/json",
        temperature: 0,
        responseSchema: {
          type: SchemaType.ARRAY,
          items: {
            type: SchemaType.OBJECT,
            properties: { n: { type: SchemaType.INTEGER }, ...answerFields(bySlug) },
            required: ["n", ...Object.keys(answerFields(bySlug))],
          },
        },
      },
    });
    const [{ n, ...answer }] = JSON.parse(result.response.text());
    return answer;
  } catch (err) {
    console.warn(`[SongTags] LLM failed: ${err.message.slice(0, 200)}`);
    await reportGeminiError(err);
    return null;
  }
};

/**
 * Tag one song from what is stored about it. Throws if the song has no SongFeatures yet.
 * @returns {Promise<object>} the stored tagsV2
 */
export async function tagSongAndSave(song) {
  const { bySlug } = loadTree();
  const features = await SongFeatures.findOne({ song: song._id }).lean();
  if (!features) throw new Error("no SongFeatures");

  const artists = await Artist.find({ _id: { $in: song.artist } }).select("name genreNodes").lean();
  const byId = new Map(artists.map((a) => [String(a._id), a]));
  const ordered = song.artist.map((id) => byId.get(String(id))).filter(Boolean);
  const album = song.albumId
    ? await Album.findById(song.albumId).select("title genreNodes").lean()
    : null;
  const others = await Song.find({ artist: song.artist[0], _id: { $ne: song._id } })
    .select("_id")
    .lean();
  const otherAudio = await SongFeatures.find({ song: { $in: others.map((s) => s._id) } })
    .select("nodes roots")
    .lean();

  const context = {
    sources: sourcesOf(
      {
        audio: features,
        artistPrior: ordered.find((a) => a.genreNodes?.length)?.genreNodes ?? null,
        albumPrior: album?.genreNodes,
        otherAudio,
        oldTags: song.genreNodes,
      },
      bySlug,
    ),
    flagInput: flagInputOf(song, features),
  };
  let answer = null;
  if (needsLlm(context, bySlug)) {
    const fused = fuseGenre(context.sources, bySlug, DEFAULT_PARAMS);
    answer = await askModel(
      cardOf(
        {
          song,
          artistNames: ordered.map((a) => a.name),
          albumTitle: album?.title,
          artistPrior: ordered.find((a) => a.genreNodes?.length)?.genreNodes,
          albumPrior: album?.genreNodes,
          audio: features,
        },
        fused,
      ),
    );
  }
  const tags = tagsFrom({ ...context, answer }, bySlug, DEFAULT_PARAMS);
  await Song.updateOne({ _id: song._id }, { $set: { tagsV2: tags } });
  return tags;
}
