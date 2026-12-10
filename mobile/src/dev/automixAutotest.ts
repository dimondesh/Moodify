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
 * heard), the bass swap, gaps in the output, a pause during the blend and the
 * outgoing track's tempo glide before it, B at its own tempo throughout. The sound itself is for the ear. "automix=up": a pair
 * where the next track is sped up (the stretch lag compensation).
 *
 * Listening (no checks): "<id>|/|automixdemo" plays the same pair from 10 s
 * before the exit point; "<id>|/|automixdemo=<songA>,<songB>" a chosen pair.
 */
import { fetchSongById } from '@moodify/shared/api/music';
import type { Song } from '@moodify/shared/types';
import { getAudioEngine } from '@/audio/RNAudioEngine';
import { planAutoMix, type AutoMixPlan } from '@/player/automix';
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
      const plan = planAutoMix(mixes[i], mixes[j]);
      if (plan.kind !== 'automix') {
        refusals.push(plan.reason);
        continue;
      }
      if (!plan.beatmatch) continue;
      if (speedUp && plan.outRate <= 1.003) continue;
      const stretch = Math.abs(plan.outRate - 1);
      // Prefer a real tempo change (0.5–8%) and a long blend.
      const score = (stretch >= 0.005 ? 10 : 0) + plan.bars / 4 - stretch;
      if (!best || score > best.score) best = { a: songs[i], b: songs[j], plan, score };
    }
  }
  const analysed = mixes.filter(Boolean).length;
  return { best, analysed, refusals };
}

async function seedPair(a: Song, b: Song, rest: Song[]) {
  const store = usePlayerStore.getState;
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
    // A glided half way to B's tempo before arming, B waits at the other half.
    const outRate = engine.currentRate.rate;
    report('armed', armed && Math.abs(sb.rate - plan.rate) < 1e-4 && Math.abs(outRate - plan.outRate) < 1e-4 && sb.bass < -20 &&
      sb.gain < 0.01 && Math.abs(sb.position - plan.inFrom) < 0.3,
      { armed: engine.automixArmed, standby: sb, inFrom: plan.inFrom, outRate, planOutRate: plan.outRate });

    // 4. Pause undoes it (the current track at full level again), play arms it again.
    player().togglePlay();
    await sleep(400);
    const g = engine.debugGains();
    report('pause-disarms', engine.automixArmed === null && g.incoming > 0.99 && Math.abs(g.incomingBass) < 0.5, g);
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

    // 6. Downbeats meet: B's position against A's, mapped through the plan (both follow the sound).
    const swapAt = when + plan.swapAt;
    const errs: number[] = [];
    const before: ReturnType<typeof engine.debugGains>[] = [];
    while (engine.clock < swapAt - 0.3) {
      const out = engine.outgoing();
      const bPos = engine.snapshot().position;
      if (out && engine.clock > when + 1) {
        const expected = plan.inFrom + ((out.position - plan.exitAt) * plan.rate) / plan.outRate;
        errs.push((bPos - expected) * 1000);
      }
      before.push(engine.debugGains());
      await sleep(250);
    }
    const g0 = before[before.length - 1];
    report('beats', errs.length > 3 && Math.abs(median(errs)) < 12 && Math.max(...errs.map(Math.abs)) < 30, {
      medianMs: Number(median(errs).toFixed(1)),
      maxMs: Number(Math.max(...errs.map(Math.abs)).toFixed(1)),
      n: errs.length,
    });
    const rising = before.length > 2 && before[before.length - 1].incoming > before[1].incoming;
    report('before-swap', Boolean(g0) && g0.incomingBass < -20 && Math.abs(g0.outgoingBass ?? 99) < 0.5 &&
      (g0.outgoing ?? 0) > 0.99 && rising, g0);

    // 7. Bass swap, then A fades out.
    await waitFor(() => engine.clock > swapAt + 0.3, 5000);
    const g1 = engine.debugGains();
    report('after-swap', Math.abs(g1.incomingBass) < 0.5 && (g1.outgoingBass ?? 0) < -20 && g1.incoming > 0.99, g1);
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
    await sleep(1200);
    const out = engine.outgoing();
    const resumedErr = out
      ? (engine.snapshot().position - (plan.inFrom + ((out.position - plan.exitAt) * plan.rate) / plan.outRate)) * 1000
      : NaN;
    report('resume-in-step', !out || Math.abs(resumedErr) < 30, { errMs: Number(resumedErr.toFixed(1)), stillBlending: Boolean(out) });

    // 9. The blend ends: one deck, B at full level, still at its blend tempo; then it glides back to 1.
    const ended = await waitFor(() => !engine.transitioning, (plan.length / plan.outRate + 6) * 1000, 200);
    const g2 = engine.debugGains();
    report('end', ended && g2.incoming > 0.99 && g2.outgoing === null && Math.abs(g2.incomingRate - plan.rate) < 0.01, g2);
    await sleep(2000);
    report('return', Math.abs(plan.rate - 1) < 1e-4 || engine.currentRate.gliding, engine.currentRate);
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
    const plan = planAutoMix(mixA, mixB);
    send(`[player] AUTOTEST ${runId} am-demo PASS ${songs[0].title} → ${songs[1].title}: ${JSON.stringify(plan)}`);
    if (plan.kind !== 'automix') return;
    useAudioSettingsStore.getState().setCrossfadeSeconds(0);
    useAudioSettingsStore.getState().setAutomixEnabled(true);
    await seedPair(songs[0], songs[1], []);
    if (!player().isPlaying) player().togglePlay();
    await waitFor(() => Math.abs(player().duration - plan.exitAt) < 0.05, 10_000);
    player().seekToTime(plan.exitAt - 10);
    await waitFor(() => player().currentSong?._id === songs[1]._id, 20_000);
    await waitFor(() => !engine.transitioning, (plan.length + 5) * 1000, 250);
  } catch (e) {
    send(`[player] AUTOTEST ${runId} am-demo FAIL ${String(e)}`);
  } finally {
    send(`[player] AUTOTEST ${runId} done PASS`);
  }
}
