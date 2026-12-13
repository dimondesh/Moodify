/**
 * Dev-only engine check for phase 7b (AutoMix tempo matching): time-stretch
 * with the pitch kept (`preservesPitch`, Signalsmith Stretch in the patched react-native-audio-api) on
 * the song the dev screen put in the player:
 *   `moodifyDevScreen` = "<id>|/|stretch" or "<id>|/|stretch,cpu".
 * Reports, per rate, the tempo actually played (media seconds per wall second),
 * clicks and dropouts when the rate changes (entering, inside and leaving the
 * stretcher, and a slow ramp like AutoMix would do), and the position jump the
 * stretcher reset causes on leaving. With `cpu` it holds 1.0 and 1.06 for 25 s
 * each ("stretch-cpu <rate> begin/end") so `top` can be sampled from the Mac.
 * Report only: the quality verdict is by ear.
 */
import { getAudioEngine } from '@/audio/RNAudioEngine';
import { usePlayerStore } from '@/player/usePlayerStore';
import { analyseSwitch } from './clickAutotest';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function runStretchAutotest(runId: string, cpu: boolean) {
  const send = (line: string) => {
    console.log(line);
    void fetch('http://localhost:8099/autotest-log', { method: 'POST', body: line }).catch(() => {});
  };
  const report = (step: string, detail: unknown) =>
    send(`[player] AUTOTEST ${runId} stretch-${step} PASS ${typeof detail === 'string' ? detail : JSON.stringify(detail)}`);
  const engine = getAudioEngine();
  const tap = engine.debugOutputTap();
  const buf = new Float32Array(tap.fftSize);
  const player = usePlayerStore.getState;
  const pos = () => engine.snapshot().position;

  /** Media seconds per wall second over `ms`. */
  const tempo = async (ms: number) => {
    const p0 = pos();
    const w0 = Date.now();
    await sleep(ms);
    return (pos() - p0) / ((Date.now() - w0) / 1000);
  };
  /** Output around a rate change: clicks, gaps, largest jump vs the steady one. */
  const around = async (action: () => Promise<void> | void, afterMs = 300) => {
    await action();
    await sleep(afterMs);
    tap.getFloatTimeDomainData(buf);
    return analyseSwitch(buf, engine.ctx.sampleRate);
  };

  try {
    if (!player().isPlaying) player().togglePlay();
    const until = Date.now() + 8000;
    while (engine.snapshot().state !== 'playing' && Date.now() < until) await sleep(100);
    // Mid-track, away from an intro.
    player().seekToTime(Math.min(60, engine.snapshot().duration / 3));
    await sleep(2500);

    report('steady', await around(() => {}));
    /** Back to 30 s before each block: the whole run is longer than a track. */
    const rewind = async () => {
      player().seekToTime(Math.min(30, engine.snapshot().duration / 4));
      await sleep(2000);
    };

    await rewind();
    for (const [n, rate] of [0.92, 0.96, 0.995, 1.005, 1.012, 1.02, 1.04, 1.08, 1].entries()) {
      if (n === 5) await rewind();
      engine.debugStretch(rate);
      await sleep(1000);
      const played = await tempo(5000);
      report(`tempo-${rate}`, `played ${played.toFixed(4)}× (asked ${rate}, error ${((played / rate - 1) * 100).toFixed(2)}%)`);
    }

    // Long run: does the tempo error settle (stretcher queue filling) or drift?
    await rewind();
    engine.debugStretch(1.04);
    const windows: string[] = [];
    for (let i = 0; i < 5; i++) windows.push((await tempo(4000)).toFixed(4));
    report('tempo-1.04-long', `4 s windows: ${windows.join(' ')}`);
    engine.debugStretch(1);
    await sleep(1500);

    // Entering the stretcher from 1.0, a few times (a gap = the stretcher filling).
    // The seek resets the stretcher: each entry starts from passthrough.
    await rewind();
    for (const rate of [1.012, 1.04, 1.04, 1.08]) {
      report(`enter-${rate}`, await around(() => engine.debugStretch(rate), 150));
      await sleep(1000);
      engine.debugStretch(1);
      await sleep(1500);
    }
    // Entering, a step inside it, and leaving it.
    await rewind();
    report('enter-1.04', await around(() => engine.debugStretch(1.04)));
    await sleep(1500);
    report('step-1.04-1.05', await around(() => engine.debugStretch(1.05)));
    await sleep(1500);
    // Back to 1.0: unpatched, the stretcher reset dropped its buffered audio (a
    // jump); patched, it stays engaged at 1.0 until the next seek.
    const p0 = pos();
    const w0 = Date.now();
    const leave = await around(() => engine.debugStretch(1), 1000);
    const expected = p0 + ((Date.now() - w0) / 1000) * 1.0;
    report('leave-1.05-1.0', { ...leave, posJumpMs: Math.round((pos() - expected) * 1000) });
    await sleep(1500);

    // AutoMix-like ramp: 1.0 → 1.06 over 3 s in 20 ms steps, then back.
    const ramp = async (from: number, to: number) => {
      const steps = 150;
      for (let i = 1; i <= steps; i++) {
        engine.debugStretch(from + ((to - from) * i) / steps);
        await sleep(20);
      }
    };
    const where = () => {
      const snap = engine.snapshot();
      return { state: snap.state, pos: Number(snap.position.toFixed(2)), dur: Number(snap.duration.toFixed(2)) };
    };
    await rewind();
    report('ramp-up-1.06', { ...(await around(() => ramp(1, 1.06))), ...where() });
    await sleep(1500);
    report('ramp-down-1.0', { ...(await around(() => ramp(1.06, 1))), ...where() });

    if (cpu) {
      for (const rate of [1, 1.06]) {
        engine.debugStretch(rate);
        await sleep(3000);
        send(`[player] AUTOTEST ${runId} stretch-cpu ${rate} begin`);
        await sleep(25000);
        send(`[player] AUTOTEST ${runId} stretch-cpu ${rate} end`);
      }
    }
  } catch (e) {
    send(`[player] AUTOTEST ${runId} stretch-error FAIL ${String(e)}`);
  } finally {
    engine.setRate(1);
    if (player().isPlaying) player().togglePlay();
    send(`[player] AUTOTEST ${runId} done PASS`);
  }
}

/**
 * Listening check of the time-stretch (by ear, in the simulator):
 * `moodifyDevScreen` = "<id>|/|stretchdemo". Mid-track, 10 s each: 1.0 →
 * 0.92 → 1.0 → 1.08 → 1.0 → 0.96 → 1.04 → 1.0; the current rate is logged.
 * The stretcher starts with a ~16 ms gap when entered from 1.0 (library
 * behaviour, measured by the autotest above), so a faint tick at each change
 * from 1.0 is expected; listen to the sound between the changes.
 */
export async function runStretchDemo(runId: string) {
  const send = (line: string) => {
    console.log(line);
    void fetch('http://localhost:8099/autotest-log', { method: 'POST', body: line }).catch(() => {});
  };
  const engine = getAudioEngine();
  const player = usePlayerStore.getState;
  try {
    if (!player().isPlaying) player().togglePlay();
    const until = Date.now() + 8000;
    while (engine.snapshot().state !== 'playing' && Date.now() < until) await sleep(100);
    player().seekToTime(Math.min(45, engine.snapshot().duration / 4));
    for (const rate of [1, 0.92, 1, 1.08, 1, 0.96, 1.04, 1]) {
      engine.debugStretch(rate);
      send(`[player] AUTOTEST ${runId} stretchdemo rate ${rate} PASS`);
      await sleep(10000);
    }
  } finally {
    engine.setRate(1);
    if (player().isPlaying) player().togglePlay();
    send(`[player] AUTOTEST ${runId} done PASS`);
  }
}

/**
 * A rate set right after a seek, and entering the stretcher from passthrough
 * shortly after one: `moodifyDevScreen` = "<id>|/|stretchseek".
 */
export async function runStretchSeekCheck(runId: string) {
  const send = (line: string) => {
    console.log(line);
    void fetch('http://localhost:8099/autotest-log', { method: 'POST', body: line }).catch(() => {});
  };
  const report = (step: string, detail: unknown) =>
    send(`[player] AUTOTEST ${runId} seek-${step} PASS ${typeof detail === 'string' ? detail : JSON.stringify(detail)}`);
  const engine = getAudioEngine();
  const tap = engine.debugOutputTap();
  const buf = new Float32Array(tap.fftSize);
  const player = usePlayerStore.getState;
  const pos = () => engine.snapshot().position;
  const trace = async (ms: number) => {
    const out: string[] = [];
    const w0 = Date.now();
    while (Date.now() - w0 < ms) {
      const s = engine.snapshot();
      out.push(`${((Date.now() - w0) / 1000).toFixed(2)}:${s.position.toFixed(2)}${s.buffering ? 'b' : ''}`);
      await sleep(250);
    }
    return out.join(' ');
  };
  const tempo = async (ms: number) => {
    const p0 = pos();
    const w0 = Date.now();
    await sleep(ms);
    return ((pos() - p0) / ((Date.now() - w0) / 1000)).toFixed(4);
  };
  try {
    if (!player().isPlaying) player().togglePlay();
    const until = Date.now() + 8000;
    while (engine.snapshot().state !== 'playing' && Date.now() < until) await sleep(100);
    await sleep(3000);
    // Never stretched yet: passthrough → stretcher without a seek.
    const entryNow = async () => {
      await sleep(150);
      tap.getFloatTimeDomainData(buf);
      return analyseSwitch(buf, engine.ctx.sampleRate);
    };
    engine.debugStretch(1.04);
    report('d-passthrough-no-seek', await entryNow());
    await sleep(2000);
    // Resampling at 1.0 → stretcher (the pitch mode changes: the stretcher is reset).
    player().seekToTime(40);
    await sleep(1500);
    engine.debugDeck().setRate(1, false);
    await sleep(2000);
    engine.debugStretch(1.04);
    report('e-from-resample', await entryNow());
    await sleep(2000);
    for (const [label, target, waitMs] of [['a', 30, 2000], ['b', 60, 4000], ['c', 20, 500]] as const) {
      engine.debugStretch(1);
      player().seekToTime(target);
      report(`${label}-trace`, await trace(waitMs));
      engine.debugStretch(1.04);
      await sleep(150);
      tap.getFloatTimeDomainData(buf);
      const entry = analyseSwitch(buf, engine.ctx.sampleRate);
      const windows = [await tempo(2000), await tempo(2000), await tempo(2000)];
      report(`${label}-1.04`, { entry, windows, rate: engine.debugGains().incomingRate });
    }
  } catch (e) {
    send(`[player] AUTOTEST ${runId} seek-error FAIL ${String(e)}`);
  } finally {
    engine.setRate(1);
    if (player().isPlaying) player().togglePlay();
    send(`[player] AUTOTEST ${runId} done PASS`);
  }
}
