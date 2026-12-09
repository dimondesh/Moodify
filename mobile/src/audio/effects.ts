/**
 * Effects chain between the decks and the master gain: the mobile version of
 * frontend/src/lib/webAudio.ts (WebAudioService), same order and settings.
 *
 *   fxInput ─ EQ (6 × peaking) ─ normalization ─ reverb (dry + wet) ─ post ─ analyser ─ master
 *
 * Normalization: react-native-audio-api 1.0.2 has no DynamicsCompressorNode,
 * so the compressor is built from what it has: an analyser measures the peak
 * level every TICK_MS on the JS thread, a GainNode behind an 80 ms delay
 * (lookahead) follows the gain computer of compressor.ts with setTargetAtTime
 * (attack / release as time constants, run by the audio thread), and a soft
 * clipper catches what slips past a stalled JS thread.
 *
 * The main path never changes: switching a stage only ramps gains. Taking a
 * node out of the graph would drop a render quantum (a click), and taking the
 * delay out shifted the audio by 80 ms (the track "jumped"). So the delay is
 * always there (a constant 80 ms of latency), EQ off = 0 dB bands, normalization
 * off = gain 1 through the bypass instead of the clipper. Only the reverb
 * branch (the convolver is the one costly node) is connected and cut off,
 * beside an untouched dry path.
 */
import {
  AnalyserNode,
  AudioBuffer,
  AudioContext,
  AudioNode,
  BiquadFilterNode,
  ConvolverNode,
  DelayNode,
  GainNode,
  WaveShaperNode,
} from 'react-native-audio-api';
import {
  defaultFrequencies,
  NORMALIZATION_PARAMS,
  type NormalizationMode,
  type ReverbRoomSize,
} from '@moodify/shared/lib/audioEffects';
import { dbToGain, gainDb, limiterCurve, peakDb } from './compressor';

export interface EffectsSettings {
  equalizerEnabled: boolean;
  equalizerGains: Record<string, number>;
  normalizationMode: NormalizationMode;
  reverbEnabled: boolean;
  reverbMix: number;
  reverbRoomSize: ReverbRoomSize;
  waveAnalyzerEnabled: boolean;
}

const IR_ASSETS: Record<ReverbRoomSize, number> = {
  small: require('../../assets/ir/small-room.wav'),
  medium: require('../../assets/ir/medium-room.wav'),
  large: require('../../assets/ir/large-hall.wav'),
};

/**
 * RN timers fire on frame boundaries: ~30 ticks/s in practice, up to ~40 ms
 * apart. The detector window (2048 samples ≈ 43 ms) covers the gap between two
 * ticks, and the lookahead leaves room for a late tick.
 */
const TICK_MS = 20;
const LOOKAHEAD_S = 0.08;
/** Time constant of the gain ramps when a setting changes (no clicks). */
const RAMP_S = 0.02;

const log = (line: string) =>
  (globalThis as { __moodifyPlayerLog?: (l: string) => void }).__moodifyPlayerLog?.(line);

export class AudioEffects {
  /** Time-domain data for the wave (web: fftSize 2048). */
  readonly analyser: AnalyserNode;
  private readonly eq: BiquadFilterNode[];
  private readonly level: AnalyserNode;
  private readonly lookahead: DelayNode;
  private readonly compGain: GainNode;
  private readonly limiterIn: GainNode;
  private readonly limiter: WaveShaperNode;
  /** Normalization on: through the clipper; off: straight. Crossfaded. */
  private readonly limited: GainNode;
  private readonly bypass: GainNode;
  private readonly normOut: GainNode;
  private readonly dry: GainNode;
  private readonly wet: GainNode;
  private readonly convolver: ConvolverNode;
  private readonly post: GainNode;
  private readonly levelBuf: Float32Array;

  private settings: EffectsSettings | null = null;
  /** Active stages, for logs and the dev self-check. */
  private wiredKey = '';
  /** Wanted on vs. physically wired (cut 300 ms after the fade-out). */
  private reverbConnected = false;
  private reverbWired = false;
  private irs = new Map<ReverbRoomSize, AudioBuffer>();
  private irLoading = new Set<ReverbRoomSize>();
  private irRoom: ReverbRoomSize | null = null;
  private timer: ReturnType<typeof setInterval> | null = null;
  private running = false;
  private lastGainDb = 0;
  /** Dev stats: ticks and the last measured peak / applied gain. */
  readonly stats = { ticks: 0, peakDb: -Infinity, gainDb: 0 };

  constructor(
    private readonly ctx: AudioContext,
    private readonly input: AudioNode,
    private readonly output: AudioNode,
  ) {
    this.eq = defaultFrequencies.map((freq) => {
      const f = ctx.createBiquadFilter();
      f.type = 'peaking';
      f.frequency.value = Number(freq);
      f.Q.value = 1;
      f.gain.value = 0;
      return f;
    });

    this.level = ctx.createAnalyser();
    this.level.fftSize = 2048;
    this.levelBuf = new Float32Array(this.level.fftSize);
    this.lookahead = ctx.createDelay(0.2);
    this.lookahead.delayTime.value = LOOKAHEAD_S;
    this.compGain = ctx.createGain();
    this.limiterIn = ctx.createGain();
    this.limiterIn.gain.value = 0.5;
    this.limiter = ctx.createWaveShaper();
    this.limiter.curve = limiterCurve();
    this.limited = ctx.createGain();
    this.limited.gain.value = 0;
    this.bypass = ctx.createGain();
    this.normOut = ctx.createGain();

    this.dry = ctx.createGain();
    this.wet = ctx.createGain();
    this.convolver = ctx.createConvolver();
    this.post = ctx.createGain();

    this.analyser = ctx.createAnalyser();
    this.analyser.fftSize = 2048;
    this.analyser.minDecibels = -90;
    this.analyser.maxDecibels = -10;
    this.analyser.smoothingTimeConstant = 0.85;

    // The fixed main path; the shaper sees the signal halved (its curve
    // already returns full scale).
    let node: AudioNode = this.input;
    const chain = (next: AudioNode) => {
      node.connect(next);
      node = next;
    };
    this.eq.forEach(chain);
    chain(this.level);
    chain(this.lookahead);
    chain(this.compGain);
    this.compGain.connect(this.limiterIn);
    this.limiterIn.connect(this.limiter);
    this.limiter.connect(this.limited);
    this.limited.connect(this.normOut);
    this.compGain.connect(this.bypass);
    this.bypass.connect(this.normOut);
    this.normOut.connect(this.dry);
    this.dry.connect(this.post);
    this.wet.connect(this.post);
    // Inline: a node nobody pulls from isn't rendered.
    this.post.connect(this.analyser);
    this.analyser.connect(this.output);
  }

  /** Dev self-check (src/dev/fxAutotest.ts): what the graph is doing now. */
  debug() {
    return {
      topology: this.wiredKey,
      eqGains: this.eq.map((f) => f.gain.value),
      compGain: this.compGain.gain.value,
      compressorLoop: !!this.timer,
      reverbRoom: this.irRoom,
      loadedIRs: [...this.irs.keys()],
      dry: this.dry.gain.value,
      wet: this.wet.gain.value,
      ...this.stats,
    };
  }

  apply(settings: EffectsSettings) {
    const prev = this.settings;
    this.settings = settings;
    const t = this.ctx.currentTime;
    const ramp = (param: { setTargetAtTime: (v: number, t: number, tau: number) => unknown }, value: number) =>
      param.setTargetAtTime(value, t, RAMP_S);

    this.eq.forEach((f, i) => {
      ramp(f.gain, settings.equalizerEnabled ? (settings.equalizerGains[defaultFrequencies[i]] ?? 0) : 0);
    });

    const norm = settings.normalizationMode !== 'off';
    if (norm !== (prev ? prev.normalizationMode !== 'off' : false)) {
      ramp(this.limited.gain, norm ? 1 : 0);
      ramp(this.bypass.gain, norm ? 0 : 1);
      if (!norm) {
        this.compGain.gain.cancelAndHoldAtTime(t);
        ramp(this.compGain.gain, 1);
        this.lastGainDb = 0;
      }
    }

    const reverbWanted = settings.reverbEnabled && settings.reverbMix > 0;
    if (reverbWanted) this.ensureIR(settings.reverbRoomSize);
    const ir = this.irs.get(settings.reverbRoomSize);
    if (reverbWanted && ir && this.irRoom !== settings.reverbRoomSize) {
      this.convolver.buffer = ir;
      this.irRoom = settings.reverbRoomSize;
    }
    // While another room's IR decodes, the previous one keeps playing.
    const reverbOn = reverbWanted && this.irRoom !== null;
    if (reverbOn && !this.reverbWired) {
      this.normOut.connect(this.convolver);
      this.convolver.connect(this.wet);
      this.reverbWired = true;
    }
    if (reverbOn) this.reverbConnected = true;
    ramp(this.dry.gain, reverbOn ? 1 - settings.reverbMix : 1);
    ramp(this.wet.gain, reverbOn ? settings.reverbMix : 0);
    if (!reverbOn && this.reverbConnected) {
      // Cut the costly branch once the wet gain has faded out.
      this.reverbConnected = false;
      setTimeout(() => {
        if (this.reverbConnected || !this.reverbWired) return;
        this.reverbWired = false;
        try {
          this.normOut.disconnect(this.convolver);
          this.convolver.disconnect();
        } catch {
          // already cut
        }
      }, 300);
    }

    const key = [
      settings.equalizerEnabled ? 'eq' : '',
      norm ? 'norm' : '',
      reverbOn ? 'rev' : '',
      settings.waveAnalyzerEnabled ? 'wave' : '',
    ].join('|');
    if (key !== this.wiredKey) log(`[fx] ${key}`);
    this.wiredKey = key;
    this.updateCompressorLoop();
  }

  /** The engine reports whether anything plays: the level loop only runs then. */
  setRunning(running: boolean) {
    this.running = running;
    this.updateCompressorLoop();
  }

  private ensureIR(room: ReverbRoomSize) {
    if (this.irs.has(room) || this.irLoading.has(room)) return;
    this.irLoading.add(room);
    this.ctx
      .decodeAudioData(IR_ASSETS[room])
      .then((buffer) => {
        if (!buffer) throw new Error('empty buffer');
        this.irs.set(room, buffer);
        log(`[fx] IR ${room}: ${buffer.duration.toFixed(2)} s, ${buffer.numberOfChannels} ch`);
      })
      .catch((e: unknown) => {
        console.warn(`[fx] IR ${room} failed`, e);
        log(`[fx] IR ${room} failed: ${String(e)}`);
      })
      .finally(() => {
        this.irLoading.delete(room);
        if (this.settings) this.apply(this.settings);
      });
  }

  private updateCompressorLoop() {
    const on = this.running && !!this.settings && this.settings.normalizationMode !== 'off';
    if (on && !this.timer) {
      this.timer = setInterval(() => this.tick(), TICK_MS);
    } else if (!on && this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  private tick() {
    const mode = this.settings?.normalizationMode;
    if (!mode || mode === 'off') return;
    const params = NORMALIZATION_PARAMS[mode];
    this.level.getFloatTimeDomainData(this.levelBuf);
    const peak = peakDb(this.levelBuf);
    const target = gainDb(peak, params);
    // Going down = attack, going up = release; the audio thread runs the curve.
    const tau = target < this.lastGainDb ? params.attack : params.release;
    const param = this.compGain.gain;
    const t = this.ctx.currentTime;
    // Hold where the running curve is (cancelScheduledValues would jump back).
    param.cancelAndHoldAtTime(t);
    param.setTargetAtTime(dbToGain(target), t, tau);
    this.lastGainDb = target;
    this.stats.ticks++;
    this.stats.peakDb = peak;
    this.stats.gainDb = target;
  }
}
