/**
 * One playback deck: an AudioFileSourceNode opened imperatively, its gain, and
 * the workarounds found in the phase 0 spike (mobile/SPIKE.md):
 * - the node is only reachable through the raw JSI context
 *   (`ctx.context.createFileSource`) and its events through
 *   `globalThis.AudioEventEmitter` (internals the public <Audio> tag uses;
 *   react-native-audio-api is pinned to an exact version for this);
 * - an unreachable URL opens "successfully" with duration 0 → treated as error;
 * - a dropped connection reads as end of stream → reopen and seek back;
 * - seekToTime applies a moment later → report the target meanwhile.
 * A remote source opens on a native thread (prepareFileSource, our patch): the
 * deck is `loading` meanwhile and takes play / pause / seek as wishes that
 * apply once it is open, so nothing here ever waits for the network.
 * Moved from src/dev/spike/SpikeEngine.ts.
 */
import { AudioContext, AudioNode, BiquadFilterNode, GainNode } from 'react-native-audio-api';

/** Crossfade bass swap: the low shelf of a deck cuts its bass by this much. */
export const BASS_CUT_DB = -26;
/**
 * AutoMix bass swap: two cascaded high-passes (24 dB/oct, -6 dB here) cut a
 * deck's bass. The shelf left the bass's overtones under the other track's
 * bass line; at rest they sit at BASS_REST_HZ (flat).
 */
export const BASS_KILL_HZ = 120;
export const BASS_REST_HZ = 10;
const BASS_SHELF_HZ = 220;
/** AutoMix filter sweeps at rest: a high-pass this low and a low-pass this high let everything through. */
export const SWEEP_REST_HZ = 10;
export const SWEEP_TOP_HZ = 20000;
/** No resonance: a resonant peak moving with the sweep reads as a pitch. */
const SWEEP_Q = Math.SQRT1_2;
/** AutoMix EQ bands (with the bass shelf: a DJ mixer's 3-band EQ), flat (0 dB) at rest. */
const MID_HZ = 1000;
const MID_Q = 0.8;
const HIGH_SHELF_HZ = 4000;

/** A source being opened off the JS thread; `status`: 0 opening, 1 ready, 2 failed. */
type PreparedSource = { readonly status: number; readonly error: string; cancel: () => void };
/** How often an opening source is checked. */
const OPEN_POLL_MS = 16;
/** A connection that keeps failing mid-track is retried this long. */
const RECOVER_WINDOW_MS = 60_000;

type RawFileSource = {
  start: (when?: number) => void;
  pause: () => void;
  seekToTime: (seconds: number) => void;
  disconnect: (destination?: unknown) => void;
  playbackRate: number;
  preservesPitch: boolean;
  volume?: number;
  readonly currentTime: number;
  readonly duration: number;
  /** Our patch: seconds read ahead of the decoder, negative = all of it. */
  readonly bufferedSeconds?: number;
  /** Our patch: stop decoding and downloading now, not at the next GC. */
  release?: () => void;
  onended: string;
  onbufferingstatechanged: string;
};

type RawContext = {
  createFileSource: (options: {
    source: string | ArrayBuffer;
    playbackRate?: number;
    preservesPitch?: boolean;
    volume?: number;
    loop?: boolean;
    prepared?: PreparedSource;
  }) => RawFileSource | null;
  /** Our patch; missing in a build without it (the open then blocks, as upstream). */
  prepareFileSource?: (options: { source: string }) => PreparedSource;
};

type RawEmitter = {
  addAudioEventListener: (name: string, cb: (event: { value?: unknown }) => void) => string;
  removeAudioEventListener: (name: string, id: string) => void;
};

const emitter = (): RawEmitter =>
  (globalThis as unknown as { AudioEventEmitter: RawEmitter }).AudioEventEmitter;

export type DeckState = 'empty' | 'loading' | 'ready' | 'playing' | 'paused' | 'ended' | 'error';

export class Deck {
  readonly gain: GainNode;
  /** Low shelf before the gain, flat (0 dB) except during a crossfade bass swap. */
  readonly shelf: BiquadFilterNode;
  /** AutoMix bass kill: two high-passes moved together, at BASS_REST_HZ except during a blend. */
  readonly bassCut: [BiquadFilterNode, BiquadFilterNode];
  /**
   * AutoMix sweep filters after the shelf, both always in the chain and flat
   * at rest. Two fixed filters, never one whose type changes: switching the
   * type on a playing deck made a sweep through the whole range (heard as a
   * pitch jump right before blends).
   */
  readonly highpass: BiquadFilterNode;
  readonly lowpass: BiquadFilterNode;
  /** AutoMix EQ: mids (peaking, where the vocals sit) and highs (shelf), flat at rest. */
  readonly mid: BiquadFilterNode;
  readonly high: BiquadFilterNode;
  /**
   * AutoMix tail: `tailSend` (closed at rest) taps the deck after its gain
   * into the engine's tail reverb, so the outgoing track's last moments ring
   * on after the deck itself is silent (and follow its fade).
   */
  readonly tailSend: GainNode;
  state: DeckState = 'empty';
  buffering = false;
  error: string | null = null;
  /** ms from load() until the source was open. */
  openMs = 0;
  url: string | null = null;

  private raw: RawFileSource | null = null;
  private wrapper: AudioNode | null = null;
  private subs: { name: string; id: string }[] = [];
  private rate = 1;
  private source: string | ArrayBuffer | null = null;
  private label: string | undefined;
  /** Position sampled from JS; on END_OF_STREAM the native currentTime jumps to duration. */
  private lastPos = 0;
  /**
   * seekToTime() is applied by the decoder thread a moment later; until then
   * currentTime still reports the old position and every slider (in-app,
   * Control Center, lock screen) flickers back. Report the target meanwhile.
   */
  private seekTarget: number | null = null;
  private seekAt = 0;
  private sampler: ReturnType<typeof setInterval> | null = null;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private opening: { prepared: PreparedSource; timer: ReturnType<typeof setInterval> } | null = null;
  /** While loading: play as soon as it is open, from `startPos`. */
  private wantPlay = false;
  private startPos = 0;
  /** Reopening after a lost connection: failures are retried, not reported. */
  private recovering: { pos: number; attempt: number; deadline: number } | null = null;
  /**
   * For a plain remote file a dropped connection reads as end of stream (the
   * library passes no `reconnect` option to FFmpeg). When on, an `ended` that
   * comes well before `duration` reopens the URL and seeks back instead.
   */
  resumeOnEarlyEnd = true;
  reconnects = 0;

  constructor(
    private readonly ctx: AudioContext,
    readonly name: string,
    destination: AudioNode,
    private readonly onChange: () => void,
    tailBus?: AudioNode,
  ) {
    this.gain = ctx.createGain();
    this.gain.connect(destination);
    this.tailSend = ctx.createGain();
    this.tailSend.gain.value = 0;
    this.gain.connect(this.tailSend);
    if (tailBus) this.tailSend.connect(tailBus);
    this.shelf = ctx.createBiquadFilter();
    this.shelf.type = 'lowshelf';
    this.shelf.frequency.value = BASS_SHELF_HZ;
    this.shelf.gain.value = 0;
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
    this.shelf.connect(this.bassCut[0]);
    this.bassCut[0].connect(this.bassCut[1]);
    this.bassCut[1].connect(this.mid);
    this.mid.connect(this.high);
    this.high.connect(this.highpass);
    this.highpass.connect(this.lowpass);
    this.lowpass.connect(this.gain);

  }

  /** Bass back to flat now (a new track on this deck, an ended blend). */
  resetTone() {
    const g = this.shelf.gain;
    try {
      g.cancelScheduledValues(0);
      g.setValueAtTime(0, this.ctx.currentTime);
    } catch {
      g.value = 0;
    }
    this.resetSweep();
  }

  /** Close the tail reverb send now (what's already in the reverb rings out). */
  closeTail() {
    const g = this.tailSend.gain;
    try {
      g.cancelScheduledValues(0);
      g.setValueAtTime(0, this.ctx.currentTime);
    } catch {
      g.value = 0;
    }
  }

  /** Sweep filters and EQ bands back to rest now (flat); the tail send closes. */
  resetSweep() {
    this.closeTail();
    for (const g of [this.mid.gain, this.high.gain]) {
      try {
        g.cancelScheduledValues(0);
        g.setValueAtTime(0, this.ctx.currentTime);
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
        f.setValueAtTime(rest, this.ctx.currentTime);
      } catch {
        f.value = rest;
      }
    }
  }


  /** `source`: an HTTP(S) .m4a URL, a file path, or encoded bytes (e.g. a downloaded .m4a). */
  load(source: string | ArrayBuffer, label?: string) {
    this.cancelRecovery();
    this.reconnects = 0;
    this.lastPos = 0;
    this.open(source, label);
  }

  private open(source: string | ArrayBuffer, label?: string) {
    this.unload();
    this.resetTone();
    this.seekTarget = null;
    this.source = source;
    this.label = label;
    this.url = label ?? (typeof source === 'string' ? source : `memory:${source.byteLength}`);
    this.state = 'loading';
    const t0 = Date.now();
    const raw = this.ctx.context as unknown as RawContext;
    if (typeof source === 'string' && /^https?:/.test(source) && raw.prepareFileSource) {
      const prepared = raw.prepareFileSource({ source });
      const timer = setInterval(() => {
        if (this.opening?.prepared !== prepared || prepared.status === 0) return;
        clearInterval(timer);
        this.opening = null;
        this.attach(source, t0, prepared);
      }, OPEN_POLL_MS);
      this.opening = { prepared, timer };
      this.onChange();
      return;
    }
    this.onChange();
    this.attach(source, t0);
  }

  /** The source is open (or opens here, blocking: local files): build the node. */
  private attach(source: string | ArrayBuffer, t0: number, prepared?: PreparedSource) {
    try {
      if (prepared && prepared.status !== 1) throw new Error(prepared.error || 'open failed');
      const raw = (this.ctx.context as unknown as RawContext).createFileSource({
        source,
        playbackRate: this.rate,
        preservesPitch: this.preservesPitch,
        volume: 1,
        ...(prepared ? { prepared } : null),
      });
      this.openMs = Date.now() - t0;
      if (!raw) throw new Error('createFileSource returned null (FFmpeg disabled?)');
      // An unreachable URL does not throw: it yields a node with duration 0
      // that never plays. Treat that as a failed open.
      if (!(raw.duration > 0)) {
        try {
          raw.disconnect();
        } catch {}
        throw new Error(`open failed (duration=${raw.duration})`);
      }
      this.raw = raw;
      // AudioNode's constructor only stores the JSI node: wrapping lets the
      // file source join the regular graph like any other node.
      this.wrapper = new AudioNode(this.ctx, raw as never);
      this.wrapper.connect(this.shelf);
      this.listen('ended', (id) => (raw.onended = id), () => {
        if (this.isEarlyEnd()) {
          this.recover(this.lastPos);
          return;
        }
        this.state = 'ended';
        this.onChange();
      });
      this.listen('bufferingStateChanged', (id) => (raw.onbufferingstatechanged = id), (e) => {
        this.buffering = Boolean(e.value);
        this.onChange();
      });
    } catch (e) {
      this.openMs = Date.now() - t0;
      const error = e instanceof Error ? e.message : String(e);
      if (this.retryRecovery(error)) return;
      this.state = 'error';
      this.error = error;
      this.onChange();
      return;
    }
    if (this.recovering) {
      this.reconnects++;
      console.log(
        `[audio] deck ${this.name}: reconnected at ${this.recovering.pos.toFixed(1)}s (attempt ${this.recovering.attempt + 1})`,
      );
      this.recovering = null;
    }
    const { startPos, wantPlay } = this;
    this.startPos = 0;
    this.wantPlay = false;
    this.state = 'ready';
    this.buffering = false;
    if (startPos > 0) this.seek(startPos);
    else this.onChange();
    // The listener may have reused the deck.
    if (wantPlay && (this.state as DeckState) === 'ready' && this.raw) this.play();
  }

  /**
   * After END_OF_STREAM the 1.0.2 node ignores seekToTime and fires `ended`
   * again right after start(), so a finished deck is reopened instead.
   */
  private reopenIfEnded() {
    if (this.state !== 'ended' || this.source === null) return;
    this.lastPos = 0;
    this.open(this.source, this.label);
  }

  /** Opening, and it will play as soon as it can. */
  get starting(): boolean {
    return this.state === 'loading' && this.wantPlay;
  }

  /** Seconds downloaded past the position; Infinity once the rest is here (or it is a file). */
  get bufferedAhead(): number {
    const s = this.raw?.bufferedSeconds;
    if (s === undefined) return this.raw ? Infinity : 0;
    return s < 0 ? Infinity : s;
  }

  /** `when`: context time to start at (sample-accurate gapless start), default now. */
  play(when?: number) {
    // Like <audio>: play after the end starts the track over.
    this.reopenIfEnded();
    if (this.state === 'loading') {
      this.wantPlay = true;
      // Silence keeps the audio session (and the app in the background) alive.
      void this.ctx.resume().catch(() => {});
      this.onChange();
      return;
    }
    if (!this.raw) return;
    void this.ctx.resume().catch(() => {});
    this.raw.start(Math.max(when ?? 0, this.ctx.currentTime));
    this.state = 'playing';
    if (!this.sampler) {
      this.sampler = setInterval(() => {
        if (this.raw && this.state === 'playing') {
          const p = this.position;
          if (p < this.duration - 0.05) this.lastPos = p;
        }
      }, 250);
    }
    this.onChange();
  }

  private isEarlyEnd(): boolean {
    return (
      this.resumeOnEarlyEnd &&
      typeof this.source === 'string' &&
      /^https?:/.test(this.source) &&
      this.lastPos < this.duration - 1.5
    );
  }

  /** Reopen the URL and seek to `pos`, retrying with backoff for up to 60 s. */
  private recover(
    pos: number,
    attempt = 0,
    deadline = Date.now() + RECOVER_WINDOW_MS,
    play = true,
  ) {
    const source = this.source;
    if (typeof source !== 'string') return;
    this.lastPos = pos;
    this.open(source, this.label);
    // open() starts clean: the wishes of this reopen go in after it.
    this.recovering = { pos, attempt, deadline };
    this.buffering = true;
    this.startPos = pos;
    this.wantPlay = play;
    this.onChange();
  }

  /** A reopen after a lost connection failed: try again later. False: give up. */
  private retryRecovery(error: string): boolean {
    const r = this.recovering;
    if (!r) return false;
    if (Date.now() > r.deadline) {
      this.recovering = null;
      this.error = error = `stream lost at ${r.pos.toFixed(1)}s: ${error}`;
      return false;
    }
    // Still `loading`: a play, pause or seek meanwhile is kept for the next try.
    this.retryTimer = setTimeout(
      () => this.recover(this.startPos, r.attempt + 1, r.deadline, this.wantPlay),
      Math.min(8000, 500 * 2 ** r.attempt),
    );
    return true;
  }

  private cancelRecovery() {
    if (this.retryTimer) clearTimeout(this.retryTimer);
    this.retryTimer = null;
    this.recovering = null;
  }

  pause() {
    if (this.state === 'loading') {
      this.wantPlay = false;
      this.onChange();
      return;
    }
    if (!this.raw || this.state !== 'playing') return;
    this.raw.pause();
    this.state = 'paused';
    this.onChange();
  }

  seek(seconds: number) {
    this.reopenIfEnded();
    if (this.state === 'loading') {
      this.startPos = Math.max(0, seconds);
      this.onChange();
      return;
    }
    if (!this.raw) return;
    const target = Math.max(0, Math.min(seconds, this.duration));
    this.raw.seekToTime(target);
    this.seekTarget = target;
    // A connection lost from here on resumes from the target.
    this.lastPos = target;
    this.seekAt = Date.now();
    this.onChange();
  }

  /**
   * `preservesPitch`: WSOLA time-stretch (AutoMix tempo matching). With the
   * patch (patches/react-native-audio-api+1.0.2.patch) any rate ≠ 1 stretches,
   * the position follows the sound exactly, entering is seamless, and once
   * stretching the node stays in WSOLA at 1.0 too (until a seek), so changes
   * are seamless both ways. Without pitch kept: resampling (the speed setting).
   */
  setRate(rate: number, preservesPitch = false) {
    this.rate = rate;
    this.preservesPitch = preservesPitch;
    if (this.raw) {
      this.raw.preservesPitch = preservesPitch;
      this.raw.playbackRate = rate;
    }
  }

  private preservesPitch = false;

  /** Playback rate as set (media seconds per second). */
  get playbackRate(): number {
    return this.rate;
  }

  get position(): number {
    if (this.state === 'loading') return this.startPos;
    const p = this.raw?.currentTime ?? 0;
    if (this.seekTarget === null) return p;
    // Done once the decoder reports the target. While paused the seek may only
    // apply on play, so the 3 s safety timeout runs only during playback.
    const landed = Math.abs(p - this.seekTarget) < 0.75;
    // Buffering: the target's data is still on its way.
    const timedOut =
      this.state === 'playing' && !this.buffering && Date.now() - this.seekAt > 3000;
    if (landed || timedOut) {
      this.seekTarget = null;
      return p;
    }
    return this.seekTarget;
  }

  get duration(): number {
    return this.raw?.duration ?? 0;
  }

  unload() {
    this.cancelRecovery();
    if (this.opening) {
      clearInterval(this.opening.timer);
      this.opening.prepared.cancel();
      this.opening = null;
    }
    this.wantPlay = false;
    this.startPos = 0;
    if (this.sampler) clearInterval(this.sampler);
    this.sampler = null;
    for (const s of this.subs) emitter().removeAudioEventListener(s.name, s.id);
    this.subs = [];
    if (this.raw) {
      try {
        this.raw.pause();
        this.raw.onended = '0';
        this.raw.onbufferingstatechanged = '0';
        this.raw.release?.();
      } catch {}
    }
    this.wrapper?.disconnect();
    this.raw = null;
    this.wrapper = null;
    this.state = 'empty';
    this.buffering = false;
    this.error = null;
  }

  private listen(
    name: string,
    assign: (id: string) => void,
    cb: (event: { value?: unknown }) => void,
  ) {
    const id = emitter().addAudioEventListener(name, cb);
    assign(id);
    this.subs.push({ name, id });
  }
}
