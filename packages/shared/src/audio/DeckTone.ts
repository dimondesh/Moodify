/**
 * A deck's channel strip, the same on every platform: bass cut, EQ and sweep
 * filters for AutoMix, the fader and the send into the engine's tail reverb.
 * The source (mobile: Deck, web: WebDeck) plays into `input`.
 */
import type { GraphContext, GraphFilter, GraphGain, GraphNode } from './graph';

/**
 * AutoMix bass swap: two cascaded high-passes (24 dB/oct, -6 dB here) cut a
 * deck's bass, about where a DJ mixer's low EQ does (a shelf left the bass's
 * overtones under the other track's bass line); at rest they sit at
 * BASS_REST_HZ (flat).
 */
export const BASS_KILL_HZ = 170;
export const BASS_REST_HZ = 10;
/** AutoMix filter sweeps at rest: a high-pass this low and a low-pass this high let everything through. */
export const SWEEP_REST_HZ = 10;
export const SWEEP_TOP_HZ = 20000;
/**
 * No resonance (Butterworth): a resonant peak moving with the sweep reads as a
 * pitch and adds level. Web Audio's Q of low- and high-passes is in dB.
 */
const SWEEP_Q = 20 * Math.log10(Math.SQRT1_2);
/** AutoMix EQ bands (with the bass cut: a DJ mixer's 3-band EQ), flat (0 dB) at rest. */
const MID_HZ = 1000;
const MID_Q = 0.8;
const HIGH_SHELF_HZ = 4000;

export class DeckTone {
  readonly gain: GraphGain;
  /** AutoMix bass kill: two high-passes moved together, at BASS_REST_HZ except during a blend. */
  readonly bassCut: [GraphFilter, GraphFilter];
  /**
   * AutoMix sweep filters after the EQ, both always in the chain and flat
   * at rest. Two fixed filters, never one whose type changes: switching the
   * type on a playing deck made a sweep through the whole range (heard as a
   * pitch jump right before blends).
   */
  readonly highpass: GraphFilter;
  readonly lowpass: GraphFilter;
  /** AutoMix EQ: mids (peaking, where the vocals sit) and highs (shelf), flat at rest. */
  readonly mid: GraphFilter;
  readonly high: GraphFilter;
  /**
   * AutoMix tail: `tailSend` (closed at rest) taps the deck after its filters
   * but before its gain into the engine's tail reverb: the outgoing track
   * dissolves into it while its own fader goes down.
   */
  readonly tailSend: GraphGain;
  private readonly clock: GraphContext;

  constructor(ctx: GraphContext, destination: GraphNode, tailBus?: GraphNode) {
    this.clock = ctx;
    this.gain = ctx.createGain();
    this.gain.connect(destination);
    this.tailSend = ctx.createGain();
    this.tailSend.gain.value = 0;
    if (tailBus) this.tailSend.connect(tailBus);
    const cut = () => {
      const f = ctx.createBiquadFilter();
      f.type = 'highpass';
      f.frequency.value = BASS_REST_HZ;
      f.Q.value = SWEEP_Q;
      return f;
    };
    this.bassCut = [cut(), cut()];
    this.highpass = ctx.createBiquadFilter();
    this.highpass.type = 'highpass';
    this.highpass.frequency.value = SWEEP_REST_HZ;
    this.highpass.Q.value = SWEEP_Q;
    this.lowpass = ctx.createBiquadFilter();
    this.lowpass.type = 'lowpass';
    this.lowpass.frequency.value = SWEEP_TOP_HZ;
    this.lowpass.Q.value = SWEEP_Q;
    this.mid = ctx.createBiquadFilter();
    this.mid.type = 'peaking';
    this.mid.frequency.value = MID_HZ;
    this.mid.Q.value = MID_Q;
    this.mid.gain.value = 0;
    this.high = ctx.createBiquadFilter();
    this.high.type = 'highshelf';
    this.high.frequency.value = HIGH_SHELF_HZ;
    this.high.gain.value = 0;
    this.bassCut[0].connect(this.bassCut[1]);
    this.bassCut[1].connect(this.mid);
    this.mid.connect(this.high);
    this.high.connect(this.highpass);
    this.highpass.connect(this.lowpass);
    this.lowpass.connect(this.gain);
    this.lowpass.connect(this.tailSend);
  }

  /** Close the tail reverb send now (what's already in the reverb rings out). */
  closeTail() {
    const g = this.tailSend.gain;
    try {
      g.cancelScheduledValues(0);
      g.setValueAtTime(0, this.clock.currentTime);
    } catch {
      g.value = 0;
    }
  }

  /** Filters and EQ bands back to rest now (flat; a new track on this deck, an ended blend); the tail send closes. */
  resetTone() {
    this.closeTail();
    for (const g of [this.mid.gain, this.high.gain]) {
      try {
        g.cancelScheduledValues(0);
        g.setValueAtTime(0, this.clock.currentTime);
      } catch {
        g.value = 0;
      }
    }
    for (const [filter, rest] of [
      [this.highpass, SWEEP_REST_HZ],
      [this.lowpass, SWEEP_TOP_HZ],
      [this.bassCut[0], BASS_REST_HZ],
      [this.bassCut[1], BASS_REST_HZ],
    ] as const) {
      const f = filter.frequency;
      try {
        f.cancelScheduledValues(0);
        f.setValueAtTime(rest, this.clock.currentTime);
      } catch {
        f.value = rest;
      }
    }
  }

  /** Where the source goes in. */
  get input(): GraphNode {
    return this.bassCut[0];
  }
}
