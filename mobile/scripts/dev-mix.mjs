// Dev only: AutoMix analysis for songs the database has none for yet, without
// writing to the database. Downloads each song's .m4a (the player's timeline),
// sends it to the local analyzer (POST /mix, docker-compose service on :5001)
// and writes the result to the booted simulator app's Documents/devmix/<id>.json,
// which src/player/mixCache.ts reads in __DEV__ when the API answers 404.
//
//   node mobile/scripts/dev-mix.mjs <songId> [<songId>…]
//   node mobile/scripts/dev-mix.mjs --seed      # the dev screen's queue (trending + radio, 8 songs)
//   options: --api=http://localhost:5002/api --analyzer=http://localhost:5001 --force
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const args = process.argv.slice(2);
const opt = (name, fallback) => args.find((a) => a.startsWith(`--${name}=`))?.split('=').slice(1).join('=') ?? fallback;
const api = opt('api', 'http://localhost:5002/api');
const analyzer = opt('analyzer', 'http://localhost:5001');
const force = args.includes('--force');
const BUNDLE = 'com.moodify.mobile';

const getJson = async (url) => {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  return res.json();
};

let ids = args.filter((a) => !a.startsWith('--'));
if (args.includes('--seed')) {
  // Same queue as openDevScreen in src/dev/playerAutotest.ts.
  const seed = await getJson(`${api}/songs/trending`);
  const radio = seed[0] ? await getJson(`${api}/songs/${seed[0]._id}/radio`) : [];
  ids = [...seed, ...radio].slice(0, 8).map((s) => s._id);
}
if (ids.length === 0) {
  console.error('usage: node mobile/scripts/dev-mix.mjs <songId>… | --seed');
  process.exit(1);
}

const container = execFileSync('xcrun', ['simctl', 'get_app_container', 'booted', BUNDLE, 'data']).toString().trim();
const outDir = join(container, 'Documents', 'devmix');
mkdirSync(outDir, { recursive: true });

async function analyse(id) {
  const out = join(outDir, `${id}.json`);
  const song = await getJson(`${api}/songs/${id}`);
  const label = `${song.title} — ${(song.artist ?? []).map((a) => a.name ?? a).join(', ')}`;
  if (!force && existsSync(out)) return `${id} ${label}: already there`;
  const existing = await fetch(`${api}/songs/${id}/mix`);
  if (existing.ok && !force) return `${id} ${label}: the API has an analysis`;
  if (!song.audioUrl) return `${id} ${label}: no audioUrl`;
  const audio = await fetch(song.audioUrl);
  if (!audio.ok) throw new Error(`${song.audioUrl}: HTTP ${audio.status}`);
  const form = new FormData();
  form.append('file', new Blob([await audio.arrayBuffer()], { type: 'audio/mp4' }), `${id}.m4a`);
  const t0 = Date.now();
  const res = await fetch(`${analyzer}/mix`, { method: 'POST', body: form });
  if (!res.ok) throw new Error(`analyzer: HTTP ${res.status} ${await res.text()}`);
  const { mix } = await res.json();
  if (!mix) return `${id} ${label}: analyzer found no grid`;
  writeFileSync(out, JSON.stringify({ ...mix, songId: id }));
  return (
    `${id} ${label}: ${mix.bpm.toFixed(1)} bpm (start ${mix.startBpm.toFixed(1)}${mix.startStable ? '' : '?'}, ` +
    `end ${mix.endBpm.toFixed(1)}${mix.endStable ? '' : '?'}), ${mix.camelot ?? '–'}, intro→${mix.introEnd.toFixed(1)}s, ` +
    `outro ${mix.outroStart.toFixed(1)}s, ${((Date.now() - t0) / 1000).toFixed(0)}s`
  );
}

// The analyzer runs a pool of workers (ANALYZER_WORKERS, 4).
const queue = [...ids];
await Promise.all(
  Array.from({ length: Math.min(4, queue.length) }, async () => {
    for (let id = queue.shift(); id; id = queue.shift()) {
      try {
        console.log(await analyse(id));
      } catch (e) {
        console.log(`${id}: FAILED ${e.message}`);
      }
    }
  }),
);
console.log(`→ ${outDir}`);
