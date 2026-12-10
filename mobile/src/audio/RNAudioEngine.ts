import { AnalyserNode, AudioContext, GainNode } from 'react-native-audio-api';
import { equalPowerCurves } from '@/player/transitions';
import { Deck, type DeckState } from './Deck';
import { AudioEffects } from './effects';
import type {
  AudioEngine,
  EngineEvent,
  EngineSnapshot,
  EngineState,
  LoadOptions,
  OutgoingSnapshot,
} from './types';

/** Ending a transition early (seek, new load, stop): ramp instead of a click. */
const END_RAMP_SEC = 0.15;
/**
 * The equal-power curves as linear segments: in 1.0.2 cancelAndHoldAtTime
 * truncates a running ramp but not a setValueCurveAtTime curve, and ending a
 * fade early (seek, skip) must be able to cut it.
 */
const { fadeOut: FADE_OUT, fadeIn: FADE_IN } = equalPowerCurves(33);

const playerLog = (line: string) => {
  console.warn(line);
  (globalThis as { __moodifyPlayerLog?: (l: string) => void }).__moodifyPlayerLog?.(line);
};

const STATE: Record<DeckState, EngineState> = {
  empty: 'idle',
  loading: 'loading',
  ready: 'ready',
  playing: 'playing',
  paused: 'paused',
  ended: 'ended',
  error: 'error',
};

/**
 * AudioEngine on react-native-audio-api (decision of phase 0, mobile/SPIKE.md).
 *
 *   deck A ─ gain A ─┐
 *                    ├─ fxInput ─ effects ─ master ─ destination
 *   deck B ─ gain B ─┘
 *
 * One deck plays; the other is the standby that preload() opens ahead of time.
 * `effects` (effects.ts): EQ, normalization, reverb, analyser. A crossfade
 * (phase 7a) makes the standby the active deck at once and runs equal-power
 * curves on both deck gains; the old deck becomes `fade.outgoing` until the
 * curves end on the audio clock (which stops while the context is suspended,
 * so a paused transition resumes where it was).
 */
export class RNAudioEngine implements AudioEngine {
  readonly ctx: AudioContext;
  readonly fxInput: GainNode;
  readonly master: GainNode;
  readonly effects: AudioEffects;
  private readonly decks: [Deck, Deck];
  private active = 0;
  private rate = 1;
  private preloaded: string | null = null;
  /** The preloaded deck scheduled to start where the current one ends. */
  private armed: { source: string; when: number } | null = null;
  /** Dev checks: how the last switch to a new track happened. */
  lastSwitch: { armed: boolean; incomingPos: number } | null = null;
  /** The old deck of a transition ended early, still ramping to silence. */
  private releasing: { deck: Deck; timer: ReturnType<typeof setTimeout> } | null = null;
  private fade: { outgoing: Deck; endsAt: number; timer: ReturnType<typeof setInterval> } | null =
    null;
  /** 'ended' fires once per load (decks report state changes repeatedly). */
  private endedEmitted = false;
  private readonly listeners: Record<EngineEvent, Set<() => void>> = {
    ended: new Set(),
    change: new Set(),
  };

  constructor() {
    this.ctx = new AudioContext();
    this.fxInput = this.ctx.createGain();
    this.master = this.ctx.createGain();
    this.effects = new AudioEffects(this.ctx, this.fxInput, this.master);
    this.master.connect(this.ctx.destination);
    this.decks = [
      new Deck(this.ctx, 'A', this.fxInput, () => this.onDeckChange(0)),
      new Deck(this.ctx, 'B', this.fxInput, () => this.onDeckChange(1)),
    ];
    this.decks[1].gain.gain.value = 0;
  }

  /**
   * Set a deck gain now. `.value =` does not override automation already on
   * the param (the fade curves), so hold whatever runs and schedule instead.
   */
  private setGain(deck: Deck, value: number, rampSec = 0) {
    const param = deck.gain.gain;
    const now = this.ctx.currentTime;
    try {
      param.cancelAndHoldAtTime(now);
      if (rampSec > 0) param.linearRampToValueAtTime(value, now + rampSec);
      else param.setValueAtTime(value, now);
    } catch (e) {
      playerLog(`[audio] gain automation failed: ${String(e)}`);
      param.cancelScheduledValues(0);
      param.value = value;
    }
  }

  /** Also while an ended-early fade's old deck still ramps down: the standby isn't free yet. */
  get transitioning(): boolean {
    return this.fade !== null || this.releasing !== null;
  }

  outgoing(): OutgoingSnapshot | null {
    const d = this.fade?.outgoing;
    if (!d || d.state === 'empty') return null;
    return { source: d.url, position: d.position, duration: d.duration };
  }

  private tap: AnalyserNode | null = null;

  /**
   * Dev checks: the last `fftSize` samples of the engine's output (after the
   * effects), to find clicks and dropouts around a switch. Created on first use.
   */
  debugOutputTap(): AnalyserNode {
    if (!this.tap) {
      this.tap = this.ctx.createAnalyser();
      this.tap.fftSize = 32768;
      this.tap.smoothingTimeConstant = 0;
      const sink = this.ctx.createGain();
      sink.gain.value = 0;
      this.master.connect(this.tap);
      this.tap.connect(sink);
      sink.connect(this.ctx.destination);
    }
    return this.tap;
  }

  /** Dev checks: deck gains as the audio thread has them now. */
  debugGains(): { incoming: number; outgoing: number | null; fadeLeft: number | null } {
    return {
      incoming: this.current.gain.gain.value,
      outgoing: this.fade ? this.fade.outgoing.gain.gain.value : null,
      fadeLeft: this.fade ? this.fade.endsAt - this.ctx.currentTime : null,
    };
  }

  /**
   * End the running transition: the incoming deck at full level, the outgoing
   * one silenced (over `rampSec`) and dropped.
   */
  private endFade(rampSec = END_RAMP_SEC) {
    const fade = this.fade;
    if (!fade) return;
    clearInterval(fade.timer);
    this.fade = null;
    const { outgoing } = fade;
    this.setGain(this.current, 1, rampSec);
    if (rampSec > 0 && outgoing.state === 'playing') {
      this.setGain(outgoing, 0, rampSec);
      // Until the ramp ends nothing may reuse this deck (preload, arm, fade).
      this.releasing = {
        deck: outgoing,
        timer: setTimeout(() => {
          this.releasing = null;
          if (outgoing !== this.current) outgoing.unload();
        }, rampSec * 1000 + 50),
      };
    } else {
      this.setGain(outgoing, 0);
      outgoing.unload();
    }
  }

  /** A new load or stop needs the releasing deck now: drop it (it is nearly silent). */
  private finishRelease() {
    const r = this.releasing;
    if (!r) return;
    clearTimeout(r.timer);
    this.releasing = null;
    if (r.deck !== this.current) {
      this.setGain(r.deck, 0);
      r.deck.unload();
    }
  }

  /**
   * Crossfade from the playing deck to `source` on the standby deck (the
   * preloaded one, or opened now: the old deck keeps playing meanwhile).
   * False when the standby can't open it; the caller then cuts.
   */
  private crossfadeTo(source: string, seconds: number, startAt: number, autoplay: boolean): boolean {
    const incoming = this.standby;
    if (
      !(this.preloaded === source && incoming.url === source &&
        (incoming.state === 'ready' || incoming.state === 'paused'))
    ) {
      incoming.unload();
      this.setGain(incoming, 0);
      incoming.setRate(this.rate);
      incoming.load(source);
      if (incoming.state !== 'ready') {
        playerLog(`[audio] crossfade open failed: ${incoming.error}`);
        incoming.unload();
        this.preloaded = null;
        return false;
      }
    }
    const outgoing = this.current;
    // Never longer than what the old track has left (a late open, a late
    // playNext): it would end mid-curve and cut off instead of fading out.
    const left = outgoing.duration > 0
      ? (outgoing.duration - outgoing.position) / (this.rate > 0 ? this.rate : 1)
      : Infinity;
    seconds = Math.max(0.05, Math.min(seconds, left));
    this.active = 1 - this.active;
    this.preloaded = null;
    this.endedEmitted = false;
    incoming.setRate(this.rate);
    if (startAt > 0) incoming.seek(startAt);

    const t0 = this.ctx.currentTime + 0.02;
    try {
      for (const [deck, curve] of [
        [outgoing, FADE_OUT],
        [incoming, FADE_IN],
      ] as const) {
        const param = deck.gain.gain;
        param.cancelAndHoldAtTime(this.ctx.currentTime);
        param.setValueAtTime(curve[0], t0);
        for (let i = 1; i < curve.length; i++) {
          param.linearRampToValueAtTime(curve[i], t0 + (seconds * i) / (curve.length - 1));
        }
      }
    } catch (e) {
      // Should not happen; a cut is better than two tracks at full level.
      playerLog(`[audio] crossfade curve failed: ${String(e)}`);
      this.setGain(incoming, 1);
      this.setGain(outgoing, 0);
      outgoing.unload();
      if (autoplay) incoming.play();
      this.emit('change');
      return true;
    }
    if (autoplay) incoming.play();
    const endsAt = t0 + seconds;
    const timer = setInterval(() => {
      if (this.fade?.outgoing !== outgoing) return;
      const done =
        this.ctx.currentTime >= endsAt ||
        outgoing.state === 'ended' ||
        outgoing.state === 'error' ||
        outgoing.state === 'empty';
      if (done) this.endFade(0);
    }, 200);
    this.fade = { outgoing, endsAt, timer };
    this.emit('change');
    return true;
  }

  private get current(): Deck {
    return this.decks[this.active];
  }

  private get standby(): Deck {
    return this.decks[1 - this.active];
  }

  get preloadedSource(): string | null {
    return this.preloaded;
  }

  private onDeckChange(index: number) {
    // iOS decides "playing" for Control Center by whether the app outputs
    // audio: a running context rendering silence keeps it at "playing" and the
    // next tap there sends pause again. Suspend when nothing plays; Deck.play
    // resumes the context.
    const playing = this.decks.some((d) => d.state === 'playing');
    this.effects.setRunning(playing);
    if (this.ctx.state === 'running' && !playing) {
      void this.ctx.suspend().catch(() => {});
    }
    // The current track stalls or reconnects: its end moves, the armed start
    // would overlap it.
    // (The decoder also reports buffering as the stream runs out: not a stall.)
    const cur = this.current;
    if (
      this.armed &&
      index === this.active &&
      (cur.state === 'loading' ||
        cur.state === 'error' ||
        (cur.buffering && cur.state === 'playing' && cur.position < cur.duration - 0.5))
    ) {
      this.disarmGapless(`current ${cur.state}${cur.buffering ? ' buffering' : ''} at ${cur.position.toFixed(2)}`);
    }
    if (index !== this.active) return;
    if (this.current.state === 'ended' && !this.endedEmitted) {
      this.endedEmitted = true;
      this.emit('ended');
    }
    this.emit('change');
  }

  load(
    source: string,
    { startAt = 0, autoplay = false, transition = { kind: 'cut' } }: LoadOptions = {},
  ): boolean {
    this.endedEmitted = false;
    if (this.armed) {
      if (this.armed.source === source && this.standby.url === source && this.standby.state === 'playing') {
        // Already playing from the exact end of the previous track.
        const incoming = this.standby;
        const previous = this.current;
        this.armed = null;
        this.preloaded = null;
        this.active = 1 - this.active;
        this.setGain(previous, 0);
        previous.unload();
        this.lastSwitch = { armed: true, incomingPos: incoming.position };
        if (startAt > 0) incoming.seek(startAt);
        if (!autoplay) incoming.pause();
        this.emit('change');
        return true;
      }
      this.disarmGapless(`load of another source (standby ${this.standby.state})`);
    }
    if (
      transition.kind === 'crossfade' &&
      transition.duration > 0 &&
      this.current.state === 'playing' &&
      this.current.url !== source
    ) {
      // A transition still running: its outgoing deck is the standby we need.
      this.endFade(0);
      this.finishRelease();
      if (this.crossfadeTo(source, transition.duration, startAt, autoplay)) return true;
    }
    this.endFade(0);
    this.finishRelease();
    const standby = this.standby;
    if (
      this.preloaded === source &&
      standby.url === source &&
      (standby.state === 'ready' || standby.state === 'paused')
    ) {
      // The preloaded deck takes over: no open on the JS thread, no gap.
      const previous = this.current;
      this.active = 1 - this.active;
      this.preloaded = null;
      this.setGain(standby, 1);
      this.setGain(previous, 0);
      previous.unload();
      standby.setRate(this.rate);
      if (startAt > 0) standby.seek(startAt);
      if (autoplay) standby.play();
      this.lastSwitch = { armed: false, incomingPos: 0 };
      this.emit('change');
      return true;
    }

    this.dropPreload();
    const deck = this.current;
    this.setGain(deck, 1);
    deck.setRate(this.rate);
    deck.load(source);
    if (deck.state !== 'ready') {
      playerLog(`[audio] open failed: ${deck.error}`);
      return false;
    }
    if (startAt > 0) deck.seek(startAt);
    if (autoplay) deck.play();
    return true;
  }

  armGapless(source: string): boolean {
    if (this.armed?.source === source) return true;
    const cur = this.current;
    const next = this.standby;
    if (
      this.fade ||
      this.releasing ||
      this.preloaded !== source ||
      next.url !== source ||
      (next.state !== 'ready' && next.state !== 'paused') ||
      cur.state !== 'playing' ||
      cur.buffering ||
      !(cur.duration > 0)
    ) {
      return false;
    }
    const left = (cur.duration - cur.position) / (this.rate > 0 ? this.rate : 1);
    if (left < 0.05) return false;
    const when = this.ctx.currentTime + left;
    this.setGain(next, 1);
    next.play(when);
    this.armed = { source, when };
    return true;
  }

  /** Back to a paused preloaded deck (reopened: a scheduled node can't be unscheduled). */
  disarmGapless(reason = 'pause/seek/rate') {
    const armed = this.armed;
    if (!armed) return;
    if (__DEV__) {
      (globalThis as { __moodifyPlayerLog?: (l: string) => void }).__moodifyPlayerLog?.(
        `[audio] gapless disarmed: ${reason}`,
      );
    }
    this.armed = null;
    const deck = this.standby;
    deck.unload();
    this.setGain(deck, 0);
    this.preloaded = null;
    // Reopen it later, not inside the tap that disarmed (opening blocks JS
    // and would delay the pause or seek itself).
    // Only if the track hasn't switched meanwhile (pause/play right at the
    // end): after a switch the controller prepares the new next itself.
    const playingDeck = this.current;
    const playingUrl = playingDeck.url;
    setTimeout(() => {
      if (
        !this.preloaded &&
        this.standby.state === 'empty' &&
        this.current === playingDeck &&
        playingDeck.url === playingUrl &&
        !this.fade &&
        !this.releasing
      ) {
        this.preload(armed.source);
      }
    }, 250);
  }

  get gaplessArmed(): boolean {
    return this.armed !== null;
  }

  preload(source: string) {
    if (this.preloaded === source) return;
    this.armed = null;
    // The standby is still fading out: the caller tries again later.
    if (this.fade || this.releasing) return;
    const deck = this.standby;
    deck.unload();
    this.setGain(deck, 0);
    deck.setRate(this.rate);
    deck.load(source);
    if (deck.state === 'ready') {
      this.preloaded = source;
    } else {
      playerLog(`[audio] preload failed: ${deck.error}`);
      deck.unload();
      this.preloaded = null;
    }
  }

  private dropPreload() {
    if (this.fade) return;
    this.armed = null;
    if (!this.preloaded && this.standby.state === 'empty') return;
    this.standby.unload();
    this.preloaded = null;
  }

  stop() {
    this.endFade(0);
    this.finishRelease();
    this.dropPreload();
    this.current.unload();
    this.endedEmitted = false;
    this.emit('change');
  }

  play() {
    const deck = this.current;
    if (deck.state === 'ended') this.endedEmitted = false;
    deck.play();
    // A paused transition goes on from where it stopped.
    if (this.fade?.outgoing.state === 'paused') this.fade.outgoing.play();
  }

  pause() {
    this.current.pause();
    this.fade?.outgoing.pause();
    this.disarmGapless('pause');
  }

  seek(seconds: number) {
    this.endFade();
    const deck = this.current;
    if (seconds < deck.duration - 0.5) this.endedEmitted = false;
    deck.seek(seconds);
    this.disarmGapless('seek');
  }

  setRate(rate: number) {
    if (rate !== this.rate) this.disarmGapless('rate');
    this.rate = rate;
    this.decks.forEach((d) => d.setRate(rate));
  }

  /** Dev (phase 7b engine check): time-stretch the active deck with pitch kept. */
  debugStretch(rate: number) {
    this.disarmGapless('rate');
    this.current.setRate(rate, true);
  }

  setVolume(volume: number) {
    this.master.gain.value = Math.min(1, Math.max(0, volume));
  }

  snapshot(): EngineSnapshot {
    const d = this.current;
    return {
      state: STATE[d.state],
      source: d.state === 'empty' ? null : d.url,
      position: d.position,
      duration: d.duration,
      buffering: d.buffering,
      error: d.error,
    };
  }

  on(event: EngineEvent, listener: () => void): () => void {
    this.listeners[event].add(listener);
    return () => {
      this.listeners[event].delete(listener);
    };
  }

  private emit(event: EngineEvent) {
    this.listeners[event].forEach((l) => l());
  }
}

let engine: RNAudioEngine | null = null;

/** One engine (one AudioContext) for the app's lifetime. */
export function getAudioEngine(): RNAudioEngine {
  if (!engine) engine = new RNAudioEngine();
  return engine;
}
