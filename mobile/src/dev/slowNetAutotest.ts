/**
 * Dev-only: the player on a slow network, `moodifyDevScreen` = "<id>|/|slownet".
 * Plays files from `node scripts/m4a-server.mjs <dir>` (0.m4a, 1.m4a, …) with
 * its throttling, and measures what the user feels: how long the JS thread is
 * blocked (taps wait for it), how fast a skip shows and silences the old
 * track, fast skipping, pause while a track opens, stalls while playing.
 */
import { getAudioEngine } from '@/audio/RNAudioEngine';
import { usePlayerStore } from '@/player/usePlayerStore';
import type { Song } from '@moodify/shared/types';

const HOST = 'http://localhost:8098';
const FILES = 5;
/** The longest a tap may wait for the JS thread. */
const MAX_BLOCK_MS = 120;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function waitFor(check: () => boolean, timeoutMs: number, stepMs = 10): Promise<boolean> {
  const until = Date.now() + timeoutMs;
  while (Date.now() < until) {
    if (check()) return true;
    await sleep(stepMs);
  }
  return check();
}

export async function runSlowNetAutotest(runId: string) {
  let failed = 0;
  const send = (line: string) =>
    void fetch('http://localhost:8099/autotest-log', { method: 'POST', body: line }).catch(() => {});
  const report = (step: string, ok: boolean, detail = '') => {
    if (!ok) failed++;
    const line = `[player] AUTOTEST ${runId} slownet-${step} ${ok ? 'PASS' : 'FAIL'} ${detail}`;
    console.log(line);
    send(line);
  };
  (globalThis as { __moodifyPlayerLog?: (l: string) => void }).__moodifyPlayerLog = send;
  const net = (query: string) => fetch(`${HOST}/__net?${query}`);
  const engine = getAudioEngine();
  const player = usePlayerStore.getState;
  const onSource = (i: number) => engine.snapshot().source === `${HOST}/${i}.m4a`;
  const sounding = (i: number) =>
    onSource(i) && engine.snapshot().state === 'playing' && engine.snapshot().position > 0.05;

  // The JS thread's longest pause: a timer that should fire every 10 ms.
  let last = Date.now();
  let blocked = 0;
  const probe = setInterval(() => {
    blocked = Math.max(blocked, Date.now() - last - 10);
    last = Date.now();
  }, 10);
  const takeBlocked = () => {
    const ms = blocked;
    blocked = 0;
    last = Date.now();
    return ms;
  };

  try {
    await net('kbps=0&latency=0');
    const base = player().queue[0];
    const songs: Song[] = Array.from({ length: FILES }, (_, i) => ({
      ...base,
      _id: `slownet${i}`,
      title: `Slow ${i}`,
      albumId: null,
      duration: 120,
      lyrics: '',
      audioUrl: `${HOST}/${i}.m4a`,
      instrumentalAudioUrl: null,
    }));
    player().clearUserQueue();
    await net('kbps=400&latency=800');
    takeBlocked();

    let t0 = Date.now();
    await player().playAlbum(songs, 0);
    let ok = await waitFor(() => sounding(0), 30_000);
    let block = takeBlocked();
    report('start', ok && block < MAX_BLOCK_MS, `sound in ${Date.now() - t0}ms, JS blocked ${block}ms`);

    // A skip before anything is preloaded: the old track goes silent at once.
    t0 = Date.now();
    await player().playNext();
    const shown = Date.now() - t0;
    await waitFor(() => !sounding(0) && !engine.outgoing(), 30_000);
    const silent = Date.now() - t0;
    ok = await waitFor(() => sounding(1), 30_000);
    block = takeBlocked();
    report(
      'skip',
      ok && silent < 200 && block < MAX_BLOCK_MS,
      `shown ${shown}ms, old one silent ${silent}ms, sound ${Date.now() - t0}ms, JS blocked ${block}ms`,
    );

    // Pause right after a skip: the button answers, the track doesn't start.
    await player().playNext();
    await sleep(100);
    player().togglePlay();
    await sleep(6000);
    ok = engine.snapshot().state !== 'playing';
    player().togglePlay();
    ok = ok && (await waitFor(() => sounding(2), 30_000));
    block = takeBlocked();
    report('pause-while-opening', ok && block < MAX_BLOCK_MS, `JS blocked ${block}ms`);

    // Fast skipping: every tap counts, only the last track plays.
    await player().playPrevious();
    await player().playPrevious();
    await waitFor(() => sounding(0), 30_000);
    takeBlocked();
    t0 = Date.now();
    for (let i = 0; i < 4; i++) {
      void player().playNext();
      await sleep(120);
    }
    const landed = player().currentSong?._id;
    const taps = Date.now() - t0;
    ok = await waitFor(() => sounding(4), 30_000);
    block = takeBlocked();
    report(
      'fast-skips',
      ok && landed === 'slownet4' && block < MAX_BLOCK_MS,
      `on ${landed} after ${taps}ms, sound ${Date.now() - t0}ms, JS blocked ${block}ms`,
    );

    // The connection dies for a while: what was read ahead plays on.
    await net('kbps=0&latency=0');
    await sleep(4000);
    const ahead = engine.bufferedAhead ?? 0;
    const p0 = engine.snapshot().position;
    await net('kbps=1&latency=0');
    await sleep(12_000);
    const played = engine.snapshot().position - p0;
    report('dropout', played > 11, `${ahead.toFixed(0)}s ahead, played ${played.toFixed(1)}s of 12 s`);
    await net('kbps=0&latency=0');

    // Connections are cut mid-file again and again: reopened where they stopped, unheard.
    await player().playAlbum(songs, 2);
    await waitFor(() => sounding(2), 30_000);
    await net('kbps=800&latency=0&cut=200000');
    await player().playAlbum(songs, 1);
    await waitFor(() => sounding(1), 30_000);
    const c0 = engine.snapshot().position;
    await sleep(15_000);
    const through = engine.snapshot().position - c0;
    report('cut-connections', through > 14, `played ${through.toFixed(1)}s of 15 s`);
    await net('kbps=0&latency=0&cut=0');

    // A seek beyond what is read, on a slow network: the position stays on the target.
    await player().playAlbum(songs, 3);
    await waitFor(() => sounding(3), 30_000);
    await net('kbps=400&latency=800');
    takeBlocked();
    t0 = Date.now();
    player().seekToTime(60);
    let jumpedBack = false;
    ok = await waitFor(() => {
      const p = engine.snapshot().position;
      if (p < 59) jumpedBack = true;
      return p > 60.3;
    }, 30_000);
    block = takeBlocked();
    report('seek', ok && !jumpedBack && block < MAX_BLOCK_MS, `sound in ${Date.now() - t0}ms, JS blocked ${block}ms`);
  } catch (e) {
    report('error', false, String(e));
  } finally {
    clearInterval(probe);
    void net('kbps=0&latency=0');
    player().clearQueue();
    send(`[player] AUTOTEST ${runId} done ${failed === 0 ? 'PASS' : 'FAIL'} failed=${failed}`);
  }
  return failed;
}
