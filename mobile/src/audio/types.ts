/**
 * The only way the app touches audio. The player controller
 * (src/player/controller.ts) drives it from the player store. Implementation:
 * RNAudioEngine (react-native-audio-api); phase 6 (EQ, reverb, normalization,
 * analyser) inserts its nodes between its `fxInput` and `master`, and phase 7
 * (crossfade, AutoMix) adds transition types over the same two decks.
 */
export type EngineState = 'idle' | 'loading' | 'ready' | 'playing' | 'paused' | 'ended' | 'error';

export interface EngineSnapshot {
  state: EngineState;
  /** Source currently on the active deck (URL or file path). */
  source: string | null;
  position: number;
  duration: number;
  /** Waiting for data (network) while playing. */
  buffering: boolean;
  error: string | null;
}

export type EngineEvent =
  /** The active track played to its real end (network drops are recovered inside). */
  | 'ended'
  /** Any state, buffering or source change. */
  | 'change';

/**
 * How the new source replaces the playing one. `cut`: at once (gapless when it
 * was preloaded). `crossfade`: the new deck starts now while the old one keeps
 * playing and both follow equal-power curves on the audio thread for
 * `duration` seconds (wall clock); the old deck is dropped after. AutoMix
 * (phase 7b) adds its own kind here.
 */
export type Transition = { kind: 'cut' } | { kind: 'crossfade'; duration: number };

export interface LoadOptions {
  /** Seconds to start from (instrumental swap keeps the position). */
  startAt?: number;
  autoplay?: boolean;
  /** Default `cut`. A crossfade only applies while the current deck plays. */
  transition?: Transition;
}

/** The deck fading out during a transition. */
export interface OutgoingSnapshot {
  source: string | null;
  position: number;
  duration: number;
}

/**
 * During a transition play/pause/rate act on both decks (the fade's clock stops
 * with the suspended context); seek, stop and a new load end it first with a
 * short ramp. snapshot() always describes the incoming (active) deck.
 */
export interface AudioEngine {
  /**
   * Open `source` on the active deck. Synchronous: opening blocks the JS
   * thread (70–150 ms on a good network), so call it outside animations. If
   * `source` was preloaded, the standby deck takes over instead (no open,
   * no gap). Returns false when the source can't be opened.
   */
  load(source: string, options?: LoadOptions): boolean;
  /** Open `source` on the standby deck, paused, so a later load() of it starts at once. */
  preload(source: string): void;
  readonly preloadedSource: string | null;
  /**
   * Gapless: start the preloaded `source` on the audio clock exactly where the
   * current track ends, so no JS round trip sits between the two. The next
   * load() of it then only switches decks. Undone by pause, seek, rate, stop,
   * buffering or another load/preload. False when it can't be armed now.
   */
  armGapless(source: string): boolean;
  disarmGapless(reason?: string): void;
  readonly gaplessArmed: boolean;
  /** A transition is running: the standby deck is the one fading out. */
  readonly transitioning: boolean;
  /** The fading-out deck while transitioning (listen counting), else null. */
  outgoing(): OutgoingSnapshot | null;
  /** Drop everything (no current song). */
  stop(): void;
  play(): void;
  pause(): void;
  seek(seconds: number): void;
  /** Speed without pitch preservation (like the web, preservesPitch = false). */
  setRate(rate: number): void;
  /** 0..1, after the decks (master gain). */
  setVolume(volume: number): void;
  snapshot(): EngineSnapshot;
  on(event: EngineEvent, listener: () => void): () => void;
}
