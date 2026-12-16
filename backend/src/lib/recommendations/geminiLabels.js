// Batched Gemini labelling for the maintenance scripts: strict JSON schema, answers cached
// on disk so a rerun doesn't pay for them again.

import fs from "node:fs";
import { GoogleGenerativeAI, SchemaType } from "@google/generative-ai";

/** Two models label on their own; where they differ a person checks. */
export const LABEL_MODELS = ["gemini-3.1-pro-preview", "gemini-3.8-flash"];
const MAX_TRIES = 3;

/**
 * @param {object} options
 * @param {{key: string}[]} options.items
 * @param {(batch: object[]) => string} options.promptFor the answers refer to items by their index `n`
 * @param {Record<string, object>} options.fields schema of one answer, without `n`
 * @param {URL} options.cacheFile
 * @param {string[]} [options.models] default: both label models; the catalog retag passes only flash
 * @returns {Promise<Record<string, Record<string, object>>>} model → item key → answer
 */
export const labelWithModels = async ({ items, promptFor, fields, cacheFile, batchSize, models = LABEL_MODELS }) => {
  const genAI = new GoogleGenerativeAI(process.env.GEMINI_API_KEY);
  const cache = fs.existsSync(cacheFile) ? JSON.parse(fs.readFileSync(cacheFile, "utf8")) : {};
  const responseSchema = {
    type: SchemaType.ARRAY,
    items: {
      type: SchemaType.OBJECT,
      properties: { n: { type: SchemaType.INTEGER }, ...fields },
      required: ["n", ...Object.keys(fields)],
    },
  };

  const labelBatch = async (name, batch) => {
    const result = await genAI.getGenerativeModel({ model: name }).generateContent({
      contents: [{ role: "user", parts: [{ text: promptFor(batch) }] }],
      generationConfig: { responseMimeType: "application/json", responseSchema, temperature: 0 },
    });
    for (const { n, ...label } of JSON.parse(result.response.text())) {
      if (batch[n]) cache[name][batch[n].key] = label;
    }
    fs.writeFileSync(cacheFile, JSON.stringify(cache, null, 1));
    return result.response.usageMetadata;
  };

  const runModel = async (name) => {
    cache[name] ??= {};
    const usage = { input: 0, output: 0 };
    const missing = () => items.filter((item) => !cache[name][item.key]);
    for (let attempt = 1; attempt <= MAX_TRIES && missing().length; attempt++) {
      const todo = missing();
      for (let i = 0; i < todo.length; i += batchSize) {
        try {
          const used = await labelBatch(name, todo.slice(i, i + batchSize));
          usage.input += used.promptTokenCount;
          usage.output += used.totalTokenCount - used.promptTokenCount;
        } catch (error) {
          console.error(`${name}, try ${attempt}: ${error.message.slice(0, 300)}`);
        }
      }
    }
    const left = missing().length;
    console.log(`${name}: ${items.length - left}/${items.length} labelled, tokens in ${usage.input}, out ${usage.output}`);
    if (left) throw new Error("Some items have no label, run the script again");
  };

  await Promise.all(models.map(runModel));
  return cache;
};
