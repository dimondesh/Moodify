/**
 * Dev-only self-check of phase 7a (crossfade) on the queue the dev screen
 * seeds: `moodifyDevScreen` = "<id>|/|xfade" (see playerAutotest.ts). Lines
 * `[player] AUTOTEST <id> xf-<step> PASS|FAIL …` go to scripts/autotest-log.mjs.
 * Sound itself is for the ear on a device; this reads the decks and the store.
 */
import { fetchAlbumById } from '@moodify/shared/api/music';
import { peekNextSong } from '@moodify/shared/player/peekNextSong';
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

const FADE = 4;

export async function runCrossfadeAutotest(runId: string) {
  let failed = 0;
  const logs: string[] = [];
  const send = (line: string) =>
    void fetch('http://localhost:8099/autotest-log', { method: 'POST', body: line }).catch(() => {});
  const report = (step: string, ok: boolean, detail = '') => {
    if (!ok) failed++;
    const line = `[player] AUTOTEST ${runId} xf-${step} ${ok ? 'PASS' : 'FAIL'} ${detail}`;
    console.log(line);
    send(line);
  };
  (globalThis as { __moodifyPlayerLog?: (l: string) => void }).__moodifyPlayerLog = (l) => {
    logs.push(l);
    send(l);
  };

  const engine = getAudioEngine();
  const player = usePlayerStore.getState;
  const settings = useAudioSettingsStore.getState;
  const playing = () => engine.snapshot().state === 'playing';
  /** Seek the current song to `left` seconds before its end and wait for the fade. */
  const toTail = async (left: number) => {
    await waitFor(() => engine.snapshot().duration > 0 && playing(), 8000);
    player().seekToTime(engine.snapshot().duration - left);
    return waitFor(() => engine.transitioning, (left + 2) * 1000);
  };

  try {
    settings().setCrossfadeSeconds(FADE);
    if (!player().isPlaying) player().togglePlay();
    await waitFor(playing, 8000);

    // 1. Starts N s before the end; the store and Now Playing move to the next song.
    const from = player().currentSong!;
    const expected = peekNextSong(player());
    const started = await toTail(FADE + 3);
    const out = engine.outgoing();
    report(
      'start',
      started &&
        player().currentSong?._id === expected?._id &&
        out !== null &&
        out.duration - out.position > FADE - 1.2 &&
        out.duration - out.position < FADE + 0.3,
      `from=${from._id} next=${player().currentSong?._id} expected=${expected?._id} left=${out ? (out.duration - out.position).toFixed(2) : '-'}`,
    );

    // 2. Equal-power curve: summed power ≈ 1, the new deck rising.
    const samples: string[] = [];
    let powerOk = true;
    let rising = true;
    let prev = -1;
    for (let i = 0; i < 5 && engine.transitioning; i++) {
      await sleep(600);
      const g = engine.debugGains();
      if (g.outgoing === null) break;
      const p = g.incoming ** 2 + g.outgoing ** 2;
      samples.push(`${g.incoming.toFixed(2)}/${g.outgoing.toFixed(2)}(Σp=${p.toFixed(2)})`);
      if (Math.abs(p - 1) > 0.08) powerOk = false;
      if (g.incoming < prev - 0.01) rising = false;
      prev = g.incoming;
    }
    report('curve', samples.length >= 3 && powerOk && rising, samples.join(' '));

    // 3. Ends on its own: one deck, full level, the new song ~N s in.
    const ended = await waitFor(() => !engine.transitioning, 4000);
    await sleep(300);
    const g = engine.debugGains();
    const pos = engine.snapshot().position;
    report(
      'end',
      ended && g.outgoing === null && Math.abs(g.incoming - 1) < 0.01 && pos > FADE - 1 && pos < FADE + 2.5 && playing(),
      `gain=${g.incoming.toFixed(2)} pos=${pos.toFixed(2)}`,
    );

    // 4. Pause in the middle: both decks stop, the curve holds; play goes on.
    const pauseStarted = await toTail(FADE + 1.5);
    await sleep(1500);
    player().togglePlay();
    await sleep(400);
    const held1 = engine.debugGains();
    const outPos1 = engine.outgoing()?.position ?? -1;
    await sleep(1500);
    const held2 = engine.debugGains();
    const outPos2 = engine.outgoing()?.position ?? -1;
    report(
      'pause',
      pauseStarted &&
        engine.transitioning &&
        engine.snapshot().state === 'paused' &&
        held1.outgoing !== null &&
        Math.abs(held1.incoming - held2.incoming) < 0.02 &&
        Math.abs(outPos1 - outPos2) < 0.05,
      `gains ${held1.incoming.toFixed(2)}→${held2.incoming.toFixed(2)} outPos ${outPos1.toFixed(2)}→${outPos2.toFixed(2)}`,
    );
    player().togglePlay();
    await sleep(800);
    const resumed = engine.transitioning && playing() && engine.debugGains().incoming > held2.incoming + 0.02;
    const resumedEnd = await waitFor(() => !engine.transitioning, 5000);
    report('resume', resumed && resumedEnd && Math.abs(engine.debugGains().incoming - 1) < 0.01, `gain=${engine.debugGains().incoming.toFixed(2)}`);

    // 5. Seek during the fade ends it with a short ramp.
    const seekStarted = await toTail(FADE + 1.5);
    await sleep(1200);
    player().seekToTime(20);
    // The old deck still ramps down: nothing may take it meanwhile.
    const releasing = engine.transitioning;
    const other = player().queue.find(
      (q) => q.audioUrl && q.audioUrl !== engine.snapshot().source && q.audioUrl !== engine.preloadedSource,
    )?.audioUrl;
    const preloadedBefore = engine.preloadedSource;
    if (other) engine.preload(other);
    const refused = engine.preloadedSource === preloadedBefore;
    report('release', releasing && refused && Boolean(other), `transitioning=${releasing} refused=${refused}`);
    const seekEnded = await waitFor(() => !engine.transitioning, 400);
    await sleep(300);
    report(
      'seek',
      seekStarted && seekEnded && Math.abs(engine.debugGains().incoming - 1) < 0.01 && Math.abs(engine.snapshot().position - 20) < 1.5,
      `gain=${engine.debugGains().incoming.toFixed(2)} pos=${engine.snapshot().position.toFixed(2)}`,
    );

    // 6. Manual skip while playing: at once, without a fade.
    logs.length = 0;
    const skipFrom = player().currentSong?._id;
    await player().playNext();
    const skipFaded = engine.outgoing() !== null;
    const skipDone = await waitFor(
      () =>
        engine.snapshot().source === player().currentSong?.audioUrl &&
        playing() &&
        !engine.transitioning,
      3000,
    );
    report(
      'skip',
      player().currentSong?._id !== skipFrom && !skipFaded && skipDone && !logs.some((l) => l.includes('crossfade=')),
      logs.filter((l) => l.includes('open ')).join(' | '),
    );

    // 7. Off: the track ends and the next one starts without a transition.
    settings().setCrossfadeSeconds(0);
    await waitFor(playing, 4000);
    const offFrom = player().currentSong?._id;
    player().seekToTime(engine.snapshot().duration - 3);
    let sawFade = false;
    const offSwitched = await waitFor(() => {
      if (engine.transitioning) sawFade = true;
      return player().currentSong?._id !== offFrom && playing();
    }, 8000);
    // Gapless: the next deck was scheduled on the audio clock and is already
    // playing when JS switches to it (no ~30 ms round trip of silence).
    const sw = engine.lastSwitch;
    report(
      'off',
      offSwitched && !sawFade && sw?.armed === true && sw.incomingPos > 0.005,
      `switched=${offSwitched} fade=${sawFade} armed=${sw?.armed} incomingPos=${sw?.incomingPos.toFixed(3)}`,
    );

    // Pausing while armed disarms; after resuming it arms again and stays gapless.
    await waitFor(playing, 4000);
    await waitFor(() => engine.preloadedSource !== null, 6000);
    const gpFrom = player().currentSong?._id;
    player().seekToTime(engine.snapshot().duration - 2.6);
    const armed1 = await waitFor(() => engine.gaplessArmed, 4000);
    player().togglePlay();
    await sleep(300);
    const disarmed = !engine.gaplessArmed && engine.preloadedSource !== null;
    await sleep(1500);
    const stillOld = player().currentSong?._id === gpFrom;
    player().togglePlay();
    const gpSwitched = await waitFor(() => player().currentSong?._id !== gpFrom && playing(), 8000);
    const sw2 = engine.lastSwitch;
    // Pause/play right at the end: the delayed reopen must not open the song
    // that is playing by then as its own "next".
    await waitFor(playing, 4000);
    await waitFor(() => engine.preloadedSource !== null, 8000);
    const qpFrom = player().currentSong?._id;
    player().seekToTime(engine.snapshot().duration - 1.2);
    await waitFor(() => engine.gaplessArmed, 3000);
    player().togglePlay();
    await sleep(50);
    player().togglePlay();
    await waitFor(() => player().currentSong?._id !== qpFrom && playing(), 6000);
    await sleep(600);
    const stray = engine.preloadedSource !== null && engine.preloadedSource === engine.snapshot().source;
    report('quick-pause', player().currentSong?._id !== qpFrom && !stray, `stray=${stray}`);

    report(
      'gapless-pause',
      armed1 && disarmed && stillOld && gpSwitched && sw2?.armed === true,
      `armed=${armed1} disarmed=${disarmed} stillOld=${stillOld} switched=${gpSwitched} lastArmed=${sw2?.armed}`,
    );

    // 8. A skip with crossfade off: no fade either, the new song opens on its own.
    logs.length = 0;
    const cutFrom = player().currentSong?._id;
    await player().playNext();
    const cutDone = await waitFor(
      () =>
        player().currentSong?._id !== cutFrom &&
        logs.some((l) => l.includes('open ')) &&
        playing() &&
        !engine.transitioning,
      3000,
    );
    report(
      'skip-off',
      cutDone && !logs.some((l) => l.includes('crossfade=')),
      `from=${cutFrom} now=${player().currentSong?._id} done=${cutDone} state=${engine.snapshot().state} ` +
        logs.filter((l) => l.includes('open ') || l.includes('track end')).join(' | '),
    );

    // 8b. A fade never outlasts the old track (late open / late playNext).
    await waitFor(playing, 4000);
    player().seekToTime(engine.snapshot().duration - 3);
    await sleep(300);
    const clampTo = player().queue.find(
      (q) => q.audioUrl && q.audioUrl !== engine.snapshot().source && q.audioUrl !== engine.preloadedSource,
    )?.audioUrl;
    // A crossfade only goes into an open source.
    if (clampTo) engine.preload(clampTo);
    await waitFor(() => engine.preloadedSource === clampTo, 2000);
    const leftBefore = engine.snapshot().duration - engine.snapshot().position;
    if (clampTo) engine.load(clampTo, { autoplay: true, transition: { kind: 'crossfade', duration: 6 } });
    const fadeLeft = engine.debugGains().fadeLeft ?? -1;
    report(
      'clamp',
      fadeLeft > 0.5 && fadeLeft <= leftBefore + 0.1,
      `trackLeft=${leftBefore.toFixed(2)} fade=${fadeLeft.toFixed(2)} (asked 6)`,
    );
    await waitFor(() => !engine.transitioning, 4000);
    // The engine played a source the store doesn't know: back in step.
    await player().playNext();
    await sleep(1000);

    // 9. Repeat one loops gapless, every loop (not only the first). A fresh
    // one-song queue: autoplay (the seeded queue may have run into it)
    // refuses any repeat mode but off.
    await player().playAlbum([player().currentSong!], 0, { type: 'playlist', entityId: 'dev', entityTitle: 'Dev' });
    player().setRepeatMode('one');
    const repeatOn = player().repeatMode === 'one';
    await waitFor(playing, 4000);
    const loopSong = player().currentSong?._id;
    const loops: string[] = [];
    let allLooped = true;
    for (let loop = 1; loop <= 2; loop++) {
      // The copy for the next loop opens 2 s in.
      await waitFor(() => engine.preloadedSource !== null, 8000);
      engine.lastSwitch = null;
      player().seekToTime(engine.snapshot().duration - 2.5);
      const looped = await waitFor(
        () => engine.lastSwitch?.armed === true && engine.snapshot().position < 3 && playing(),
        8000,
      );
      const same = player().currentSong?._id === loopSong;
      const sw = engine.lastSwitch as { armed: boolean } | null;
      loops.push(`${loop}:${looped && same ? 'gapless' : `NO(armed=${sw?.armed} same=${same})`}`);
      if (!same) allLooped = false;
      if (!looped) allLooped = false;
    }
    report(
      'repeat-one',
      repeatOn && allLooped && player().currentSong?._id === loopSong,
      `${loops.join(' ')} song=${loopSong}→${player().currentSong?._id} repeat=${player().repeatMode}`,
    );
    player().setRepeatMode('off');

    // 10. Queue end → autoplay: recommendations fetched ~30 s ahead, the first
    // one preloaded and joined gapless.
    const last = player().currentSong!;
    player().setAutoplayEnabled(true);
    await player().playAlbum([last], 0, { type: 'playlist', entityId: 'dev', entityTitle: 'Dev' });
    await waitFor(() => playing() && engine.snapshot().duration > 0, 8000);
    player().seekToTime(engine.snapshot().duration - 25);
    const prefetched = await waitFor(() => player().autoplayNext?.forSongId === last._id, 8000);
    const upNext = player().autoplayNext?.song._id;
    await waitFor(() => engine.preloadedSource !== null, 8000);
    player().seekToTime(engine.snapshot().duration - 2.5);
    const toAutoplay = await waitFor(() => player().currentSong?._id !== last._id && playing(), 10000);
    report(
      'autoplay',
      prefetched && toAutoplay && player().isAutoplayActive && player().currentSong?._id === upNext &&
        engine.lastSwitch?.armed === true,
      `prefetched=${prefetched} next=${player().currentSong?._id} expected=${upNext} armed=${engine.lastSwitch?.armed}`,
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

/**
 * Gapless on a real album played as an album (e.g. Alive 2007, mixed as one
 * continuous set): `moodifyDevScreen` = "<id>|/|noseed,gapless=<albumId>".
 * Crossfade is on (6 s) to prove album neighbours still join gapless: every
 * switch must be the armed one, with the next deck already playing.
 */
export async function runAlbumGaplessAutotest(runId: string, albumId: string, transitions = 3) {
  let failed = 0;
  const send = (line: string) =>
    void fetch('http://localhost:8099/autotest-log', { method: 'POST', body: line }).catch(() => {});
  const report = (step: string, ok: boolean, detail = '') => {
    if (!ok) failed++;
    const line = `[player] AUTOTEST ${runId} gl-${step} ${ok ? 'PASS' : 'FAIL'} ${detail}`;
    console.log(line);
    send(line);
  };
  (globalThis as { __moodifyPlayerLog?: (l: string) => void }).__moodifyPlayerLog = send;
  const engine = getAudioEngine();
  const player = usePlayerStore.getState;
  const settings = useAudioSettingsStore.getState;
  const playing = () => engine.snapshot().state === 'playing';
  try {
    const album = await fetchAlbumById(albumId);
    settings().setCrossfadeSeconds(6);
    await player().playAlbum(album.songs, 0, { type: 'album', entityId: albumId, entityTitle: album.title });
    if (!player().isPlaying) player().togglePlay();
    for (let i = 0; i < transitions; i++) {
      await waitFor(() => playing() && engine.snapshot().duration > 0, 10000);
      const from = player().currentSong!;
      // The next track opens 2 s in; then close to the end.
      await waitFor(() => engine.preloadedSource !== null, 10000);
      player().seekToTime(engine.snapshot().duration - 2.5);
      let sawFade = false;
      const switched = await waitFor(() => {
        if (engine.transitioning) sawFade = true;
        return player().currentSong?._id !== from._id && playing();
      }, 10000);
      const sw = engine.lastSwitch;
      report(
        `${from.trackNumber}->${player().currentSong?.trackNumber}`,
        switched && !sawFade && sw?.armed === true && sw.incomingPos > 0,
        `fade=${sawFade} armed=${sw?.armed} incomingPos=${sw?.incomingPos.toFixed(3)}`,
      );
    }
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
