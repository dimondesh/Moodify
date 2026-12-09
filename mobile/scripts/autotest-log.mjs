// Collects `[player] AUTOTEST …` lines POSTed by src/dev/playerAutotest.ts
// (the simulator reaches the Mac's localhost). Prints them; exits after "done".
// Usage: node scripts/autotest-log.mjs [port=8099] [runId]
// With runId it waits for that run's own "done" (a combined run sends one per suite).
import { createServer } from 'node:http';

const port = Number(process.argv[2] ?? 8099);
let started;
const until = process.argv[3];
const doneRe = until ? new RegExp(` AUTOTEST ${until.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} done `) : / AUTOTEST \S+ done /;
createServer((req, res) => {
  let body = '';
  req.on('data', (c) => (body += c));
  req.on('end', () => {
    res.end('ok');
    if (req.url !== '/autotest-log') return;
    // Seconds since the first line: where a run spends its time.
    started ??= Date.now();
    console.log(`${((Date.now() - started) / 1000).toFixed(1).padStart(6)}s ${body}`);
    if (doneRe.test(body)) setTimeout(() => process.exit(/ done PASS /.test(body) ? 0 : 1), 100);
  });
}).listen(port, () => console.log(`listening on :${port}`));
