// The genre tree and the way old free-text tags map onto it. Pure apart from
// readTaxonomy(), which song tagging at ingest uses too, so the tree is in the repo, not in docs/.

import fs from "node:fs";

export const TAXONOMY_FILE = new URL("./taxonomy.json", import.meta.url);

export const readTaxonomy = () => JSON.parse(fs.readFileSync(TAXONOMY_FILE, "utf8"));

/** slug → node; a broken tree stops the script. */
export const indexNodes = (nodes) => {
  const bySlug = new Map(nodes.map((n) => [n.slug, n]));
  if (bySlug.size !== nodes.length) throw new Error("taxonomy: duplicate node slug");
  for (const node of nodes) {
    if (node.parent && !bySlug.has(node.parent)) {
      throw new Error(`taxonomy: ${node.slug} has no parent ${node.parent}`);
    }
  }
  return bySlug;
};

const rootOf = (slug, bySlug) => bySlug.get(slug).parent ?? slug;

// --- old tag → node or context ---

export const CONTEXT_PREFIX = "context:";

const plain = (name) => name.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");

/** Spellings that need no model; tags named like a node's slug or English name match by themselves. */
const GENRE_ALIASES = {
  "hip-hop": ["rap", "russian rap"],
  rock: ["alternative", "indie"],
  "punk-hardcore": ["punk"],
  "rnb-soul": ["r&b", "rnb"],
  "soul-funk": ["soul", "funk"],
  "nu-metal": ["nu metal", "alternative metal"],
  "heavy-thrash": ["heavy metal", "thrash metal"],
  deathcore: ["death metal"],
  "hard-rock": ["hard rock", "classic rock"],
  "gangsta-rap": ["gangsta rap", "west coast rap", "west coast hip-hop", "g-funk"],
  rage: ["rage rap"],
  plugg: ["pluggnb"],
  shoegaze: ["dream pop"],
  "post-punk": ["new wave"],
  house: ["techno"],
  "pop-rap": ["melodic rap"],
  "pop-punk": ["emo"],
  grindcore: ["goregrind"],
};

const MOOD_ALIASES = {
  calm: ["calm", "chill", "relaxed", "relaxing", "peaceful"],
  "good-mood": ["happy", "uplifting", "cheerful", "joyful", "feel-good"],
  sad: ["sad", "melancholic", "melancholy", "somber", "sorrowful"],
  romance: ["romantic"],
  anger: ["angry", "aggressive", "furious"],
  party: ["party"],
  workout: ["workout"],
  focus: ["focus"],
  sleep: ["sleep", "sleepy"],
};

/**
 * @param {"genre" | "mood"} kind
 * @returns {string | null} node slug, "context:<slug>", or null when a model has to decide
 */
export const ruleTarget = (kind, name, taxonomy) => {
  const key = plain(name);
  const matches = (names) => names.some((n) => n && plain(n) === key);
  if (kind === "mood") {
    const context = taxonomy.contexts.find((c) =>
      matches([c.localizedNames.en, ...(MOOD_ALIASES[c.slug] ?? [])]),
    );
    return context ? CONTEXT_PREFIX + context.slug : null;
  }
  // Exact slug first: "Pop" must not end up in a style that lists it in its name.
  const node =
    taxonomy.nodes.find((n) => matches([n.slug])) ??
    taxonomy.nodes.find((n) => matches([n.localizedNames.en, ...(GENRE_ALIASES[n.slug] ?? [])]));
  return node?.slug ?? null;
};

/** The old tagger had no core genre for these: any of their tags beats the first one. */
const ROOTS_WITHOUT_CORE_GENRE = new Set(["latin", "afrobeats", "soundtrack"]);

/**
 * Genre nodes of a song from its old genres, core genre first.
 * @param {string[]} genreNames
 * @param {Map<string, string>} targets old genre name → node slug
 * @returns {string[]} [style, root], [root] or []
 */
export const songGenreNodes = (genreNames, targets, bySlug) => {
  const slugs = genreNames.map((n) => targets.get(n)).filter((s) => s && bySlug.has(s));
  if (!slugs.length) return [];
  const roots = slugs.map((s) => rootOf(s, bySlug));
  const root = roots.find((r) => ROOTS_WITHOUT_CORE_GENRE.has(r)) ?? roots[0];
  const style = slugs.find((s, i) => roots[i] === root && s !== root);
  return style ? [style, root] : [root];
};
