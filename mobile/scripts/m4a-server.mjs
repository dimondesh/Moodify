// Dev helper for the audio spike: serves a directory of audio files over HTTP
// with Range support (like a CDN) and an adjustable slow-network mode.
//
//   node scripts/m4a-server.mjs <dir> [port=8098]
//   curl 'localhost:8098/__net?kbps=256&latency=300'   # throttle (0 = unlimited); cut=200000 drops each connection after that many bytes
//   curl 'localhost:8098/__log'                         # request log as JSON lines
//
// Every request is logged (range asked, bytes sent, duration) so the spike can
// show which byte ranges the player fetched, e.g. after a seek.
import { createReadStream, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { basename, join } from 'node:path';

const dir = process.argv[2];
const port = Number(process.argv[3] ?? 8098);
if (!dir) {
  console.error('usage: node scripts/m4a-server.mjs <dir> [port]');
  process.exit(1);
}

const net = { kbps: 0, latency: 0, cut: 0 };
const log = [];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const types = { '.m3u8': 'application/vnd.apple.mpegurl', '.m4a': 'audio/mp4', '.mp4': 'audio/mp4', '.aac': 'audio/aac', '.ts': 'video/mp2t' };

async function send(res, file, start, end) {
  const stream = createReadStream(file, { start, end, highWaterMark: 16 * 1024 });
  let sent = 0;
  for await (const chunk of stream) {
    if (res.destroyed) break;
    // A lost connection: drop the socket after `cut` bytes.
    if (net.cut > 0 && sent >= net.cut) {
      res.destroy();
      break;
    }
    if (net.kbps > 0) {
      // Pace in ~50 ms slices so the client sees a steady trickle.
      const bytesPerSlice = Math.max(256, Math.floor((net.kbps * 1000) / 8 / 20));
      for (let o = 0; o < chunk.length && !res.destroyed; o += bytesPerSlice) {
        const part = chunk.subarray(o, o + bytesPerSlice);
        if (!res.write(part)) await new Promise((r) => res.once('drain', r));
        sent += part.length;
        await sleep(50);
      }
    } else {
      if (!res.write(chunk)) await new Promise((r) => res.once('drain', r));
      sent += chunk.length;
    }
  }
  res.end();
  return sent;
}

createServer(async (req, res) => {
  const url = new URL(req.url, `http://localhost:${port}`);
  if (url.pathname === '/__net') {
    if (url.searchParams.has('kbps')) net.kbps = Number(url.searchParams.get('kbps'));
    if (url.searchParams.has('latency')) net.latency = Number(url.searchParams.get('latency'));
    if (url.searchParams.has('cut')) net.cut = Number(url.searchParams.get('cut'));
    if (url.searchParams.has('clear')) log.length = 0;
    res.end(JSON.stringify(net) + '\n');
    return;
  }
  if (url.pathname === '/__log') {
    res.end(log.map((l) => JSON.stringify(l)).join('\n') + '\n');
    return;
  }

  const file = join(dir, basename(decodeURIComponent(url.pathname)));
  let size;
  try {
    size = statSync(file).size;
  } catch {
    res.writeHead(404).end();
    return;
  }
  const t0 = Date.now();
  if (net.latency) await sleep(net.latency);

  const type = types[file.slice(file.lastIndexOf('.'))] ?? 'application/octet-stream';
  const range = req.headers.range;
  let start = 0;
  let end = size - 1;
  let status = 200;
  if (range) {
    const m = /^bytes=(\d*)-(\d*)$/.exec(range);
    if (!m || (m[1] === '' && m[2] === '')) {
      res.writeHead(416, { 'Content-Range': `bytes */${size}` }).end();
      return;
    }
    if (m[1] === '') {
      start = Math.max(0, size - Number(m[2]));
    } else {
      start = Number(m[1]);
      if (m[2] !== '') end = Math.min(size - 1, Number(m[2]));
    }
    if (start > end || start >= size) {
      res.writeHead(416, { 'Content-Range': `bytes */${size}` }).end();
      return;
    }
    status = 206;
  }
  const headers = {
    'Content-Type': type,
    'Accept-Ranges': 'bytes',
    'Content-Length': end - start + 1,
    'Cache-Control': 'public, max-age=31536000, immutable',
  };
  if (status === 206) headers['Content-Range'] = `bytes ${start}-${end}/${size}`;
  res.writeHead(status, headers);

  const entry = { t: new Date().toISOString().slice(11, 23), method: req.method, file: basename(file), range: range ?? null, status, size };
  if (req.method === 'HEAD') {
    res.end();
    log.push({ ...entry, sent: 0, ms: Date.now() - t0 });
    return;
  }
  // Logged at start too: a player keeps a streaming request open (TCP
  // backpressure) until it seeks or finishes, so the end may come much later.
  log.push({ ...entry, event: 'start' });
  const sent = await send(res, file, start, end);
  log.push({ ...entry, event: 'end', sent, ms: Date.now() - t0, aborted: sent < end - start + 1 });
}).listen(port, () => console.log(`m4a-server: ${dir} on :${port}`));
