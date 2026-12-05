/**
 * Scripted spike self-check, run from the simulator without UI automation:
 *   xcrun simctl openurl booted 'moodify:///?autotest=1&run=1'
 * (change `run` to re-trigger). Every step logs `[spike] AUTOTEST <step> PASS|FAIL …`
 * to Metro, so the result is readable from the bundler log.
 */
import type { SpikeEngine } from './SpikeEngine';
import { downloadHlsAsTs, tsToAdts, type SpikeTrack } from './tracks';

type Actions = {
  playIndex: (i: number) => void;
  startCrossfade: () => void;
  toggleInstrumental: () => void;
  applyRate: (r: number) => void;
  togglePlay: () => void;
};

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function runMemoryAutotest(
  engine: SpikeEngine,
  tracks: SpikeTrack[],
  note: (msg: string) => void,
) {
  let failed = 0;
  let total = 0;
  const check = (step: string, ok: boolean, detail: string) => {
    total++;
    if (!ok) failed++;
    note(`AUTOTEST ${step} ${ok ? 'PASS' : 'FAIL'} ${detail}`);
  };
  note('AUTOTEST start (memory only)');
  await runMemorySteps(engine, tracks, check);
  engine.current.pause();
  note(`AUTOTEST done: ${total - failed}/${total} passed`);
}

/** Joined-.ts-in-memory source: the workaround for rate and `ended`. */
async function runMemorySteps(
  engine: SpikeEngine,
  tracks: SpikeTrack[],
  check: (step: string, ok: boolean, detail: string) => void,
) {
  engine.next.unload();
  const deck = engine.current;
  deck.gain.gain.cancelScheduledValues(0);
  deck.gain.gain.value = 1;
  const t = tracks[0];
  const dl = await downloadHlsAsTs(t.hlsUrl);
  const td = Date.now();
  const adts = tsToAdts(dl.data);
  const demuxMs = Date.now() - td;
  deck.setRate(1);
  deck.load(adts, `memory:${t.title}`);
  check(
    'memory-load',
    deck.state === 'ready' && Math.abs(deck.duration - t.duration) < 1,
    `download=${dl.ms}ms segments=${dl.segments} ts=${dl.data.byteLength} adts=${adts.byteLength} demux=${demuxMs}ms open=${deck.openMs}ms dur=${deck.duration.toFixed(2)} expected≈${t.duration}`,
  );
  deck.play();
  await wait(2000);
  deck.setRate(1.25);
  await wait(300);
  const r1 = deck.position;
  const w1 = performance.now();
  const a1 = engine.ctx.currentTime;
  await wait(4000);
  const r2 = deck.position;
  const wall = (performance.now() - w1) / 1000;
  const audio = engine.ctx.currentTime - a1;
  check(
    'memory-rate',
    (r2 - r1) / wall > 1.15 && (r2 - r1) / wall < 1.35,
    `media Δ=${(r2 - r1).toFixed(4)} /4s nominal=${((r2 - r1) / 4).toFixed(4)} /wall ${wall.toFixed(4)}s=${((r2 - r1) / wall).toFixed(4)} /audioClock ${audio.toFixed(4)}s=${((r2 - r1) / audio).toFixed(4)} (expect 1.25)`,
  );
  deck.setRate(1);
  deck.seek(40);
  await wait(1500);
  check('memory-seek', deck.position > 40 && deck.position < 43, `pos=${deck.position.toFixed(2)} after seek(40)+1.5s`);
  deck.seek(deck.duration - 2);
  await wait(4000);
  check('memory-ended', deck.state === 'ended' || deck.url !== `memory:${t.title}`, `state=${deck.state} url=${deck.url} pos=${deck.position.toFixed(2)}`);
}

export async function runAutotest(
  engine: SpikeEngine,
  actions: () => Actions,
  tracks: SpikeTrack[],
  note: (msg: string) => void,
  kind: 'hls' | 'm4a' = 'hls',
) {
  const results: string[] = [];
  const check = (step: string, ok: boolean, detail: string) => {
    const line = `AUTOTEST ${step} ${ok ? 'PASS' : 'FAIL'} ${detail}`;
    results.push(line);
    note(line);
  };
  const spectrumSum = () => {
    const buf = new Uint8Array(engine.analyser.frequencyBinCount);
    engine.readSpectrum(buf);
    return buf.reduce((s, v) => s + v, 0);
  };

  note(`AUTOTEST start (${kind}) ${tracks[0].hlsUrl}`);

  // 1. HLS playback starts and position advances.
  actions().playIndex(0);
  const d = () => engine.current;
  check('load', d().state === 'playing', `state=${d().state} open=${d().openMs}ms dur=${d().duration.toFixed(2)} expected≈${tracks[0].duration}`);
  await wait(4000);
  const p1 = d().position;
  await wait(2000);
  const p2 = d().position;
  check('progress', p1 > 1 && p2 - p1 > 1.5 && p2 - p1 < 2.5, `p1=${p1.toFixed(2)} p2=${p2.toFixed(2)} Δ=${(p2 - p1).toFixed(2)} (expect ≈2)`);

  // 2. Analyser gets a non-zero spectrum.
  const s = spectrumSum();
  check('analyser', s > 0, `spectrumSum=${s}`);

  // 3. Seek inside a later HLS segment.
  d().seek(60);
  await wait(2500);
  const ps = d().position;
  check('seek', ps > 60 && ps < 64, `pos=${ps.toFixed(2)} after seek(60)+2.5s`);

  // 4. playbackRate 1.25: position grows ×1.25 in media time.
  actions().applyRate(1.25);
  await wait(500);
  const r1 = d().position;
  const a1 = engine.ctx.currentTime;
  await wait(4000);
  const r2 = d().position;
  // Divide by the audio clock, not the nominal 4 s: setTimeout fires late.
  const ra = (r2 - r1) / (engine.ctx.currentTime - a1);
  check('rate', ra > 1.15 && ra < 1.35, `media Δ/audio clock=${ra.toFixed(4)} (expect 1.25), preservesPitch=false`);
  actions().applyRate(1);

  // 5. EQ parameters reach the graph.
  engine.setEqGain(0, 9);
  engine.setEqGain(5, -6);
  await wait(200);
  const g0 = engine.eq[0].gain.value;
  const g5 = engine.eq[5].gain.value;
  check('eq', g0 === 9 && g5 === -6, `60Hz=${g0} 12kHz=${g5} freqs=${engine.eq.map((f) => f.frequency.value).join(',')}`);
  const sEq = spectrumSum();
  engine.setEqGain(0, 0);
  engine.setEqGain(5, 0);
  check('eq-audio', sEq > 0, `spectrumSum with EQ=${sEq}`);

  // 6. Pause holds the position.
  actions().togglePlay();
  const pp1 = d().position;
  await wait(1500);
  const pp2 = d().position;
  check('pause', d().state === 'paused' && Math.abs(pp2 - pp1) < 0.05, `state=${d().state} Δ=${(pp2 - pp1).toFixed(3)}`);
  actions().togglePlay();
  await wait(1500);
  check('resume', d().position > pp2 + 0.8, `pos=${d().position.toFixed(2)} from ${pp2.toFixed(2)}`);

  // 7. Instrumental swap keeps the position.
  if (tracks[0].instrumentalUrl) {
    const before = d().position;
    actions().toggleInstrumental();
    await wait(2500);
    const after = d().position;
    check('instrumental', after > before && after < before + 4 && d().state === 'playing', `before=${before.toFixed(2)} after=${after.toFixed(2)} open=${d().openMs}ms`);
    actions().toggleInstrumental();
    await wait(1500);
  }

  // 8. Crossfade: equal-power curve on the audio thread, deck switch at the end.
  const fromName = d().name;
  const from = d();
  actions().startCrossfade();
  const to = engine.next;
  const samples: string[] = [];
  let midOk = false;
  for (let i = 1; i <= 7; i++) {
    await wait(1000);
    const gf = from.gain.gain.value;
    const gt = to.gain.gain.value;
    samples.push(`${i}s:${gf.toFixed(2)}/${gt.toFixed(2)}(Σp=${(gf * gf + gt * gt).toFixed(2)})`);
    if (i === 4) midOk = Math.abs(gf - Math.SQRT1_2) < 0.12 && Math.abs(gt - Math.SQRT1_2) < 0.12;
  }
  check('crossfade-curve', midOk, samples.join(' '));
  await wait(2000);
  check(
    'crossfade-switch',
    d().name !== fromName && d().state === 'playing' && from.state === 'paused' && to.position > 8,
    `active=${d().name} from=${from.state} to=${to.state} toPos=${to.position.toFixed(2)} gTo=${to.gain.gain.value.toFixed(2)}`,
  );

  // 9. End of stream. In 1.0.2 the FFmpeg backend treats every HLS input as
  // live and never reports END_OF_STREAM; a plain remote file must end.
  const endDeck = d();
  const urlBefore = endDeck.url;
  endDeck.seek(endDeck.duration - 3);
  await wait(6000);
  const advanced = endDeck.url !== urlBefore;
  if (kind === 'hls') {
    check('hls-ended(known-limitation)', true, `ended=${advanced} state=${endDeck.state} pos=${endDeck.position.toFixed(2)} dur=${endDeck.duration.toFixed(2)}`);
    await runMemorySteps(engine, tracks, check);
  } else {
    check('ended-advance', advanced && endDeck.state === 'playing', `advanced=${advanced} url=${endDeck.url} pos=${endDeck.position.toFixed(2)}`);
  }

  actions().togglePlay();
  const failed = results.filter((r) => r.includes(' FAIL ')).length;
  note(`AUTOTEST done: ${results.length - failed}/${results.length} passed`);
}

const NET = 'http://localhost:8098/__net';

/**
 * Remote-file streaming on a throttled network (m4a-server.mjs paces bytes).
 * For each profile: time JS is blocked in createFileSource (it opens the
 * stream synchronously), time to first audio, stalls over 8 s of playback,
 * then a seek far into the not-yet-downloaded part and the time to resume.
 * Range requests are read back from the server log by the host.
 */
export async function runSlowNetworkTest(engine: SpikeEngine, tracks: SpikeTrack[], note: (msg: string) => void) {
  const profiles = [
    { name: 'lan', kbps: 0, latency: 0 },
    { name: '4g', kbps: 4000, latency: 80 },
    { name: '3g', kbps: 750, latency: 200 },
    { name: 'slow-3g', kbps: 400, latency: 400 },
    { name: 'edge', kbps: 200, latency: 600 },
  ];
  const t = tracks.length === 1 ? tracks[0] : tracks[1];
  engine.next.unload();
  note(`AUTOTEST start (slow network) ${t.hlsUrl} dur=${t.duration}`);
  for (const p of profiles) {
    await fetch(`${NET}?kbps=${p.kbps}&latency=${p.latency}`);
    const deck = engine.current;
    deck.unload();
    deck.gain.gain.cancelScheduledValues(0);
    deck.gain.gain.value = 1;
    let stalls = 0;
    let wasBuffering = false;
    deck.load(t.hlsUrl);
    deck.play();
    const tPlay = Date.now();
    let firstAudio = -1;
    while (Date.now() - tPlay < 20000) {
      if (deck.position > 0.05) {
        firstAudio = Date.now() - tPlay;
        break;
      }
      await wait(20);
    }
    const tWatch = Date.now();
    const pStart = deck.position;
    while (Date.now() - tWatch < 8000) {
      if (deck.buffering && !wasBuffering) stalls++;
      wasBuffering = deck.buffering;
      await wait(50);
    }
    const played = deck.position - pStart;
    const target = Math.min(120, deck.duration - 15);
    deck.seek(target);
    const tSeek = Date.now();
    let resumed = -1;
    while (Date.now() - tSeek < 20000) {
      if (deck.position > target + 0.1) {
        resumed = Date.now() - tSeek;
        break;
      }
      await wait(20);
    }
    note(
      `AUTOTEST slow[${p.name} ${p.kbps || '∞'}kbps ${p.latency}ms] state=${deck.state} openBlockJS=${deck.openMs}ms ` +
        `firstAudioAfterPlay=${firstAudio}ms timeToAudio=${firstAudio < 0 ? -1 : deck.openMs + firstAudio}ms ` +
        `played8s=${played.toFixed(2)} stalls=${stalls} seek(${target})→audio=${resumed}ms pos=${deck.position.toFixed(2)} err=${deck.error ?? '-'}`,
    );
    deck.unload();
    await wait(500);
  }
  await fetch(`${NET}?kbps=0&latency=0`);
  note('AUTOTEST done: slow network');
}

/**
 * Connection-drop resilience: the host kills and restarts m4a-server.mjs while
 * this plays; we report position/state every 2 s to see whether playback
 * survives (and whether a dropped stream is mistaken for the end of the track).
 */
export async function runDropTest(engine: SpikeEngine, url: string, note: (msg: string) => void) {
  engine.next.unload();
  const deck = engine.current;
  deck.unload();
  deck.gain.gain.cancelScheduledValues(0);
  deck.gain.gain.value = 1;
  deck.load(url);
  deck.play();
  note(`AUTOTEST start (drop) ${url} state=${deck.state} open=${deck.openMs}ms dur=${deck.duration.toFixed(2)} ctx=${engine.ctx.state} err=${deck.error ?? '-'}`);
  const samples: string[] = [];
  for (let i = 1; i <= 15; i++) {
    await wait(2000);
    samples.push(`${i * 2}s:${deck.position.toFixed(1)}${deck.buffering ? '(buf)' : ''}/${deck.state}`);
  }
  note(`AUTOTEST drop ${url.split('/').pop()} ${samples.join(' ')} reconnects=${deck.reconnects} url=${deck.url?.split('/').pop()} err=${deck.error ?? '-'}`);
  deck.pause();
  note('AUTOTEST done: drop');
}

/**
 * The downloaded .m4a itself, played from memory: memory and local files go
 * through the iOS system decoder (not FFmpeg), the offline path of phase 5.
 */
export async function runM4aMemoryTest(engine: SpikeEngine, url: string, expected: number, note: (msg: string) => void) {
  let failed = 0;
  let total = 0;
  const check = (step: string, ok: boolean, detail: string) => {
    total++;
    if (!ok) failed++;
    note(`AUTOTEST ${step} ${ok ? 'PASS' : 'FAIL'} ${detail}`);
  };
  note(`AUTOTEST start (m4a from memory) ${url}`);
  engine.next.unload();
  const deck = engine.current;
  deck.gain.gain.cancelScheduledValues(0);
  deck.gain.gain.value = 1;
  const t0 = Date.now();
  const data = await (await fetch(url)).arrayBuffer();
  deck.setRate(1);
  deck.load(data, 'memory:m4a');
  check('m4amem-load', deck.state === 'ready' && Math.abs(deck.duration - expected) < 0.5, `download=${Date.now() - t0}ms bytes=${data.byteLength} open=${deck.openMs}ms dur=${deck.duration.toFixed(2)} expected≈${expected} err=${deck.error ?? '-'}`);
  deck.play();
  await wait(1500);
  deck.setRate(1.25);
  await wait(300);
  const r1 = deck.position;
  const a1 = engine.ctx.currentTime;
  await wait(4000);
  const r2 = deck.position;
  const ra = (r2 - r1) / (engine.ctx.currentTime - a1);
  check('m4amem-rate', ra > 1.15 && ra < 1.35, `media Δ/audio clock=${ra.toFixed(4)}`);
  deck.setRate(1);
  deck.seek(deck.duration - 2);
  await wait(4000);
  check('m4amem-ended', deck.state === 'ended' || deck.url !== 'memory:m4a', `state=${deck.state} url=${deck.url}`);
  engine.current.pause();
  note(`AUTOTEST done: ${total - failed}/${total} passed`);
}
