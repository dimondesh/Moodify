// Collects `[player] AUTOTEST …` lines POSTed by src/dev/playerAutotest.ts
// (the simulator reaches the Mac's localhost). Prints them; exits after "done".
// Usage: node scripts/autotest-log.mjs [port=8099]
import { createServer } from 'node:http';

const port = Number(process.argv[2] ?? 8099);
createServer((req, res) => {
  let body = '';
  req.on('data', (c) => (body += c));
  req.on('end', () => {
    res.end('ok');
    if (req.url !== '/autotest-log') return;
    console.log(body);
    if (/ AUTOTEST \S+ done /.test(body)) setTimeout(() => process.exit(/ done PASS /.test(body) ? 0 : 1), 100);
  });
}).listen(port, () => console.log(`listening on :${port}`));
