import {
  blendCurves,
  blendFilters,
  levelCurves,
  plainCurves,
  syncNudge,
  SYNC_SMOOTH,
  TEMPO_TICK_MS,
  outgoingRate,
  syncedPosition,
  TAIL_REVERB_MIX,
  wallTime,
  type Lane,
} from '../player/automix';
import { equalPowerCurves } from '../player/transitions';
import { BASS_KILL_HZ, BASS_REST_HZ } from './DeckTone';
import type { GraphAnalyser, GraphContext, GraphConvolver, GraphFilter, GraphGain, GraphNode } from './graph';
import type {
  AudioEngine,
  AutoMixSchedule,
  DeckState,
  EngineDeck,
  EngineEvent,
  EngineSnapshot,
  EngineState,
  LoadOptions,
  OutgoingSnapshot,
} from './types';

/** A cut: the old track ramps to silence over this (a hard stop clicks). */
const CUT_RAMP_SEC = 0.03;
/** Ending a transition early (seek, new load, stop): ramp instead of a click. */
const END_RAMP_SEC = 0.15;
/**
 * The equal-power curves as linear segments: in 1.0.2 cancelAndHoldAtTime
 * truncates a running ramp but not a setValueCurveAtTime curve, and ending a
 * fade early (seek, skip) must be able to cut it.
 */
const { fadeOut: FADE_OUT, fadeIn: FADE_IN } = equalPowerCurves(33);
/** Follow crossfade (instrumental swap): equal gain, and lead time for the scheduled start. */
const LINEAR_OUT = [1, 0] as const;
const LINEAR_IN = [0, 1] as const;
const FOLLOW_LEAD_SEC = 0.05;
/** AutoMix: the armed start must leave time for the seek to land (remote Range request). */
const AUTOMIX_MIN_LEAD_SEC = 0.5;
/** AutoMix bass swap: a bass cut moves over this, centred on its downbeat (short: it's the hit). */
const BASS_SWAP_SEC = 0.04;
/** AutoMix tail reverb: the high-pass in front of it. */
const TAIL_REVERB_HIGHPASS_HZ = 300;
/** The reverb of a gone track rings on this long, then fades (time constant): the room alone rings for 4 s. */
const TAIL_RING_SEC = 0.6;
const TAIL_FADE_TAU_SEC = 0.9;
/** Beats further apart than this aren't drift but a seek that hasn't landed: no correction. */
const SYNC_LOST_SEC = 0.4;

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

/** The stage between the decks and the master gain (EQ, normalization, reverb, analyser). */
export interface EngineEffects {
  /** Whether anything plays. */
  setRunning(running: boolean): void;
}

export interface EnginePlatform<Ctx extends GraphContext, Deck extends EngineDeck, Fx extends EngineEffects> {
  ctx: Ctx;
  createDeck(name: string, destination: GraphNode, onChange: () => void, tailBus: GraphNode): Deck;
  createEffects(input: GraphNode, output: GraphNode): Fx;
  /** The decoded impulse response of the AutoMix tail reverb (medium-room.wav). */
  loadTailIR(): Promise<{ readonly duration: number } | null>;
  /** Suspend the context this long after the last deck stops, for a deck that ramps down first. */
  suspendDelayMs?: number;
}

/**
 * The AudioEngine over a platform's decks (mobile/SPIKE.md: decision of phase 0).
 *
 *   deck A ─ gain A ─┐
 *                    ├─ fxInput ─ effects ─ master ─ destination
 *   deck B ─ gain B ─┘
 *
 * One deck plays; the other is the standby that preload() opens ahead of time.
 * Remote sources open in the background (Deck): load() returns at once, the old
 * track goes silent at once, and the new one sounds as soon as it is open.
 * `effects` (the platform's): EQ, normalization, reverb, analyser. A crossfade
 * (phase 7a) makes the standby the active deck at once and runs equal-power
 * curves on both deck gains; the old deck becomes `fade.outgoing` until the
 * curves end on the audio clock (which stops while the context is suspended,
 * so a paused transition resumes where it was).
 */
export class DualDeckEngine<
  Ctx extends GraphContext,
  Deck extends EngineDeck,
  Fx extends EngineEffects,
> implements AudioEngine {
  readonly ctx: Ctx;
  readonly fxInput: GraphGain;
  readonly master: GraphGain;
  readonly effects: Fx;
  private readonly suspendDelayMs: number;
  private readonly decks: [Deck, Deck];
  /**
   * AutoMix tail reverb (not the user's reverb effect): decks' `tailSend` →
   * tailIn → high-pass (no low-end wash under the next drop) → convolver
   * (medium room) → tailWet (TAIL_REVERB_MIX) → fxInput. The convolver is
   * the costly node: wired only around a blend.
   */
  private readonly tailIn: GraphGain;
  private readonly tailHp: GraphFilter;
  private readonly tailConvolver: GraphConvolver;
  private readonly tailWet: GraphGain;
  private tailIR: { readonly duration: number } | null = null;
  private tailWired = false;
  private tailUnwire: ReturnType<typeof setTimeout> | null = null;
  private active = 0;
  private rate = 1;
  /** Open on the standby deck, ready to take over. */
  private preloaded: string | null = null;
  /** Still opening on the standby deck. */
  private preloading: string | null = null;
  /** Instrumental swap: crossfade to it in sync once it is open on the standby. */
  private pendingFollow: { source: string; seconds: number } | null = null;
  /**
   * The preloaded deck scheduled to start on the audio clock: where the current
   * one ends (gapless), or at its exit point as an AutoMix blend (`mix`).
   */
  private armed: { source: string; when: number; mix?: AutoMixSchedule; endsAt?: number } | null = null;
  /** AutoMix: moves both decks' tempos through a blend and keeps their beats together. */
  private tempo: ReturnType<typeof setInterval> | null = null;
  /** Dev checks: the beats' distance (seconds, smoothed; > 0: the incoming deck is late). */
  syncError = 0;
  private rateReturn: { deck: Deck; from: number; t0: number; timer: ReturnType<typeof setInterval> } | null =
    null;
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
    preloadFailed: new Set(),
    followFailed: new Set(),
  };

  constructor(platform: EnginePlatform<Ctx, Deck, Fx>) {
    this.ctx = platform.ctx;
    this.suspendDelayMs = platform.suspendDelayMs ?? 0;
    this.fxInput = this.ctx.createGain();
    this.master = this.ctx.createGain();
    this.effects = platform.createEffects(this.fxInput, this.master);
    this.master.connect(this.ctx.destination);
    this.tailIn = this.ctx.createGain();
    this.tailHp = this.ctx.createBiquadFilter();
    this.tailHp.type = 'highpass';
    this.tailHp.frequency.value = TAIL_REVERB_HIGHPASS_HZ;
    this.tailConvolver = this.ctx.createConvolver();
    this.tailWet = this.ctx.createGain();
    this.tailWet.gain.value = TAIL_REVERB_MIX;
    this.tailIn.connect(this.tailHp);
    this.tailWet.connect(this.fxInput);
    this.decks = [
      platform.createDeck('A', this.fxInput, () => this.onDeckChange(0), this.tailIn),
      platform.createDeck('B', this.fxInput, () => this.onDeckChange(1), this.tailIn),
    ];
    platform
      .loadTailIR()
      .then((buffer) => {
        if (!buffer) throw new Error('empty buffer');
        this.tailIR = buffer;
        this.tailConvolver.buffer = buffer;
      })
      .catch((e: unknown) => playerLog(`[audio] tail reverb IR failed: ${String(e)}`));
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

  /**
   * The speed setting on a deck. At 1 decks keep the pitch (time-stretch, needed for
   * AutoMix's tempo changes; passthrough at exactly 1), at other speeds they
   * resample like the web. `stretch`: AutoMix's tempo factor (setting at 1 only).
   */
  private applyRate(deck: Deck, stretch = 1) {
    if (this.rate === 1) deck.setRate(stretch, true);
    else deck.setRate(this.rate, false);
  }

  get clock(): number {
    return this.ctx.currentTime;
  }

  /** Also while an old deck still ramps down or an instrumental swap waits: the standby isn't free yet. */
  get transitioning(): boolean {
    return this.fade !== null || this.releasing !== null || this.pendingFollow !== null;
  }

  outgoing(): OutgoingSnapshot | null {
    const d = this.fade?.outgoing;
    if (!d || d.state === 'empty') return null;
    return { source: d.url, position: d.position, duration: d.duration };
  }

  private tap: GraphAnalyser | null = null;

  /**
   * Dev checks: the last `fftSize` samples of the engine's output (after the
   * effects), to find clicks and dropouts around a switch. Created on first use.
   */
  debugOutputTap(): GraphAnalyser {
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

  /** Dev checks: deck gains and bass cuts (Hz: BASS_REST_HZ open, BASS_KILL_HZ cut) as the audio thread has them now. */
  debugGains(): {
    incoming: number;
    outgoing: number | null;
    fadeLeft: number | null;
    incomingBass: number;
    outgoingBass: number | null;
    incomingRate: number;
  } {
    return {
      incoming: this.current.gain.gain.value,
      outgoing: this.fade ? this.fade.outgoing.gain.gain.value : null,
      fadeLeft: this.fade ? this.fade.endsAt - this.ctx.currentTime : null,
      incomingBass: this.current.bassCut[0].frequency.value,
      outgoingBass: this.fade ? this.fade.outgoing.bassCut[0].frequency.value : null,
      incomingRate: this.current.playbackRate,
    };
  }

  /** Dev checks: the standby deck while an AutoMix blend is armed (gain, bass, position). */
  debugStandby(): { state: DeckState; gain: number; bass: number; position: number; rate: number } {
    const d = this.standby;
    return { state: d.state, gain: d.gain.gain.value, bass: d.bassCut[0].frequency.value, position: d.position, rate: d.playbackRate };
  }

  /** Dev checks: what each deck's fader, EQ, filters, reverb send and tempo are at. */
  debugBlend() {
    const of = (d: Deck) => ({
      gain: d.gain.gain.value,
      bass: d.bassCut[0].frequency.value,
      mid: d.mid.gain.value,
      high: d.high.gain.value,
      highpass: d.highpass.frequency.value,
      lowpass: d.lowpass.frequency.value,
      send: d.tailSend.gain.value,
      rate: d.playbackRate,
    });
    return { incoming: of(this.current), outgoing: this.fade ? of(this.fade.outgoing) : null };
  }

  private tailTap: GraphAnalyser | null = null;

  /** Dev checks: peak of the tail reverb's output over the last ~46 ms (first call connects the tap). */
  debugReverbPeak(): number {
    if (!this.tailTap) {
      this.tailTap = this.ctx.createAnalyser();
      this.tailTap.fftSize = 2048;
      const sink = this.ctx.createGain();
      sink.gain.value = 0;
      this.tailWet.connect(this.tailTap);
      this.tailTap.connect(sink);
      sink.connect(this.ctx.destination);
    }
    const buf = new Float32Array(this.tailTap.fftSize);
    this.tailTap.getFloatTimeDomainData(buf);
    return buf.reduce((m, x) => Math.max(m, Math.abs(x)), 0);
  }

  /**
   * End the running transition: the incoming deck at full level, the outgoing
   * one silenced (over `rampSec`) and dropped. `returnSec`: the incoming one
   * drifts back to its own tempo over this (a finished AutoMix blend).
   */
  private endFade(rampSec = END_RAMP_SEC, returnSec = 0) {
    const fade = this.fade;
    if (!fade) return;
    clearInterval(fade.timer);
    this.fade = null;
    const { outgoing } = fade;
    this.setGain(this.current, 1, rampSec);
    this.current.resetTone();
    this.cancelTempo();
    this.glideRate(1, returnSec);
    if (rampSec > 0 && outgoing.state === 'playing') {
      this.release(outgoing, rampSec);
    } else {
      this.setGain(outgoing, 0);
      outgoing.unload();
    }
  }

  /** Ramp a deck to silence, then drop it. Until then nothing may reuse it (preload, arm, fade). */
  private release(deck: Deck, rampSec: number) {
    this.setGain(deck, 0, rampSec);
    // Cut short (a skip, a seek): nothing more into the reverb.
    deck.closeTail();
    this.releasing = {
      deck,
      timer: setTimeout(() => {
        this.releasing = null;
        if (deck === this.current) return;
        deck.unload();
        this.updateRunning();
      }, rampSec * 1000 + 50),
    };
  }

  /** The standby deck has `source` open. */
  private standbyReady(source: string): boolean {
    const d = this.standby;
    return this.preloaded === source && d.url === source && (d.state === 'ready' || d.state === 'paused');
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
   * Crossfade from the playing deck to `source`, open on the standby deck.
   * False when it isn't open; the caller then cuts.
   */
  private crossfadeTo(
    source: string,
    seconds: number,
    startAt: number,
    autoplay: boolean,
    follow = false,
  ): boolean {
    if (!this.standbyReady(source)) return false;
    const incoming = this.standby;
    const outgoing = this.current;
    // Never longer than what the old track has left (a late open, a late
    // playNext): it would end mid-curve and cut off instead of fading out.
    const left = outgoing.duration > 0
      ? (outgoing.duration - outgoing.position) / (outgoing.playbackRate > 0 ? outgoing.playbackRate : 1)
      : Infinity;
    seconds = Math.max(0.05, Math.min(seconds, left));
    this.active = 1 - this.active;
    this.preloaded = null;
    this.endedEmitted = false;
    this.applyRate(incoming);
    // Follow: the incoming deck starts at t0 from where the outgoing one is then.
    // (A stream's seek is a Range request: it needs the AutoMix lead to land.)
    const lead = follow ? (/^https?:/.test(source) ? AUTOMIX_MIN_LEAD_SEC : FOLLOW_LEAD_SEC) : 0.02;
    const t0 = this.ctx.currentTime + lead;
    if (follow) {
      const rate = outgoing.playbackRate > 0 ? outgoing.playbackRate : 1;
      incoming.seek(outgoing.position + (t0 - this.ctx.currentTime) * rate);
    } else if (startAt > 0) {
      incoming.seek(startAt);
    }

    try {
      for (const [deck, curve] of [
        [outgoing, follow ? LINEAR_OUT : FADE_OUT],
        [incoming, follow ? LINEAR_IN : FADE_IN],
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
      if (autoplay) incoming.play(follow ? t0 : undefined);
      this.emit('change');
      return true;
    }
    if (autoplay) incoming.play(follow ? t0 : undefined);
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

  /** Suspend the context when nothing plays. */
  private updateRunning() {
    // iOS decides "playing" for Control Center by whether the app outputs
    // audio: a running context rendering silence keeps it at "playing" and the
    // next tap there sends pause again. Suspend when nothing plays; Deck.play
    // resumes the context.
    // A deck about to play counts: with the context suspended iOS would freeze
    // the app in the background before a slow track opens.
    const playing = this.decks.some((d) => d.state === 'playing' || d.starting);
    this.effects.setRunning(playing);
    if (this.ctx.state !== 'running' || playing || this.keepAlive) return;
    if (!this.suspendDelayMs) {
      void this.ctx.suspend().catch(() => {});
      return;
    }
    setTimeout(() => {
      if (this.keepAlive || this.decks.some((d) => d.state === 'playing' || d.starting)) return;
      void this.ctx.suspend().catch(() => {});
    }, this.suspendDelayMs);
  }

  private keepAlive = false;

  setKeepAlive(on: boolean) {
    this.keepAlive = on;
    if (on) void this.ctx.resume().catch(() => {});
    else this.updateRunning();
  }

  private onDeckChange(index: number) {
    this.updateRunning();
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
    if (index !== this.active) {
      this.onStandbyChange();
      return;
    }
    if (this.current.state === 'ended' && !this.endedEmitted) {
      this.endedEmitted = true;
      this.emit('ended');
    }
    this.emit('change');
  }

  /** A source opening on the standby deck is open now, or failed. */
  private onStandbyChange() {
    const source = this.preloading;
    const deck = this.standby;
    if (!source || deck.url !== source || deck.state === 'loading') return;
    this.preloading = null;
    const follow = this.pendingFollow?.source === source ? this.pendingFollow : null;
    if (follow) this.pendingFollow = null;
    if (deck.state !== 'ready') {
      playerLog(`[audio] ${follow ? 'swap' : 'preload'} failed: ${deck.error}`);
      deck.unload();
      this.emit(follow ? 'followFailed' : 'preloadFailed');
      return;
    }
    this.preloaded = source;
    if (!follow) return;
    const cur = this.current;
    if (cur.state === 'playing') this.crossfadeTo(source, follow.seconds, 0, true, true);
    else this.cutTo(source, cur.position, cur.starting);
  }

  /** Instrumental swap: keep playing while `source` opens, then crossfade in sync. */
  private followTo(source: string, seconds: number) {
    this.endFade(0);
    this.finishRelease();
    if (this.standbyReady(source)) {
      this.crossfadeTo(source, seconds, 0, true, true);
      return;
    }
    this.pendingFollow = { source, seconds };
    if (this.preloading === source) return;
    this.dropPreload();
    this.openStandby(source);
  }

  private openStandby(source: string) {
    const deck = this.standby;
    this.setGain(deck, 0);
    this.applyRate(deck);
    this.preloading = source;
    deck.load(source);
  }

  /**
   * The other deck takes over now: the old track goes silent at once, the new
   * one plays right away when it is open (preloaded), else as soon as it is.
   */
  private cutTo(source: string, startAt: number, autoplay: boolean): boolean {
    this.endFade(0);
    this.finishRelease();
    const previous = this.current;
    const next = this.standby;
    const usable =
      this.standbyReady(source) ||
      (this.preloading === source && next.url === source && next.state === 'loading');
    if (!usable) this.dropPreload();
    this.preloaded = null;
    this.preloading = null;
    this.active = 1 - this.active;
    if (previous.state === 'playing') {
      this.release(previous, CUT_RAMP_SEC);
    } else {
      this.setGain(previous, 0);
      previous.unload();
    }
    this.setGain(next, 1);
    this.applyRate(next);
    this.lastSwitch = { armed: false, incomingPos: 0 };
    if (!usable) next.load(source);
    if (next.state === 'error') return false;
    if (startAt > 0) next.seek(startAt);
    if (autoplay) next.play();
    else next.pause();
    this.emit('change');
    return true;
  }

  load(
    source: string,
    { startAt = 0, autoplay = false, transition = { kind: 'cut' }, follow = false }: LoadOptions = {},
  ): boolean {
    this.endedEmitted = false;
    this.stopRateReturn();
    this.pendingFollow = null;
    if (this.armed?.mix && transition.kind !== 'automix' && this.ctx.currentTime < this.armed.when - 0.05) {
      // A skip before the blend begins: skip now, not at the exit point.
      this.disarmGapless('load before the blend');
    }
    if (this.armed) {
      const mix = this.armed.mix;
      if (mix && this.armed.source === source && this.standby.url === source && this.standby.state === 'playing') {
        // The blend runs already (or starts at `when`): the incoming deck becomes the current one.
        const incoming = this.standby;
        const outgoing = this.current;
        const endsAt = this.armed.endsAt ?? this.armed.when + mix.length / (outgoing.playbackRate || 1);
        this.armed = null;
        this.preloaded = null;
        this.active = 1 - this.active;
        this.lastSwitch = { armed: true, incomingPos: incoming.position };
        const timer = setInterval(() => {
          if (this.fade?.outgoing !== outgoing) return;
          const done =
            this.ctx.currentTime >= endsAt ||
            outgoing.state === 'ended' ||
            outgoing.state === 'error' ||
            outgoing.state === 'empty';
          if (done) this.endFade(0, mix.returnSec);
        }, 200);
        this.fade = { outgoing, endsAt, timer };
        if (!autoplay) this.pause();
        this.emit('change');
        return true;
      }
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
    // An automix load without an armed blend (it was undone): a short crossfade.
    const fadeSec =
      transition.kind === 'crossfade' ? transition.duration : transition.kind === 'automix' ? 2 : 0;
    if (fadeSec > 0 && this.current.state === 'playing' && this.current.url !== source) {
      if (follow) {
        this.followTo(source, fadeSec);
        return true;
      }
      if (this.crossfadeTo(source, fadeSec, startAt, autoplay)) return true;
    }
    return this.cutTo(source, startAt, autoplay);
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
    const left = (cur.duration - cur.position) / (cur.playbackRate > 0 ? cur.playbackRate : 1);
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
    (globalThis as { __moodifyPlayerLog?: (l: string) => void }).__moodifyPlayerLog?.(
      `[audio] gapless disarmed: ${reason}`,
    );
    this.armed = null;
    if (armed.mix) this.cancelTempo();
    const deck = this.standby;
    this.preloading = null;
    deck.unload();
    this.setGain(deck, 0);
    this.preloaded = null;
    if (armed.mix) {
      // The current track's scheduled fade-out, filters and tempo go too.
      this.setGain(this.current, 1);
      this.current.resetTone();
      this.applyRate(this.current);
    }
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
    return this.armed !== null && !this.armed.mix;
  }

  get automixArmed(): { source: string; when: number } | null {
    return this.armed?.mix ? { source: this.armed.source, when: this.armed.when } : null;
  }

  armAutoMix(source: string, mix: AutoMixSchedule): number | null {
    if (this.armed?.mix && this.armed.source === source) return this.armed.when;
    const cur = this.current;
    const next = this.standby;
    if (
      this.armed ||
      this.fade ||
      this.releasing ||
      this.rateReturn ||
      this.rate !== 1 ||
      this.preloaded !== source ||
      next.url !== source ||
      (next.state !== 'ready' && next.state !== 'paused') ||
      cur.state !== 'playing' ||
      cur.buffering ||
      !(cur.duration > 0)
    ) {
      return null;
    }
    // Context time and position read as close together as JS allows.
    const c0 = this.ctx.currentTime;
    const p0 = cur.position;
    const c1 = this.ctx.currentTime;
    const lead = mix.exitAt - p0;
    if (lead < AUTOMIX_MIN_LEAD_SEC) return null;
    const when = (c0 + c1) / 2 + lead;
    // The plan counts in the current track's media seconds; its tempo moves
    // towards the next one's during the blend.
    const wall = (media: number) => wallTime(mix, media);
    const swap = wall(mix.swapAt);
    const length = wall(mix.length);

    if (cur.playbackRate !== 1) cur.setRate(1, true);
    next.setRate(mix.rate, true);
    next.seek(mix.inFrom);
    const fx = blendFilters(mix.fadeIn, mix.fadeOut, length, swap, mix.clash);
    const plain =
      mix.fadeOut === 'cut' || mix.fadeOut === 'quick' ? mix.fadeOut : mix.fadeOut === 'overlapLow' || mix.fadeOut === 'overlapHigh' ? 'overlap' : null;
    const curves = plain ? plainCurves(plain, length, swap) : blendCurves(
      length,
      swap,
      16,
      mix.inLevel,
      wall(Math.min(mix.bassAt, mix.swapAt)),
      mix.tailLevel,
    );
    // A cut isn't levelled: B hits at full, A's ring is already quiet.
    const { incoming, outgoing } = plain === 'cut' ? curves : levelCurves(curves, fx, {
      length,
      bassIn: wall(Math.min(mix.bassAt, mix.swapAt)),
      bassOut: wall(Math.min(mix.outBassAt, mix.swapAt)),
      reverbFrom: wall(mix.reverbFrom),
      reverbLevel: mix.reverbLevel,
    });
    // Each lane moves one fixed filter / EQ band; the others stay flat. On A
    // nothing changes until `when` (no filter type ever changes on a deck).
    const schedule = (deck: Deck, lanes: Lane[]) => {
      for (const lane of lanes) {
        const param =
          lane.param === 'highpass'
            ? deck.highpass.frequency
            : lane.param === 'lowpass'
              ? deck.lowpass.frequency
              : lane.param === 'mid'
                ? deck.mid.gain
                : deck.high.gain;
        const exp = lane.param === 'highpass' || lane.param === 'lowpass';
        if (deck === next) param.cancelScheduledValues(0);
        else param.cancelAndHoldAtTime(c1);
        // The incoming deck takes its start values now (it's silent until `when`).
        if (deck === next) param.setValueAtTime(lane.points[0][1], c1);
        param.setValueAtTime(lane.points[0][1], when + lane.points[0][0]);
        for (const [t, v] of lane.points.slice(1)) {
          if (exp) param.exponentialRampToValueAtTime(v, when + t);
          else param.linearRampToValueAtTime(v, when + t);
        }
      }
    };
    try {
      const gi = next.gain.gain;
      gi.cancelScheduledValues(0);
      gi.setValueAtTime(0, c1);
      gi.setValueAtTime(incoming[0][1], when);
      for (const [t, g] of incoming.slice(1)) gi.linearRampToValueAtTime(g, when + t * length);
      const go = cur.gain.gain;
      go.cancelAndHoldAtTime(c1);
      go.setValueAtTime(1, when);
      for (const [t, g] of outgoing.slice(1)) go.linearRampToValueAtTime(g, when + t * length);
      // Basses, on downbeats: A's goes with the tempo ramp or before the drop, B's comes in by the drop.
      // Through the high-pass pair (bassCut), not a shelf: no bass overtones
      // under the other track's bass line.
      const inBass = when + wall(Math.min(mix.bassAt, mix.swapAt));
      for (const f of next.bassCut) {
        const p = f.frequency;
        p.cancelScheduledValues(0);
        p.setValueAtTime(BASS_KILL_HZ, c1);
        p.setValueAtTime(BASS_KILL_HZ, inBass - BASS_SWAP_SEC / 2);
        p.exponentialRampToValueAtTime(BASS_REST_HZ, inBass + BASS_SWAP_SEC / 2);
      }
      const outBass = when + wall(Math.min(mix.outBassAt, mix.swapAt));
      for (const f of cur.bassCut) {
        const p = f.frequency;
        p.cancelAndHoldAtTime(c1);
        p.setValueAtTime(BASS_REST_HZ, outBass - BASS_SWAP_SEC / 2);
        p.exponentialRampToValueAtTime(BASS_KILL_HZ, outBass + BASS_SWAP_SEC / 2);
      }
      // EQ / filters: A leaves through its band, B opens on the drop.
      schedule(next, fx.incoming);
      schedule(cur, fx.outgoing);
      // Reverb: A goes into it (before its fader) over the last bar it's
      // heard, then what's in it rings on over B and fades.
      if (mix.reverbLevel > 0 && this.wireTail(when + length)) {
        const t0 = when + Math.min(wall(mix.reverbFrom), length - 0.1);
        const send = cur.tailSend.gain;
        send.cancelScheduledValues(0);
        send.setValueAtTime(0, c1);
        send.setValueAtTime(0, t0);
        send.linearRampToValueAtTime(mix.reverbLevel, t0 + (when + length - t0) * 0.6);
        send.setValueAtTime(mix.reverbLevel, when + length);
        send.linearRampToValueAtTime(0, when + length + 0.05);
        const wet = this.tailWet.gain;
        wet.cancelScheduledValues(0);
        wet.setValueAtTime(TAIL_REVERB_MIX, c1);
        wet.setTargetAtTime(0, when + length + TAIL_RING_SEC, TAIL_FADE_TAU_SEC);
      }
    } catch (e) {
      playerLog(`[audio] automix automation failed: ${String(e)}`);
      this.setGain(cur, 1);
      cur.resetTone();
      this.setGain(next, 0);
      this.applyRate(next);
      return null;
    }
    next.play(when);
    this.driveTempo(next, cur, when, swap, mix);
    this.armed = { source, when, mix, endsAt: when + length };
    playerLog(
      `[audio] automix armed in ${lead.toFixed(2)}s: from ${mix.inFrom.toFixed(2)}s at ×${mix.rate.toFixed(4)}, ` +
        `${length.toFixed(1)}s, out ${mix.fadeOut} / in ${mix.fadeIn}, bass out +${wall(mix.outBassAt).toFixed(1)}s / in +${wall(mix.bassAt).toFixed(1)}s, ` +
        `drop at +${swap.toFixed(1)}s, then A ×${mix.tailRate.toFixed(4)} / B ×${mix.meetRate.toFixed(4)}, back over ${mix.returnSec.toFixed(0)}s${mix.clash ? ', keys clash' : ''}`,
    );
    return when;
  }

  /**
   * Connects the tail reverb's convolver until its tail has rung out after
   * `until` (context time); false while the impulse response isn't loaded.
   */
  private wireTail(until: number): boolean {
    if (!this.tailIR) return false;
    if (!this.tailWired) {
      this.tailHp.connect(this.tailConvolver);
      this.tailConvolver.connect(this.tailWet);
      this.tailWired = true;
    }
    if (this.tailUnwire) clearTimeout(this.tailUnwire);
    const ms = (until - this.ctx.currentTime + this.tailIR.duration + 0.5) * 1000;
    this.tailUnwire = setTimeout(() => {
      this.tailUnwire = null;
      if (!this.tailWired) return;
      this.tailWired = false;
      try {
        this.tailHp.disconnect(this.tailConvolver);
        this.tailConvolver.disconnect();
      } catch (e) {
        playerLog(`[audio] tail reverb unwire failed: ${String(e)}`);
      }
    }, Math.max(0, ms));
    return true;
  }

  /**
   * Tempo of both decks through a beat-matched blend: they start at the
   * outgoing track's, move together to one between the two and reach it on the
   * drop (outgoingRate; the incoming one returns to its own after the blend, endFade); the follower (the incoming deck before the drop, the
   * outgoing one's tail after it) is nudged to keep the beats on the plan's
   * bar map. Everything follows the audio clock, so a pause holds it.
   */
  private driveTempo(incoming: Deck, outgoing: Deck, when: number, swap: number, mix: AutoMixSchedule) {
    this.cancelTempo();
    this.syncError = 0;
    if (!mix.beatmatch) return;
    const set = (deck: Deck, rate: number) => {
      if (Math.abs(deck.playbackRate - rate) > 1e-5) deck.setRate(rate, true);
    };
    let nudge = { total: 0, incoming: 0 };
    let lastT = 0;
    let measured = 0;
    this.tempo = setInterval(() => {
      if (incoming.state === 'empty' || incoming.state === 'error') {
        this.cancelTempo();
        return;
      }
      const t = this.ctx.currentTime - when;
      if (t < 0 || this.ctx.state !== 'running') return;
      const dropped = t >= swap;
      if (outgoing.state !== 'playing') {
        // Gone before the blend's end: the incoming track at its own tempo.
        if (dropped) {
          set(incoming, mix.meetRate);
          this.cancelTempo();
        }
        return;
      }
      // From half a second in: the incoming deck's seek and start have settled.
      if (t > 0.5 && mix.sync.length > 1 && incoming.state === 'playing') {
        const error = syncedPosition(mix.sync, outgoing.position) - incoming.position;
        if (Math.abs(error) < SYNC_LOST_SEC) {
          this.syncError = measured++ ? this.syncError + (error - this.syncError) * SYNC_SMOOTH : error;
        }
      }
      // A late tick may not turn the slide into a step.
      nudge = syncNudge(nudge, measured ? this.syncError : 0, dropped, Math.min(t - lastT, (2 * TEMPO_TICK_MS) / 1000));
      lastT = t;
      const rate = outgoingRate(mix, t);
      if (dropped) {
        set(incoming, mix.meetRate * (1 + nudge.incoming));
        set(outgoing, rate * (1 - (nudge.total - nudge.incoming)));
      } else {
        set(outgoing, rate);
        set(incoming, rate * mix.rate * (1 + nudge.incoming));
      }
    }, TEMPO_TICK_MS);
  }

  private cancelTempo() {
    if (this.tempo) clearInterval(this.tempo);
    this.tempo = null;
  }

  /**
   * AutoMix: glide the current deck's tempo (pitch kept) to `target` over
   * `sec` of context time (a pause holds it). The outgoing track takes on the
   * next one's tempo before the blend, so the next one plays at its own.
   */
  glideRate(target: number, sec: number) {
    this.stopRateReturn();
    const deck = this.current;
    const from = deck.playbackRate;
    if (this.rate !== 1 || Math.abs(from - target) < 1e-6) return;
    if (sec <= 0.06) {
      deck.setRate(target, true);
      return;
    }
    const t0 = this.ctx.currentTime;
    const span = sec;
    const timer = setInterval(() => {
      if (deck !== this.current || deck.state === 'empty') {
        this.stopRateReturn();
        return;
      }
      const x = Math.min(1, (this.ctx.currentTime - t0) / span);
      const eased = x * x * (3 - 2 * x);
      deck.setRate(from + (target - from) * eased, true);
      if (x >= 1) this.stopRateReturn();
    }, 50);
    this.rateReturn = { deck, from, t0, timer };
  }

  /** The current deck's tempo factor, and whether a glide is still running. */
  get currentRate(): { rate: number; gliding: boolean } {
    return { rate: this.current.playbackRate, gliding: this.rateReturn !== null };
  }

  private stopRateReturn() {
    if (!this.rateReturn) return;
    clearInterval(this.rateReturn.timer);
    this.rateReturn = null;
  }

  preload(source: string): boolean {
    if (this.preloaded === source || this.preloading === source) return true;
    // The standby is still in use: the caller tries again later.
    if (this.transitioning) return false;
    if (this.armed?.mix) this.disarmGapless('preload of another source');
    this.armed = null;
    this.preloaded = null;
    this.openStandby(source);
    return true;
  }

  get bufferedAhead(): number {
    return this.current.bufferedAhead;
  }

  private dropPreload() {
    if (this.fade) return;
    this.preloading = null;
    if (this.armed?.mix) {
      this.cancelTempo();
      this.setGain(this.current, 1);
      this.current.resetTone();
      this.applyRate(this.current);
    }
    this.armed = null;
    if (!this.preloaded && this.standby.state === 'empty') return;
    this.standby.unload();
    this.preloaded = null;
  }

  stop() {
    this.pendingFollow = null;
    this.stopRateReturn();
    this.cancelTempo();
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
    if (rate !== this.rate) {
      this.disarmGapless('rate');
      this.stopRateReturn();
      if (this.fade) this.endFade();
    }
    this.rate = rate;
    this.decks.forEach((d) => this.applyRate(d));
  }

  /** Dev checks: the active deck. */
  debugDeck(): Deck {
    return this.current;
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
