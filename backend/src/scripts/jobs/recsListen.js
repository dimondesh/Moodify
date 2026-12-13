#!/usr/bin/env node
/**
 * The blind listening page of phase 2, on localhost only. Ratings are saved to
 * docs/recs-eval/phase2/ratings.json on every change; the key file is never served.
 *
 *   cd backend && node src/scripts/jobs/recsListen.js [--dir <folder>]   # http://localhost:5177
 */
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";

const PORT = 5177;
const MAX_BODY = 100_000;
const dirArg = process.argv.indexOf("--dir");
const dir =
  dirArg > 0
    ? path.resolve(process.argv[dirArg + 1])
    : fileURLToPath(new URL("../../../../docs/recs-eval/phase2/", import.meta.url));
const RATINGS = path.join(dir, "ratings.json");
const PAGE = fileURLToPath(new URL("recsListen.html", import.meta.url));

const items = JSON.parse(fs.readFileSync(path.join(dir, "blind.json"), "utf8"));
const ratings = () => (fs.existsSync(RATINGS) ? JSON.parse(fs.readFileSync(RATINGS, "utf8")) : {});

const send = (res, status, type, body) => {
  res.writeHead(status, { "Content-Type": `${type}; charset=utf-8`, "Cache-Control": "no-store" });
  res.end(body);
};

http
  .createServer((req, res) => {
    if (req.method === "GET" && req.url === "/") {
      return send(res, 200, "text/html", fs.readFileSync(PAGE));
    }
    if (req.method === "GET" && req.url === "/data") {
      return send(res, 200, "application/json", JSON.stringify({ items, ratings: ratings() }));
    }
    // JSON only: another site can't send it here without a preflight, which gets a 404.
    if (req.method === "POST" && req.url === "/ratings" && req.headers["content-type"] === "application/json") {
      let body = "";
      req.on("data", (chunk) => {
        body += chunk;
        if (body.length > MAX_BODY) req.destroy();
      });
      req.on("end", () => {
        try {
          const { id, set, score, comment } = JSON.parse(body);
          const item = items.find((i) => i.id === id);
          const all = ratings();
          if (!item) throw new Error("unknown source");
          all[id] ??= { scores: item.sets.map(() => null), comment: "" };
          if (comment !== undefined) all[id].comment = String(comment);
          else if (set in item.sets && [1, 2, 3, 4, 5].includes(score)) all[id].scores[set] = score;
          else throw new Error("bad rating");
          fs.writeFileSync(RATINGS, JSON.stringify(all, null, 1));
          send(res, 200, "application/json", "{}");
        } catch (error) {
          send(res, 400, "text/plain", error.message);
        }
      });
      return undefined;
    }
    return send(res, 404, "text/plain", "not found");
  })
  .listen(PORT, "127.0.0.1", () => console.log(`http://localhost:${PORT}`));
