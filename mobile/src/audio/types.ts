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
  | 'change'
  /** preload() could not open its source. */
  | 'preloadFailed'
  /** An instrumental swap could not open its file; the old one still plays. */
  | 'followFailed';

/**
 * How the new source replaces the playing one. `cut`: at once (gapless when it
 * was preloaded; a skip). `crossfade` (only into a preloaded source, else a cut): the new deck starts now while the old one keeps
 * playing and both follow equal-power curves on the audio thread for
 * `duration` seconds (wall clock); the old deck is dropped after. `automix`:
 * take over the blend armAutoMix() already scheduled (the new deck started on
 * the audio clock at the exit point); without one it is a short crossfade.
 */
export type Transition =
  | { kind: 'cut' }
  | { kind: 'crossfade'; duration: number }
  | { kind: 'automix' };

/** An AutoMix blend as the engine plays it (src/player/automix.ts plans it). */
export interface AutoMixSchedule {
  /** Current track's time where the blend starts. */
  exitAt: number;
  /** Next track's time it starts from. */
  inFrom: number;
  /** Seconds (current track's media) after `exitAt` before the next track starts. */
  inDelay: number;
  /** Seconds the next track's deck plays silent before it's heard (pre-roll). */
  preroll: number;
  /** Next track's level under the current one before the drop. */
  inLevel: number;
  /** Next track's rate at the start of the blend (pitch kept): the current one's tempo. */
  rate: number;
  /** Rates of the current / the next track from the drop on (a common tempo between the two)... */
  tailRate: number;
  meetRate: number;
  /** ...and how long the next one then takes back to its own. */
  returnSec: number;
  /** Where both decks start moving from one tempo to the other, reached on the drop (swapAt: they switch there). */
  rampFrom: number;
  /** [current track's time, next track's time] of every bar: the engine keeps the next one on it. Empty: no beat-match. */
  sync: [number, number][];
  /** Blend length and the drop (bass swap), seconds at the current track's speed. */
  length: number;
  swapAt: number;
  /** Where the next track's bass comes in / the current one's goes (≤ swapAt), seconds at the current track's speed. */
  bassAt: number;
  outBassAt: number;
  /** The current track's level the moment the next one hits (then it falls to silence). */
  tailLevel: number;
  /** How the current track leaves / the next one comes in: FadeOut / FadeIn in src/player/automix.ts. */
  fadeOut: 'eq' | 'sweepHigh' | 'sweepLow' | 'fade' | 'overlapLow' | 'overlapHigh' | 'cut';
  fadeIn: 'bass' | 'eq' | 'highpass' | 'lowpass' | 'overlapLow' | 'overlapHigh' | 'cut';
  /** False: tempos not matched (harder filtering, the current track dips). */
  beatmatch: boolean;
  /** The keys clash: the mids of the two don't overlap. */
  clash: boolean;
  /** Where the current track starts going into the tail reverb (seconds at its speed after `exitAt`). */
  reverbFrom: number;
  /** Share of the current track sent into the tail reverb (0..1). */
  reverbLevel: number;
}

export interface LoadOptions {
  /** Seconds to start from (instrumental swap keeps the position). */
  startAt?: number;
  autoplay?: boolean;
  /** Default `cut`. A crossfade only applies while the current deck plays. */
  transition?: Transition;
  /**
   * Same song, another file (instrumental swap): a crossfade starts the new
   * deck where the playing one is at that moment (`startAt` ignored), with
   * linear curves (the two files are correlated: equal power would swell).
   */
  follow?: boolean;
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
   * Switch to `source`. Returns at once: the old track goes silent now, the
   * new one plays at once if it was preloaded, else when it has opened (the
   * snapshot is `loading` until then; play, pause and seek meanwhile apply to
   * it). A failed open shows as the `error` state in a `change` event. With
   * `follow` the old file plays on until the new one is open. Returns false
   * when it failed already (a local file).
   */
  load(source: string, options?: LoadOptions): boolean;
  /**
   * Open `source` on the standby deck, paused, so a later load() of it starts
   * at once. Runs in the background; `preloadedSource` is set once it is open.
   * False when the standby deck is in use: try again later.
   */
  preload(source: string): boolean;
  readonly preloadedSource: string | null;
  /** Seconds of the current track downloaded ahead; Infinity once the rest is here. */
  readonly bufferedAhead: number;
  /**
   * Gapless: start the preloaded `source` on the audio clock exactly where the
   * current track ends, so no JS round trip sits between the two. The next
   * load() of it then only switches decks. Undone by pause, seek, rate, stop,
   * buffering or another load/preload. False when it can't be armed now.
   */
  armGapless(source: string): boolean;
  disarmGapless(reason?: string): void;
  readonly gaplessArmed: boolean;
  /**
   * AutoMix: schedule the blend into the preloaded `source` (rate, seek, start
   * at the exit point on the audio clock, gain and bass-swap automation). The
   * next load() of it with `automix` takes it over. Undone like gapless (pause,
   * seek, rate, stop, buffering, another load/preload). Returns the context
   * time it starts at, or null when it can't be armed now.
   */
  armAutoMix(source: string, schedule: AutoMixSchedule): number | null;
  /** AutoMix: glide the current track's tempo (pitch kept) to `target` over `sec`. */
  glideRate(target: number, sec: number): void;
  readonly currentRate: { rate: number; gliding: boolean };
  /** The armed blend's source and start (context time), if any. */
  readonly automixArmed: { source: string; when: number } | null;
  /** A transition is running: the standby deck is the one fading out. */
  readonly transitioning: boolean;
  /** The fading-out deck while transitioning (listen counting), else null. */
  outgoing(): OutgoingSnapshot | null;
  /** Drop everything (no current song). */
  stop(): void;
  play(): void;
  pause(): void;
  seek(seconds: number): void;
  /**
   * Speed setting, without pitch preservation (like the web). At 1 the decks
   * keep the pitch so AutoMix can change the tempo; at another speed AutoMix
   * doesn't run.
   */
  setRate(rate: number): void;
  /** Seconds of the context clock (AutoMix timers). */
  readonly clock: number;
  /** 0..1, after the decks (master gain). */
  setVolume(volume: number): void;
  snapshot(): EngineSnapshot;
  on(event: EngineEvent, listener: () => void): () => void;
}
