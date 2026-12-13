// Reads docs/recs-eval/tag-mapping.csv (mapOldTags.js, may be fixed by hand). Scripts only.

import fs from "node:fs";
import { parseCsv, UNKNOWN } from "./goldenSet.js";
import { CONTEXT_PREFIX } from "./taxonomy.js";

const FILE = new URL("../../../../docs/recs-eval/tag-mapping.csv", import.meta.url);

/** A typo in a hand fix stops the run. */
export const readTagMapping = (taxonomy, text = fs.readFileSync(FILE, "utf8")) => {
  const nodes = new Set(taxonomy.nodes.map((n) => n.slug));
  const contexts = new Set(taxonomy.contexts.map((c) => CONTEXT_PREFIX + c.slug));
  const rows = parseCsv(text).map((row, index) => {
    const target = row.target.trim();
    if (target !== UNKNOWN && target !== "" && !nodes.has(target) && !contexts.has(target)) {
      throw new Error(`tag-mapping.csv row ${index + 2} (${row.name}): unknown target "${target}"`);
    }
    return {
      kind: row.kind,
      name: row.name,
      id: row.id,
      node: nodes.has(target) ? target : null,
      context: contexts.has(target) ? target.slice(CONTEXT_PREFIX.length) : null,
    };
  });
  const genreTargets = new Map(
    rows.filter((r) => r.kind === "genre" && r.node).map((r) => [r.name, r.node]),
  );
  return { rows, genreTargets };
};
