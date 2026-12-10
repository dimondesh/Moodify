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
import { AudioContext, AudioNode, GainNode } from 'react-native-audio-api';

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
      this.wrapper.connect(this.gain);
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
   * `preservesPitch`: WSOLA time-stretch (AutoMix tempo matching). The library
   * treats |rate − 1| < 0.01 as 1 (no stretch) and resets the stretcher when it
   * leaves WSOLA mode.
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
