// Dev helper for the phase-0 audio spike: serves a run id the spike screen polls;
// a new id starts src/audio/spike/autotest.ts (ids starting with "mem" run only the
// memory-source steps, "m4a" the same suite on .m4a files from m4a-server.mjs, "slow"
// the throttled-network test, "slowhls" the same test on a local HLS copy, "dropm4a"/"drophls"
// a connection-drop test (host restarts m4a-server.mjs mid-play), "m4amem" the .m4a
// played from memory (system decoder, offline path), "play" just
// starts track 1). Usage: node scripts/spike-cmd.mjs [runId]
import { createServer } from 'node:http';

const run = process.argv[2] ?? String(Date.now());
createServer((req, res) => {
  // The app POSTs its AUTOTEST lines here, so results don't depend on which
  // Metro terminal the app is attached to.
  if (req.method === 'POST' && req.url === '/spike-log') {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      console.log(body);
      res.end();
    });
    return;
  }
  res.writeHead(req.url === '/spike-cmd' ? 200 : 404, { 'content-type': 'text/plain' });
  res.end(req.url === '/spike-cmd' ? run : '');
}).listen(8099, () => console.log(`spike-cmd: serving run ${run} on :8099`));
