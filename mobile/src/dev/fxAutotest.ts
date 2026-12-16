/**
 * Dev-only self-check of phase 6 (effects), on the song the dev screen put in
 * the player: `moodifyDevScreen` = "<id>|/player|fx" (see playerAutotest.ts).
 * Lines `[player] AUTOTEST <id> fx-<step> PASS|FAIL …` go to
 * scripts/autotest-log.mjs. With `cpu` it also holds each effects setup for
 * 25 s ("fx-cpu <setup> begin/end") so `top` can be sampled from the Mac,
 * the app in the foreground or not.
 */
import { equalizerPresets } from '@moodify/shared/lib/audioEffects';
import { getAudioEngine } from '@/audio/RNAudioEngine';
import { useAudioSettingsStore } from '@/player/useAudioSettingsStore';
import { usePlayerStore } from '@/player/usePlayerStore';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function runFxAutotest(runId: string, cpu: boolean) {
  let failed = 0;
  const send = (line: string) =>
    void fetch('http://localhost:8099/autotest-log', { method: 'POST', body: line }).catch(() => {});
  const report = (step: string, ok: boolean, detail = '') => {
    if (!ok) failed++;
    const line = `[player] AUTOTEST ${runId} fx-${step} ${ok ? 'PASS' : 'FAIL'} ${detail}`;
    console.log(line);
    send(line);
  };
  (globalThis as { __moodifyPlayerLog?: (l: string) => void }).__moodifyPlayerLog = send;

  const engine = getAudioEngine();
  const fx = engine.effects;
  const settings = useAudioSettingsStore.getState;
  const player = usePlayerStore.getState;
  const advance = async (ms: number) => {
    const p0 = engine.snapshot().position;
    await sleep(ms);
    return engine.snapshot().position - p0;
  };
  const waveSpread = () => {
    // Not fx.analyser: on iOS the native wave is its only reader.
    const tap = engine.debugOutputTap();
    const data = new Uint8Array(tap.fftSize);
    tap.getByteTimeDomainData(data);
    let min = 255;
    let max = 0;
    data.forEach((v) => {
      min = Math.min(min, v);
      max = Math.max(max, v);
    });
    return max - min;
  };

  try {
    settings().resetAudioSettings();
    settings().setNormalizationMode('off');
    settings().setReverbEnabled(false);
    if (!player().isPlaying) player().togglePlay();
    await sleep(2500);
    report('bypass', fx.debug().topology === '|||wave' && !fx.debug().compressorLoop, fx.debug().topology);
    const spread0 = waveSpread();
    report('wave', spread0 > 4, `spread ${spread0}/255 (flat = 0)`);

    // EQ: preset values reach the filters.
    const bass = equalizerPresets.find((p) => p.name === 'bassBoost')!;
    settings().setEqualizerEnabled(true);
    settings().applyPreset(bass);
    await sleep(200);
    const gains = fx.debug().eqGains;
    report(
      'eq-preset',
      fx.debug().topology.startsWith('eq|') &&
        gains.every((g, i) => Math.abs(g - Object.values(bass.gains)[i]) < 0.05),
      gains.map((g) => g.toFixed(1)).join(' '),
    );
    settings().setEqualizerGain('1000', 7.5);
    await sleep(200);
    report('eq-custom', Math.abs(fx.debug().eqGains[2] - 7.5) < 0.05 && settings().activePresetName === 'custom', `${fx.debug().eqGains[2]}`);

    // Normalization: the loop runs ~50×/s and moves the gain.
    settings().setNormalizationMode('normal');
    await sleep(100);
    const t0 = fx.debug().ticks;
    await sleep(2000);
    const d = fx.debug();
    const rate = (d.ticks - t0) / 2;
    report('norm-loop', d.compressorLoop && rate > 20, `${rate.toFixed(0)} ticks/s`);
    report(
      'norm-gain',
      Number.isFinite(d.peakDb) && d.gainDb < 6.48 && d.gainDb > -12 && Math.abs(d.compGain - Math.pow(10, d.gainDb / 20)) < 0.5,
      `peak ${d.peakDb.toFixed(1)} dBFS → gain ${d.gainDb.toFixed(1)} dB (param ${d.compGain.toFixed(2)})`,
    );
    settings().setNormalizationMode('loud');
    await sleep(500);
    report('norm-mode', fx.debug().topology.includes('norm'), `loud: gain ${fx.debug().gainDb.toFixed(1)} dB`);

    // Reverb: IR decoded and in the graph once the mix is > 0.
    settings().setReverbEnabled(true);
    settings().setReverbMix(0.4);
    const until = Date.now() + 8000;
    while (fx.debug().reverbRoom !== 'medium' && Date.now() < until) await sleep(100);
    // Gains ramp (no clicks): let them settle.
    await sleep(250);
    const r = fx.debug();
    report('reverb', r.topology.includes('rev') && Math.abs(r.wet - 0.4) < 0.01 && Math.abs(r.dry - 0.6) < 0.01, `${r.reverbRoom} ${r.loadedIRs.join(',')} dry ${r.dry.toFixed(2)} wet ${r.wet.toFixed(2)}`);
    settings().setReverbRoomSize('large');
    const until2 = Date.now() + 8000;
    let gap = false;
    while (fx.debug().reverbRoom !== 'large' && Date.now() < until2) {
      if (!fx.debug().topology.includes('rev')) gap = true;
      await sleep(20);
    }
    report('reverb-room', fx.debug().reverbRoom === 'large' && !gap, `${fx.debug().loadedIRs.join(',')}${gap ? ' (reverb dropped while loading)' : ''}`);

    // Everything on: audio keeps flowing, the wave still moves.
    const moved = await advance(3000);
    report('all-on-playing', moved > 2.5, `+${moved.toFixed(2)} s in 3 s, ${fx.debug().topology}`);
    report('all-on-wave', waveSpread() > 4, `spread ${waveSpread()}`);

    // Pause: the level loop stops with the context.
    player().togglePlay();
    await sleep(800);
    report('pause-stops-loop', !fx.debug().compressorLoop, '');
    player().togglePlay();
    await sleep(800);
    report('resume-starts-loop', fx.debug().compressorLoop, '');

    if (cpu) {
      const hold = async (name: string, apply: () => void) => {
        apply();
        await sleep(3000);
        send(`[player] AUTOTEST ${runId} fx-cpu ${name} begin`);
        await sleep(25000);
        send(`[player] AUTOTEST ${runId} fx-cpu ${name} end ${fx.debug().topology}`);
      };
      await hold('off', () => {
        settings().setEqualizerEnabled(false);
        settings().setNormalizationMode('off');
        settings().setReverbEnabled(false);
        settings().setWaveAnalyzerEnabled(false);
      });
      await hold('eq+norm', () => {
        settings().setEqualizerEnabled(true);
        settings().setNormalizationMode('normal');
      });
      await hold('reverb-medium', () => {
        settings().setEqualizerEnabled(false);
        settings().setNormalizationMode('off');
        settings().setReverbEnabled(true);
        settings().setReverbRoomSize('medium');
        settings().setReverbMix(0.4);
      });
      await hold('all', () => {
        settings().setReverbRoomSize('large');
        settings().setEqualizerEnabled(true);
        settings().setNormalizationMode('normal');
        settings().setReverbEnabled(true);
        settings().setReverbMix(0.4);
        settings().setWaveAnalyzerEnabled(true);
      });
    }

    // Everything off again: back to the bare chain.
    settings().resetAudioSettings();
    settings().setNormalizationMode('off');
    settings().setReverbEnabled(false);
    await sleep(300);
    report('reset', fx.debug().topology === '|||wave' && !fx.debug().compressorLoop, fx.debug().topology);
  } catch (e) {
    report('error', false, String(e));
  } finally {
    settings().resetAudioSettings();
    send(`[player] AUTOTEST ${runId} done ${failed === 0 ? 'PASS' : 'FAIL'} failed=${failed}`);
  }
  return failed;
}
