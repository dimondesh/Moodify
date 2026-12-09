/**
 * Dev-only: measures what a track switch does to the output, to find clicks
 * and dropouts: `moodifyDevScreen` = "<id>|/|clicks". After each switch it
 * reads the last ~0.7 s of the engine's output and reports silent gaps inside
 * the audio (a hard stop + hard start sounds like a double click) and the
 * largest sample jump against the signal level. Report only, no PASS/FAIL
 * thresholds beyond "no gap".
 */
import { getAudioEngine } from '@/audio/RNAudioEngine';
import { useAudioSettingsStore } from '@/player/useAudioSettingsStore';
import { usePlayerStore } from '@/player/usePlayerStore';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function waitFor(check: () => boolean, timeoutMs: number, stepMs = 50): Promise<boolean> {
  const until = Date.now() + timeoutMs;
  while (Date.now() < until) {
    if (check()) return true;
    await sleep(stepMs);
  }
  return check();
}

/**
 * Dropouts: silent runs (|x| < 1e-4, ≥ 2 ms) with loud audio right before and
 * after (hard edges, heard as clicks). Quiet passages, like a track's intro,
 * hover near zero without loud edges and don't count. Plus the largest jump.
 */
export function analyseSwitch(x: Float32Array, sampleRate: number) {
  const minRun = Math.round(sampleRate / 500);
  const edge = Math.round(sampleRate / 200);
  const rmsOf = (from: number, to: number) => {
    let sum = 0;
    const a = Math.max(0, from);
    const b = Math.min(x.length, to);
    for (let i = a; i < b; i++) sum += x[i] * x[i];
    return b > a ? Math.sqrt(sum / (b - a)) : 0;
  };
  const gaps: { at: number; ms: number }[] = [];
  let runStart = -1;
  for (let i = 0; i < x.length; i++) {
    const silent = Math.abs(x[i]) < 1e-4;
    if (silent && runStart < 0) runStart = i;
    if (!silent) {
      if (
        runStart > 0 &&
        i - runStart >= minRun &&
        rmsOf(runStart - edge, runStart) > 0.02 &&
        rmsOf(i, i + edge) > 0.02
      ) {
        gaps.push({ at: Math.round((runStart / sampleRate) * 1000), ms: +(((i - runStart) / sampleRate) * 1000).toFixed(1) });
      }
      runStart = -1;
    }
  }
  let sum = 0;
  let maxJump = 0;
  let jumpAt = 0;
  for (let i = 1; i < x.length; i++) {
    sum += x[i] * x[i];
    const d = Math.abs(x[i] - x[i - 1]);
    if (d > maxJump) {
      maxJump = d;
      jumpAt = i;
    }
  }
  const rms = Math.sqrt(sum / x.length);
  return {
    gaps,
    maxJump: +maxJump.toFixed(3),
    jumpAtMs: Math.round((jumpAt / sampleRate) * 1000),
    rms: +rms.toFixed(3),
  };
}

/**
 * Where a skip's delay goes: `moodifyDevScreen` = "<id>|/|latency". For each
 * skip: playNext() until the store switched (song data fetch), then until the
 * engine opened the new source, then until the new deck actually advances.
 */
export async function runSkipLatencyAutotest(runId: string) {
  const send = (line: string) =>
    void fetch('http://localhost:8099/autotest-log', { method: 'POST', body: line }).catch(() => {});
  const logs: { at: number; line: string }[] = [];
  (globalThis as { __moodifyPlayerLog?: (l: string) => void }).__moodifyPlayerLog = (l) => {
    logs.push({ at: Date.now(), line: l });
    send(l);
  };
  const engine = getAudioEngine();
  const player = usePlayerStore.getState;
  const playing = () => engine.snapshot().state === 'playing';
  const measure = async (label: string) => {
    await waitFor(playing, 8000);
    // Listen a little first: the next song is prepared 2 s in.
    await sleep(3000);
    logs.length = 0;
    const from = player().currentSong?._id;
    const hydrated = Boolean(peekNext()?.audioUrl);
    const t0 = Date.now();
    const p = player().playNext();
    await waitFor(() => player().currentSong?._id !== from, 5000, 2);
    const tStore = Date.now() - t0;
    await p;
    await waitFor(() => logs.some((l) => l.line.includes('open ')), 5000, 2);
    const openLog = logs.find((l) => l.line.includes('open '));
    const tOpen = openLog ? openLog.at - t0 : -1;
    await waitFor(() => engine.snapshot().source !== null && playing() && engine.snapshot().position > 0.02, 5000, 2);
    const tSound = Date.now() - t0;
    const line = `[player] AUTOTEST ${runId} latency-${label} PASS store=${tStore}ms opened=${tOpen}ms sounding=${tSound}ms nextHydrated=${hydrated} ${openLog?.line ?? ''}`;
    console.log(line);
    send(line);
  };
  const peekNext = () => {
    const s = player();
    return s.userQueue[0] ?? s.queue[s.currentIndex + 1] ?? null;
  };
  try {
    if (!player().isPlaying) player().togglePlay();
    for (let i = 1; i <= 4; i++) await measure(`skip${i}`);
    // Next one preloaded (as 30 s before the end).
    await waitFor(playing, 8000);
    player().seekToTime(engine.snapshot().duration - 25);
    await waitFor(() => engine.preloadedSource !== null, 8000);
    await measure('skip-preloaded');
  } finally {
    if (player().isPlaying) player().togglePlay();
    send(`[player] AUTOTEST ${runId} done PASS`);
  }
}

/** Timer and audio-clock granularity (render quanta, iOS IO buffer). */
const STALL_TOLERANCE_MS = 25;

export async function runClickAutotest(runId: string) {
  let failed = 0;
  const send = (line: string) =>
    void fetch('http://localhost:8099/autotest-log', { method: 'POST', body: line }).catch(() => {});
  const report = (step: string, ok: boolean, detail = '') => {
    if (!ok) failed++;
    const line = `[player] AUTOTEST ${runId} click-${step} ${ok ? 'PASS' : 'FAIL'} ${detail}`;
    console.log(line);
    send(line);
  };
  (globalThis as { __moodifyPlayerLog?: (l: string) => void }).__moodifyPlayerLog = send;
  const engine = getAudioEngine();
  const tap = engine.debugOutputTap();
  const buf = new Float32Array(tap.fftSize);
  const player = usePlayerStore.getState;
  const settings = useAudioSettingsStore.getState;
  const playing = () => engine.snapshot().state === 'playing';
  /** `expectNoGap` false: report only (a pause is silence by definition). */
  const capture = async (
    step: string,
    action: () => Promise<void> | void,
    afterMs = 350,
    expectNoGap = true,
  ) => {
    await waitFor(playing, 8000);
    await sleep(1500);
    // The analyser only sees rendered audio: while the context is suspended
    // (no deck playing for a moment, e.g. a hard cut) nothing is rendered and
    // the silence never reaches its buffer. The audio clock falling behind
    // the wall clock shows that time instead.
    const w0 = Date.now();
    const c0 = engine.ctx.currentTime;
    await action();
    await sleep(afterMs);
    const stalledMs = Math.round(Date.now() - w0 - (engine.ctx.currentTime - c0) * 1000);
    tap.getFloatTimeDomainData(buf);
    const r = analyseSwitch(buf, engine.ctx.sampleRate);
    const ok = r.gaps.length === 0 && stalledMs < STALL_TOLERANCE_MS;
    report(step, !expectNoGap || ok, JSON.stringify({ stalledMs, ...r }));
  };

  try {
    settings().setCrossfadeSeconds(0);
    if (!player().isPlaying) player().togglePlay();
    await waitFor(playing, 8000);
    await sleep(2000);
    // Reference: plain playback, no switch.
    await capture('steady', () => {});
    await capture('skip-cut', () => player().playNext());
    await capture('skip-cut-preloaded', async () => {
      await waitFor(() => engine.preloadedSource !== null, 8000);
      await player().playNext();
    });
    await capture('previous-cut', () => player().playPrevious());
    settings().setCrossfadeSeconds(6);
    await capture('skip-fade', () => player().playNext(), 700);
    await capture('double-skip-fade', async () => {
      await player().playNext();
      await sleep(150);
      await player().playNext();
    }, 700);
    await capture(
      'pause-play',
      async () => {
        player().togglePlay();
        await sleep(300);
        player().togglePlay();
      },
      350,
      false,
    );
  } catch (e) {
    report('error', false, String(e));
  } finally {
    settings().setCrossfadeSeconds(0);
    if (player().isPlaying) player().togglePlay();
    const line = `[player] AUTOTEST ${runId} done ${failed === 0 ? 'PASS' : 'FAIL'} failed=${failed}`;
    console.log(line);
    send(line);
  }
  return failed;
}
