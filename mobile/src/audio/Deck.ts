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
 * Moved from src/dev/spike/SpikeEngine.ts.
 */
import { AudioContext, AudioNode, BiquadFilterNode, DelayNode, GainNode } from 'react-native-audio-api';

/** AutoMix bass swap: the low shelf of a deck cuts its bass by this much. */
export const BASS_CUT_DB = -26;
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
/** AutoMix echo-out: longest repeat time, seconds (a beat at 40 BPM). */
export const ECHO_MAX_SEC = 1.5;
/** Echo repeats: band (thin, so they don't muddy what comes in). */
const ECHO_HIGHPASS_HZ = 350;
const ECHO_LOWPASS_HZ = 6000;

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
  }) => RawFileSource | null;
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
  /** Low shelf before the gain, flat (0 dB) except during an AutoMix bass swap. */
  readonly shelf: BiquadFilterNode;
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
   * AutoMix echo-out: `echoSend` (closed at rest) taps the deck before its
   * gain into a delay loop (`echoFeedback`) whose repeats, band-limited, go
   * straight to the output, so they ring on after the deck itself is silent.
   */
  readonly echoSend: GainNode;
  readonly echoDelay: DelayNode;
  readonly echoFeedback: GainNode;
  state: DeckState = 'empty';
  buffering = false;
  error: string | null = null;
  /** ms spent inside createFileSource (it opens the stream synchronously). */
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
  private recoverDeadline = 0;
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
  ) {
    this.gain = ctx.createGain();
    this.gain.connect(destination);
    this.shelf = ctx.createBiquadFilter();
    this.shelf.type = 'lowshelf';
    this.shelf.frequency.value = BASS_SHELF_HZ;
    this.shelf.gain.value = 0;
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
    this.shelf.connect(this.mid);
    this.mid.connect(this.high);
    this.high.connect(this.highpass);
    this.highpass.connect(this.lowpass);
    this.lowpass.connect(this.gain);

    this.echoSend = ctx.createGain();
    this.echoSend.gain.value = 0;
    this.echoDelay = ctx.createDelay(ECHO_MAX_SEC);
    this.echoDelay.delayTime.value = 0.5;
    const echoHigh = ctx.createBiquadFilter();
    echoHigh.type = 'highpass';
    echoHigh.frequency.value = ECHO_HIGHPASS_HZ;
    const echoLow = ctx.createBiquadFilter();
    echoLow.type = 'lowpass';
    echoLow.frequency.value = ECHO_LOWPASS_HZ;
    this.echoFeedback = ctx.createGain();
    this.echoFeedback.gain.value = 0;
    this.lowpass.connect(this.echoSend);
    this.echoSend.connect(this.echoDelay);
    this.echoDelay.connect(echoHigh);
    echoHigh.connect(echoLow);
    echoLow.connect(this.echoFeedback);
    this.echoFeedback.connect(this.echoDelay);
    echoLow.connect(destination);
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

  /** Close the echo send now (repeats already in the loop ring out). */
  closeEcho() {
    const g = this.echoSend.gain;
    try {
      g.cancelScheduledValues(0);
      g.setValueAtTime(0, this.ctx.currentTime);
    } catch {
      g.value = 0;
    }
  }

  /** Sweep filters and EQ bands back to rest now (flat); the echo send closes. */
  resetSweep() {
    this.closeEcho();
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
    this.onChange();
    const t0 = Date.now();
    try {
      const raw = (this.ctx.context as unknown as RawContext).createFileSource({
        source,
        playbackRate: this.rate,
        preservesPitch: this.preservesPitch,
        volume: 1,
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
      this.state = 'ready';
    } catch (e) {
      this.openMs = Date.now() - t0;
      this.state = 'error';
      this.error = e instanceof Error ? e.message : String(e);
    }
    this.onChange();
  }

  /**
   * After END_OF_STREAM the 1.0.2 node ignores seekToTime and fires `ended`
   * again right after start(), so a finished deck is reopened instead.
   */
  private reopenIfEnded(): boolean {
    if (this.state !== 'ended' || this.source === null) return true;
    this.lastPos = 0;
    this.open(this.source, this.label);
    return (this.state as DeckState) === 'ready';
  }

  /** `when`: context time to start at (sample-accurate gapless start), default now. */
  play(when?: number) {
    if (!this.raw) return;
    // Like <audio>: play after the end starts the track over.
    if (!this.reopenIfEnded()) return;
    void this.ctx.resume().catch(() => {});
    this.raw.start(Math.max(when ?? 0, this.ctx.currentTime));
    this.state = 'playing';
    if (!this.sampler) {
      this.sampler = setInterval(() => {
        if (this.raw && this.state === 'playing') {
          const p = this.raw.currentTime;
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
  private recover(pos: number, attempt = 0) {
    if (attempt === 0) this.recoverDeadline = Date.now() + 60_000;
    this.buffering = true;
    this.onChange();
    const source = this.source;
    const label = this.label;
    if (typeof source !== 'string') return;
    this.open(source, label);
    if (this.state === 'ready') {
      this.seek(pos);
      this.play();
      this.reconnects++;
      this.lastPos = pos;
      console.log(`[audio] deck ${this.name}: reconnected at ${pos.toFixed(1)}s (attempt ${attempt + 1})`);
      return;
    }
    if (Date.now() > this.recoverDeadline) {
      this.state = 'error';
      this.error = `stream lost at ${pos.toFixed(1)}s: ${this.error}`;
      this.onChange();
      return;
    }
    const delay = Math.min(8000, 500 * 2 ** attempt);
    this.retryTimer = setTimeout(() => this.recover(pos, attempt + 1), delay);
  }

  private cancelRecovery() {
    if (this.retryTimer) clearTimeout(this.retryTimer);
    this.retryTimer = null;
  }

  pause() {
    if (!this.raw || this.state !== 'playing') return;
    this.raw.pause();
    this.state = 'paused';
    this.onChange();
  }

  seek(seconds: number) {
    if (!this.raw || !this.reopenIfEnded()) return;
    const target = Math.max(0, Math.min(seconds, this.duration));
    this.raw.seekToTime(target);
    this.seekTarget = target;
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
    const p = this.raw?.currentTime ?? 0;
    if (this.seekTarget === null) return p;
    // Done once the decoder reports the target. While paused the seek may only
    // apply on play, so the 3 s safety timeout runs only during playback.
    const landed = Math.abs(p - this.seekTarget) < 0.75;
    const timedOut = this.state === 'playing' && Date.now() - this.seekAt > 3000;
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
    if (this.sampler) clearInterval(this.sampler);
    this.sampler = null;
    for (const s of this.subs) emitter().removeAudioEventListener(s.name, s.id);
    this.subs = [];
    if (this.raw) {
      try {
        this.raw.pause();
        this.raw.onended = '0';
        this.raw.onbufferingstatechanged = '0';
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
