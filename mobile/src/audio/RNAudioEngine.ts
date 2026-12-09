import { AudioContext, GainNode } from 'react-native-audio-api';
import { Deck, type DeckState } from './Deck';
import { AudioEffects } from './effects';
import type { AudioEngine, EngineEvent, EngineSnapshot, EngineState, LoadOptions } from './types';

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
 * `effects` (effects.ts): EQ, normalization, reverb, analyser; phase 7
 * crossfades the two deck gains.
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
    if (index !== this.active) return;
    if (this.current.state === 'ended' && !this.endedEmitted) {
      this.endedEmitted = true;
      this.emit('ended');
    }
    this.emit('change');
  }

  load(source: string, { startAt = 0, autoplay = false }: LoadOptions = {}): boolean {
    this.endedEmitted = false;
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
      standby.gain.gain.value = 1;
      previous.gain.gain.value = 0;
      previous.unload();
      standby.setRate(this.rate);
      if (startAt > 0) standby.seek(startAt);
      if (autoplay) standby.play();
      this.emit('change');
      return true;
    }

    this.dropPreload();
    const deck = this.current;
    deck.gain.gain.value = 1;
    deck.setRate(this.rate);
    deck.load(source);
    if (deck.state !== 'ready') {
      console.warn(`[audio] open failed: ${deck.error}`);
      (globalThis as { __moodifyPlayerLog?: (l: string) => void }).__moodifyPlayerLog?.(
        `[audio] open failed: ${deck.error}`,
      );
      return false;
    }
    if (startAt > 0) deck.seek(startAt);
    if (autoplay) deck.play();
    return true;
  }

  preload(source: string) {
    if (this.preloaded === source) return;
    const deck = this.standby;
    deck.unload();
    deck.gain.gain.value = 0;
    deck.setRate(this.rate);
    deck.load(source);
    if (deck.state === 'ready') {
      this.preloaded = source;
    } else {
      console.warn(`[audio] preload failed: ${deck.error}`);
      (globalThis as { __moodifyPlayerLog?: (l: string) => void }).__moodifyPlayerLog?.(
        `[audio] preload failed: ${deck.error}`,
      );
      deck.unload();
      this.preloaded = null;
    }
  }

  private dropPreload() {
    if (!this.preloaded && this.standby.state === 'empty') return;
    this.standby.unload();
    this.preloaded = null;
  }

  stop() {
    this.dropPreload();
    this.current.unload();
    this.endedEmitted = false;
    this.emit('change');
  }

  play() {
    const deck = this.current;
    if (deck.state === 'ended') this.endedEmitted = false;
    deck.play();
  }

  pause() {
    this.current.pause();
  }

  seek(seconds: number) {
    const deck = this.current;
    if (seconds < deck.duration - 0.5) this.endedEmitted = false;
    deck.seek(seconds);
  }

  setRate(rate: number) {
    this.rate = rate;
    this.decks.forEach((d) => d.setRate(rate));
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
