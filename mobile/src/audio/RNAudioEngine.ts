import { AnalyserNode, AudioBuffer, AudioContext, BiquadFilterNode, ConvolverNode, GainNode } from 'react-native-audio-api';
import { blendCurves, blendFilters, FILTER_OUT_LEVEL, stretchLead, TAIL_REVERB_MIX, type Lane } from '@/player/automix';
import { equalPowerCurves } from '@/player/transitions';
import { BASS_KILL_HZ, BASS_REST_HZ, Deck, type DeckState } from './Deck';
import { AudioEffects } from './effects';
import type {
  AudioEngine,
  AutoMixSchedule,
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
/** AutoMix bass swap: the shelves trade over this, centred on the drop's downbeat (short: it's the hit). */
const BASS_SWAP_SEC = 0.04;
/** AutoMix tail reverb: its impulse response, and the high-pass in front of it. */
const TAIL_IR = require('../../assets/ir/medium-room.wav');
const TAIL_REVERB_HIGHPASS_HZ = 300;
/** How often the AutoMix tempo snap checks the audio clock (the snap lands within this of the drop). */
const SNAP_POLL_MS = 10;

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
 * Remote sources open in the background (Deck): load() returns at once, the old
 * track goes silent at once, and the new one sounds as soon as it is open.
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
  /**
   * AutoMix tail reverb (not the user's reverb effect): decks' `tailSend` →
   * tailIn → high-pass (no low-end wash under the next drop) → convolver
   * (medium room) → tailWet (TAIL_REVERB_MIX) → fxInput. The convolver is
   * the costly node: wired only around a blend.
   */
  private readonly tailIn: GainNode;
  private readonly tailHp: BiquadFilterNode;
  private readonly tailConvolver: ConvolverNode;
  private readonly tailWet: GainNode;
  private tailIR: AudioBuffer | null = null;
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
  /** After an AutoMix blend: the incoming deck gliding back to rate 1. */
  /** AutoMix: the incoming deck snaps to its own tempo on the drop. */
  private snap: ReturnType<typeof setInterval> | null = null;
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

  constructor() {
    this.ctx = new AudioContext();
    this.fxInput = this.ctx.createGain();
    this.master = this.ctx.createGain();
    this.effects = new AudioEffects(this.ctx, this.fxInput, this.master);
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
      new Deck(this.ctx, 'A', this.fxInput, () => this.onDeckChange(0), this.tailIn),
      new Deck(this.ctx, 'B', this.fxInput, () => this.onDeckChange(1), this.tailIn),
    ];
    this.ctx
      .decodeAudioData(TAIL_IR)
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
   * The speed setting on a deck. At 1 decks keep the pitch (WSOLA, needed for
   * AutoMix's tempo changes; passthrough at exactly 1), at other speeds they
   * resample like the web. `stretch`: AutoMix's tempo factor (setting at 1 only).
   */
  private applyRate(deck: Deck, stretch = 1) {
    if (this.rate === 1) deck.setRate(stretch, true);
    else deck.setRate(this.rate, false);
  }

  /** Ramp a deck's bass shelf (cancelling a scheduled swap); flat also puts its sweep filter at rest. */
  private setTone(deck: Deck, db: number, rampSec = 0) {
    if (db === 0) deck.resetSweep();
    const param = deck.shelf.gain;
    const now = this.ctx.currentTime;
    try {
      param.cancelAndHoldAtTime(now);
      if (rampSec > 0) param.linearRampToValueAtTime(db, now + rampSec);
      else param.setValueAtTime(db, now);
    } catch {
      deck.resetTone();
    }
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
      incomingBass: this.current.shelf.gain.value,
      outgoingBass: this.fade ? this.fade.outgoing.shelf.gain.value : null,
      incomingRate: this.current.playbackRate,
    };
  }

  /** Dev checks: the standby deck while an AutoMix blend is armed (gain, bass, position). */
  debugStandby(): { state: DeckState; gain: number; bass: number; position: number; rate: number } {
    const d = this.standby;
    return { state: d.state, gain: d.gain.gain.value, bass: d.shelf.gain.value, position: d.position, rate: d.playbackRate };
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
    this.setTone(this.current, 0, rampSec);
    this.startRateReturn();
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
    if (this.ctx.state === 'running' && !playing) {
      void this.ctx.suspend().catch(() => {});
    }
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
          if (done) this.endFade(0);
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
    if (__DEV__) {
      (globalThis as { __moodifyPlayerLog?: (l: string) => void }).__moodifyPlayerLog?.(
        `[audio] gapless disarmed: ${reason}`,
      );
    }
    this.armed = null;
    if (armed.mix) this.cancelSnap();
    const deck = this.standby;
    this.preloading = null;
    deck.unload();
    this.setGain(deck, 0);
    this.preloaded = null;
    if (armed.mix) {
      // The current track's scheduled fade-out and bass cut go too.
      this.setGain(this.current, 1);
      this.setTone(this.current, 0);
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
    const rA = cur.playbackRate > 0 ? cur.playbackRate : 1;
    // Context time and position read as close together as JS allows.
    const c0 = this.ctx.currentTime;
    const p0 = cur.position;
    const c1 = this.ctx.currentTime;
    const lead = (mix.exitAt - p0) / rA;
    if (lead < AUTOMIX_MIN_LEAD_SEC) return null;
    const when = (c0 + c1) / 2 + lead;
    const swap = mix.swapAt / rA;
    // After the drop A keeps in step with B (back at its own tempo): A's tail
    // plays at rA / rate, so its media seconds last `rate / rA` times longer.
    const tailRate = mix.beatmatch ? rA / mix.rate : rA;
    const length = swap + (mix.length - mix.swapAt) / tailRate;

    next.setRate(mix.rate, true);
    next.seek(mix.inFrom);
    const { incoming, outgoing } = blendCurves(
      length,
      swap,
      16,
      mix.inLevel,
      mix.beatmatch ? 1 : FILTER_OUT_LEVEL,
      Math.min(mix.bassAt, mix.swapAt) / rA,
      mix.tailLevel,
      mix.preroll > 0 ? (mix.inDelay + mix.preroll) / rA : 0,
    );
    const fx = blendFilters(mix.fadeIn, mix.fadeOut, mix.beatmatch, length, swap);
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
      // Bass swap on a downbeat of the build (early, mid-way or the drop): B's bass comes in as A's goes.
      const bassAt = when + Math.min(mix.bassAt, mix.swapAt) / rA;
      const s0 = bassAt - BASS_SWAP_SEC / 2;
      const s1 = bassAt + BASS_SWAP_SEC / 2;
      // Through the high-pass pair (bassCut), not the shelf: a clean cut, no
      // bass overtones under the other track's bass line.
      for (const f of next.bassCut) {
        const p = f.frequency;
        p.cancelScheduledValues(0);
        if (fx.inBassCut) {
          p.setValueAtTime(BASS_KILL_HZ, c1);
          p.setValueAtTime(BASS_KILL_HZ, s0);
          p.exponentialRampToValueAtTime(BASS_REST_HZ, s1);
        } else {
          p.setValueAtTime(BASS_REST_HZ, c1);
        }
      }
      for (const f of cur.bassCut) {
        const p = f.frequency;
        p.cancelAndHoldAtTime(c1);
        if (fx.outBassCut) {
          p.setValueAtTime(BASS_REST_HZ, s0);
          p.exponentialRampToValueAtTime(BASS_KILL_HZ, s1);
        }
      }
      // EQ / filters: A leaves through its band, B opens on the drop.
      schedule(next, fx.incoming);
      schedule(cur, fx.outgoing);
      // Tail reverb: A goes into it from `reverbFrom` (rising to full by the
      // drop) until it's gone; what's in the reverb rings on over B.
      if (mix.reverbLevel > 0 && this.wireTail(when + length)) {
        const t0 = when + Math.min(mix.reverbFrom, mix.swapAt) / rA;
        const t1 = Math.max(t0 + 0.02, when + swap);
        const send = cur.tailSend.gain;
        send.cancelScheduledValues(0);
        send.setValueAtTime(0, c1);
        send.setValueAtTime(0, t0);
        send.linearRampToValueAtTime(mix.reverbLevel, t1);
        send.setValueAtTime(mix.reverbLevel, when + length);
        send.linearRampToValueAtTime(0, when + length + 0.05);
      }
    } catch (e) {
      playerLog(`[audio] automix automation failed: ${String(e)}`);
      this.setGain(cur, 1);
      this.setTone(cur, 0);
      this.setGain(next, 0);
      this.applyRate(next);
      return null;
    }
    // Stretched, the next deck's sound trails its position: start it that much earlier.
    next.play(when + mix.inDelay / rA - stretchLead(mix.rate, swap));
    this.scheduleSnap(next, when + swap, cur, tailRate);
    this.armed = { source, when, mix, endsAt: when + length };
    playerLog(
      `[audio] automix armed in ${lead.toFixed(2)}s: from ${mix.inFrom.toFixed(2)}s at ×${mix.rate.toFixed(4)}, ` +
        `${length.toFixed(1)}s, out ${mix.fadeOut} / in ${mix.fadeIn}, bass at +${(Math.min(mix.bassAt, mix.swapAt) / rA).toFixed(1)}s, drop at +${swap.toFixed(1)}s`,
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
   * A blend ended early (seek, skip, stop) with the incoming deck still
   * stretched: its own tempo at once. A slow glide back was audible: the
   * stretcher's 20 ms windows make low bass waver while a track plays alone
   * at a rate other than 1.
   */
  private startRateReturn() {
    this.cancelSnap();
    this.glideRate(1, 0);
  }

  /**
   * The incoming deck plays the build stretched to the outgoing tempo (heard
   * quiet and filtered under it), then takes its own tempo on the drop: the
   * drop changes the music anyway, and no track is stretched while heard
   * alone. The outgoing one's tail takes the incoming tempo then (under it).
   * Polls the audio clock, so a pause in between holds it.
   */
  private scheduleSnap(deck: Deck, at: number, outgoing: Deck, outgoingRate: number) {
    this.cancelSnap();
    if (Math.abs(deck.playbackRate - 1) < 1e-6) return;
    this.snap = setInterval(() => {
      if (deck.state === 'empty' || deck.state === 'error') {
        this.cancelSnap();
        return;
      }
      if (this.ctx.currentTime < at - SNAP_POLL_MS / 2000) return;
      this.cancelSnap();
      deck.setRate(1, true);
      // A's tail takes B's tempo: stretched, but quiet, filtered and under B.
      if (outgoing.state === 'playing' && Math.abs(outgoingRate - outgoing.playbackRate) > 1e-6) {
        outgoing.setRate(outgoingRate, true);
      }
    }, SNAP_POLL_MS);
  }

  private cancelSnap() {
    if (this.snap) clearInterval(this.snap);
    this.snap = null;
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
      this.setGain(this.current, 1);
      this.setTone(this.current, 0);
    }
    this.armed = null;
    if (!this.preloaded && this.standby.state === 'empty') return;
    this.standby.unload();
    this.preloaded = null;
  }

  stop() {
    this.pendingFollow = null;
    this.stopRateReturn();
    this.cancelSnap();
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

let engine: RNAudioEngine | null = null;

/** One engine (one AudioContext) for the app's lifetime. */
export function getAudioEngine(): RNAudioEngine {
  if (!engine) engine = new RNAudioEngine();
  return engine;
}
