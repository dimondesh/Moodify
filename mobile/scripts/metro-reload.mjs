// Dev helper: ask Metro to reload every connected app (same as pressing `r`).
import { createRequire } from 'node:module';
const WebSocket = createRequire(import.meta.url)('ws');
const port = process.argv[2] ?? '8081';
const ws = new WebSocket(`ws://localhost:${port}/message`);
ws.on('open', () => {
  ws.send(JSON.stringify({ version: 2, method: 'reload' }));
  setTimeout(() => ws.close(), 300);
});
ws.on('error', (e) => {
  console.error(`metro-reload: ${e.message}`);
  process.exit(1);
});
