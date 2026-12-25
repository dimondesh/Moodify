/**
 * Dev-only self-check of phase 7b (AutoMix) on the queue the dev screen seeds:
 * `moodifyDevScreen` = "<id>|/|automix" (see playerAutotest.ts). Lines
 * `[player] AUTOTEST <id> am-<step> PASS|FAIL …` go to scripts/autotest-log.mjs.
 *
 * Picks the pair of queue songs the planner can mix (one that needs a tempo
 * change if there is one; analyses from the API, or dev files from
 * scripts/dev-mix.mjs), puts it first in the queue and checks: the shortened
 * duration, the seek limit, the armed blend (rate, bass cut, silent, seek
 * point), pause undoing and re-arming it, the store switching at the exit
 * point, the downbeats meeting (positions of both decks, which follow what is
 * heard), both tempos meeting on the drop, the basses, filters and the
 * reverb moving, gaps in the output, a pause during the blend. The sound itself is for the ear. "automix=up": a pair
 * where the next track is sped up.
 *
 * Listening (no checks): "<id>|/|automixdemo" plays the same pair from 10 s
 * before the exit point; "<id>|/|automixdemo=<songA>+<songB>" a chosen pair.
 */
import { fetchSongById } from '@moodify/shared/api/music';
import type { Song } from '@moodify/shared/types';
import { getAudioEngine } from '@/audio/RNAudioEngine';
import { pairSeed, planAutoMix, SYNC_MAX, syncedPosition, wallTime, type AutoMixPlan } from '@moodify/shared/player/automix';
import { getSongMix } from '@/player/mixCache';
import { useAudioSettingsStore } from '@/player/useAudioSettingsStore';
import { usePlayerStore } from '@/player/usePlayerStore';
import { analyseSwitch } from './clickAutotest';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function waitFor(check: () => boolean, timeoutMs: number, stepMs = 50): Promise<boolean> {
  const until = Date.now() + timeoutMs;
  while (Date.now() < until) {
    if (check()) return true;
    await sleep(stepMs);
  }
  return check();
}

const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length ? s[Math.floor(s.length / 2)] : NaN;
};

/** The mixable pair among `songs`: one with a tempo change first, then the closest. */
async function pickPair(songs: Song[], speedUp = false) {
  const mixes = await Promise.all(songs.map((s) => getSongMix(s._id)));
  let best: { a: Song; b: Song; plan: AutoMixPlan; score: number } | null = null;
  const refusals: string[] = [];
  for (let i = 0; i < songs.length; i++) {
    for (let j = 0; j < songs.length; j++) {
      if (i === j) continue;
      const plan = planAutoMix(mixes[i], mixes[j], pairSeed(songs[i]._id, songs[j]._id));
      if (plan.kind !== 'automix') {
        refusals.push(plan.reason);
        continue;
      }
      if (!plan.beatmatch) continue;
      if (speedUp && plan.rate <= 1.03) continue;
      const stretch = Math.abs(plan.rate - 1);
      // Prefer a real tempo change (over 3%: both decks move) and a long blend.
      const score = (stretch >= 0.03 ? 10 : 0) + plan.bars / 4 - stretch;
      if (!best || score > best.score) best = { a: songs[i], b: songs[j], plan, score };
    }
  }
  const analysed = mixes.filter(Boolean).length;
  return { best, analysed, refusals };
}

async function seedPair(a: Song, b: Song, rest: Song[]) {
  const store = usePlayerStore.getState;
  // Left on from a run by hand, repeat one or another speed means no blend.
  usePlayerStore.setState({ repeatMode: 'off' });
  useAudioSettingsStore.setState({ playbackRateEnabled: false });
  await store().playAlbum([a, b, ...rest], 0, { type: 'playlist', entityId: 'dev-automix', entityTitle: 'AutoMix' });
}

export async function runAutoMixAutotest(runId: string, speedUp = false) {
  let failed = 0;
  const send = (line: string) =>
    void fetch('http://localhost:8099/autotest-log', { method: 'POST', body: line }).catch(() => {});
  const report = (step: string, ok: boolean, detail: unknown = '') => {
    if (!ok) failed++;
    const text = typeof detail === 'string' ? detail : JSON.stringify(detail);
    const line = `[player] AUTOTEST ${runId} am-${step} ${ok ? 'PASS' : 'FAIL'} ${text}`;
    console.log(line);
    send(line);
  };
  (globalThis as { __moodifyPlayerLog?: (l: string) => void }).__moodifyPlayerLog = (l) => {
    send(l);
  };

  const engine = getAudioEngine();
  const tap = engine.debugOutputTap();
  engine.debugReverbPeak();
  const buf = new Float32Array(tap.fftSize);
  const player = usePlayerStore.getState;
  const settings = useAudioSettingsStore.getState;
  const playing = () => engine.snapshot().state === 'playing';
  const gapsNow = () => {
    tap.getFloatTimeDomainData(buf);
    return analyseSwitch(buf, engine.ctx.sampleRate);
  };

  try {
    const queue = [player().currentSong, ...player().queue].filter((s): s is Song => Boolean(s));
    const unique = [...new Map(queue.map((s) => [s._id, s])).values()].slice(0, 8);
    const { best, analysed, refusals } = await pickPair(unique, speedUp);
    report('pair', Boolean(best), best
      ? { a: best.a.title, b: best.b.title, analysed, plan: { ...best.plan, kind: undefined } }
      : { analysed, refusals: refusals.slice(0, 20) });
    if (!best) return;
    const { a, b, plan } = best;

    settings().setCrossfadeSeconds(0);
    settings().setPlaybackRateEnabled(false);
    settings().setAutomixEnabled(true);
    await seedPair(a, b, unique.filter((s) => s._id !== a._id && s._id !== b._id));
    if (!player().isPlaying) player().togglePlay();
    await waitFor(playing, 8000);

    // 1. Plan applied: the store shows the track up to its exit point.
    const planned = await waitFor(() => Math.abs(player().duration - plan.exitAt) < 0.05, 8000);
    report('duration', planned, { store: player().duration, exitAt: plan.exitAt, full: player().originalDuration });

    // 2. Not armed early; seeking past the exit point stops before it.
    player().seekToTime(plan.exitAt - 8);
    await sleep(1200);
    report('not-armed-early', engine.automixArmed === null, { armed: engine.automixArmed });
    player().seekToTime(plan.exitAt + 5);
    await sleep(150);
    const clamped = player().currentTime;
    report('seek-limit', clamped <= plan.exitAt - 2.4 && clamped >= plan.exitAt - 2.6, { currentTime: clamped, exitAt: plan.exitAt });

    // 3. Armed within a tick: the next deck at its rate, bass cut, silent, at the entry point.
    const armed = await waitFor(() => engine.automixArmed !== null, 1500);
    const sb = engine.debugStandby();
    report('armed', armed && Math.abs(sb.rate - plan.rate) < 1e-4 && engine.currentRate.rate === 1 && sb.bass > 100 &&
      // (A seek this short counts as landed at once: the deck may still report where it was, see Deck.position.)
      sb.gain < 0.01 && Math.abs(sb.position - plan.inFrom) < 0.8,
      { armed: engine.automixArmed, standby: sb, inFrom: plan.inFrom, outRate: engine.currentRate.rate });

    // 4. Pause undoes it (the current track at full level again), play arms it again.
    player().togglePlay();
    await sleep(400);
    const g = engine.debugGains();
    report('pause-disarms', engine.automixArmed === null && g.incoming > 0.99 && g.incomingBass < 20, g);
    player().togglePlay();
    const rearmed = await waitFor(() => engine.automixArmed !== null, 2500);
    const when = engine.automixArmed?.when ?? 0;
    report('rearmed', rearmed, { lead: when - engine.clock });

    // 5. The store switches to B as the blend starts.
    const switched = await waitFor(() => player().currentSong?._id === b._id, 5000, 10);
    const lateMs = Math.round((engine.clock - when) * 1000);
    // The engine takes the blend over a tick later (the reconciler opens in a setTimeout).
    const taken = await waitFor(() => engine.transitioning, 500, 10);
    report('switch', switched && taken, { lateMs, transitioning: engine.transitioning });
    await sleep(300);
    report('start-gaps', gapsNow().gaps.length === 0, gapsNow());

    // Loudness of the output (RMS of ~0.7 s windows) from here to after the blend, against B alone.
    const loud: { t: number; db: number }[] = [];
    const meter = setInterval(() => {
      if (!playing()) return;
      tap.getFloatTimeDomainData(buf);
      const rms = Math.sqrt(buf.reduce((s, x) => s + x * x, 0) / buf.length);
      loud.push({ t: Number((engine.clock - when).toFixed(1)), db: Number((20 * Math.log10(rms + 1e-9)).toFixed(1)) });
    }, 700);

    // 6. Downbeats meet (B against A on the plan's bar map; both positions follow the sound), through the tempo ramp.
    const swapAt = when + wallTime(plan, plan.swapAt);
    const endAt = when + wallTime(plan, plan.length);
    const beatError = () => {
      const out = engine.outgoing();
      return out ? (engine.snapshot().position - syncedPosition(plan.sync, out.position)) * 1000 : null;
    };
    const sample = async (until: number) => {
      const errs: number[] = [];
      const states: ReturnType<typeof engine.debugBlend>[] = [];
      while (engine.clock < until) {
        const e = beatError();
        if (e !== null && engine.clock > when + 2) errs.push(e);
        states.push(engine.debugBlend());
        await sleep(100);
      }
      return { errs, states };
    };
    const beats = (step: string, errs: number[]) =>
      report(step, errs.length > 3 && Math.abs(median(errs)) < 12 && median(errs.map(Math.abs)) < 15, {
        medianMs: Number(median(errs).toFixed(1)),
        medianAbsMs: Number(median(errs.map(Math.abs)).toFixed(1)),
        maxMs: Number(Math.max(...errs.map(Math.abs)).toFixed(1)),
        n: errs.length,
      });
    const build = await sample(swapAt - 0.15);
    beats('beats-build', build.errs);
    const b0 = build.states[1];
    const b1 = build.states[build.states.length - 1];
    report('before-swap', b1.incoming.bass > 100 && b1.outgoing !== null && b1.outgoing.gain > 0.99 && b1.incoming.gain > b0.incoming.gain, b1);
    report('eq-moves', JSON.stringify([b0.incoming, b0.outgoing].map((d) => d && [d.mid, d.high, d.highpass, d.lowpass])) !==
      JSON.stringify([b1.incoming, b1.outgoing].map((d) => d && [d.mid, d.high, d.highpass, d.lowpass])), { b0, b1, out: plan.fadeOut, in: plan.fadeIn });
    if (plan.rampFrom < plan.swapAt) report('a-bass-out', (b1.outgoing?.bass ?? 0) > 100, b1.outgoing);

    // 7. The drop: B open, both at the tempo they meet at (B's beat correction still sliding off), A without its bass, still heard.
    await waitFor(() => engine.clock > swapAt + 0.25, 5000, 20);
    const d1 = engine.debugBlend();
    report('after-swap', d1.incoming.bass < 20 && d1.incoming.gain > 0.7 && Math.abs(d1.incoming.rate / plan.meetRate - 1) <= SYNC_MAX + 1e-4 && d1.outgoing !== null &&
      d1.outgoing.bass > 100 && d1.outgoing.gain > 0.4 && Math.abs(d1.outgoing.rate - plan.tailRate) < 0.025, { ...d1, tailRate: plan.tailRate });
    report('swap-gaps', gapsNow().gaps.length === 0, gapsNow());

    // 8. Pause during the blend: everything holds, then goes on in step.
    await sleep(800);
    player().togglePlay();
    await sleep(300);
    const p0 = { a: engine.outgoing()?.position, b: engine.snapshot().position, g: engine.debugGains().outgoing };
    await sleep(1000);
    const p1 = { a: engine.outgoing()?.position, b: engine.snapshot().position, g: engine.debugGains().outgoing };
    report('pause-holds', p0.a === p1.a && p0.b === p1.b && p0.g === p1.g, { p0, p1 });
    player().togglePlay();
    // The clock stood still for the pause: the blend's end is where it was on it.
    await sleep(700);
    const tail = await sample(endAt - 0.3);
    beats('beats-tail', tail.errs);

    // 9. A dissolves into the reverb over its last bar; then one deck, B at full level, drifting back to its own tempo.
    const send = Math.max(...tail.states.map((x) => x.outgoing?.send ?? 0));
    report('reverb-send', send > 0.9, { send });
    const ended = await waitFor(() => !engine.transitioning, 3000, 50);
    const wetPeak = engine.debugReverbPeak();
    report('reverb-rings', wetPeak > 0.003, { wetPeak });
    const g2 = engine.debugGains();
    report('end', ended && g2.incoming > 0.99 && g2.outgoing === null && Math.abs(g2.incomingRate - 1) <= Math.abs(plan.meetRate - 1) + 1e-4, { ...g2, blend: engine.debugBlend() });
    await sleep(500);
    report('end-gaps', gapsNow().gaps.length === 0, gapsNow());
    await sleep(8000);
    clearInterval(meter);
    const swapSec = swapAt - when;
    const endSec = endAt - when;
    const level = (from: number, to: number) => median(loud.filter((x) => x.t >= from && x.t < to).map((x) => x.db));
    const atDrop = level(swapSec, swapSec + 5);
    const alone = level(endSec + 1, endSec + 9);
    report('loudness', atDrop < alone + 2.5, { before: level(0, 3), build: level(3, swapSec), atDrop, alone, swapSec, endSec, loud });
    report('b-duration', player().duration > 0 && player().currentSong?._id === b._id, {
      duration: player().duration,
      position: player().currentTime,
    });
  } catch (e) {
    report('error', false, String(e));
  } finally {
    settings().setAutomixEnabled(false);
    if (player().isPlaying) player().togglePlay();
    send(`[player] AUTOTEST ${runId} done ${failed === 0 ? 'PASS' : 'FAIL'} failed=${failed}`);
  }
}

/** Listening: the best pair of the queue (or `pair` = "<idA>,<idB>") from 10 s before the exit point. */
export async function runAutoMixDemo(runId: string, pair?: string) {
  const send = (line: string) =>
    void fetch('http://localhost:8099/autotest-log', { method: 'POST', body: line }).catch(() => {});
  const player = usePlayerStore.getState;
  const engine = getAudioEngine();
  try {
    let songs: Song[];
    if (pair) {
      songs = await Promise.all(pair.split(',').map((id) => fetchSongById(id)));
    } else {
      const queue = [player().currentSong, ...player().queue].filter((s): s is Song => Boolean(s));
      const { best } = await pickPair([...new Map(queue.map((s) => [s._id, s])).values()].slice(0, 8));
      if (!best) throw new Error('no mixable pair in the queue');
      songs = [best.a, best.b];
    }
    const [mixA, mixB] = await Promise.all(songs.map((s) => getSongMix(s._id)));
    const plan = planAutoMix(mixA, mixB, pairSeed(songs[0]._id, songs[1]._id));
    send(`[player] AUTOTEST ${runId} am-demo PASS ${songs[0].title} → ${songs[1].title}: ${JSON.stringify(plan)}`);
    if (plan.kind !== 'automix') return;
    useAudioSettingsStore.getState().setCrossfadeSeconds(0);
    useAudioSettingsStore.getState().setAutomixEnabled(true);
    await seedPair(songs[0], songs[1], []);
    if (!player().isPlaying) player().togglePlay();
    await waitFor(() => Math.abs(player().duration - plan.exitAt) < 0.05, 10_000);
    player().seekToTime(plan.exitAt - 10);
    await waitFor(() => player().currentSong?._id === songs[1]._id, 20_000);
    await waitFor(() => engine.transitioning, 1000, 20);
    // How far the beats are apart through the blend, and how both tempos move.
    const errs: number[] = [];
    const rates: string[] = [];
    while (engine.transitioning && errs.length < 600) {
      const out = engine.outgoing();
      const now = engine.debugBlend();
      if (out && plan.sync.length > 1) {
        errs.push(Math.round((engine.snapshot().position - syncedPosition(plan.sync, out.position)) * 1000));
        if (errs.length % 10 === 1) rates.push(`${now.outgoing?.rate.toFixed(3)}/${now.incoming.rate.toFixed(3)}`);
      }
      await sleep(200);
    }
    const abs = errs.slice(5).map(Math.abs);
    if (abs.length) {
      send(`[player] AUTOTEST ${runId} am-demo-beats ${median(abs) < 15 ? 'PASS' : 'FAIL'} ${JSON.stringify({ medianAbsMs: median(abs), maxMs: Math.max(...abs), errs, rates })}`);
    }
    const back: string[] = [];
    for (let t = 0; t <= plan.returnSec + 1; t += 2) {
      back.push(engine.currentRate.rate.toFixed(4));
      await sleep(2000);
    }
    send(`[player] AUTOTEST ${runId} am-demo-return ${engine.currentRate.rate === 1 ? 'PASS' : 'FAIL'} ${back.join(' ')}`);
    send(`[player] AUTOTEST ${runId} am-demo-end ${JSON.stringify(engine.debugBlend())}, reverb ${engine.debugReverbPeak()}`);
  } catch (e) {
    send(`[player] AUTOTEST ${runId} am-demo FAIL ${String(e)}`);
  } finally {
    send(`[player] AUTOTEST ${runId} done PASS`);
  }
}
