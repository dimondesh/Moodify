/**
 * Tempo changes with the pitch kept, on Signalsmith Stretch: the web version
 * of SpectralTimeStretcher in the mobile app's react-native-audio-api patch.
 * At rate 1 the audio passes through untouched; at any other rate it is
 * stretched, and the two are crossfaded where they are the same waveform.
 *
 * The engine sounds `outputLatency` after it is fed. Its start is hidden:
 * `priming` runs it silently beside the untouched audio until it has caught up,
 * and a deck scheduled ahead primes it before its first sample (primeAhead).
 */
import type { PcmRing } from "./pcmRing";
import type { StretchModule } from "./vendor/signalsmithStretch";

const BLOCK_SEC = 0.12;
const INTERVAL_SEC = 0.03;
const ENTER_FADE_SEC = 0.02;
const LEAVE_FADE_SEC = 0.06;
/** Leaving: the engine's last MATCH frames are looked for within ±MATCH_SEARCH (~6 ms). */
const MATCH = 1024;
const MATCH_SEARCH = 256;
const RATE_EPSILON = 1e-5;
const HISTORY = 256;
const MARGIN = 16;

export const isUnity = (rate: number) => Math.abs(rate - 1) < RATE_EPSILON;

type Mode = "direct" | "priming" | "entering" | "stretch" | "leaving";

export class Stretcher {
  readonly inputLatency: number;
  readonly outputLatency: number;
  private readonly wasm: StretchModule;
  private readonly ring: PcmRing;
  private readonly bufferLength: number;
  private readonly pointer: number;
  private readonly enterFade: number;
  private readonly leaveFade: number;
  private heap: ArrayBufferLike | null = null;
  private ins: Float32Array[] = [];
  private outs: Float32Array[] = [];

  private mode: Mode = "direct";
  /** Position of the sound (ring frames). */
  private heard = 0;
  /** Next frame the untouched path plays. */
  private direct = 0;
  /** Frames handed to the engine. */
  private given = 0;
  private carry = 0;
  private fadePos = 0;
  /** Output frames since the rate came back to 1. */
  private settled = 0;
  /** Engine output time → input given by then (ring buffer). */
  private readonly histOut = new Float64Array(HISTORY);
  private readonly histIn = new Float64Array(HISTORY);
  private histCount = 0;
  private engineOut = 0;
  /** The engine's last output, mono, to find where to leave it. */
  private readonly recent = new Float32Array(MATCH);
  private recentPos = 0;

  constructor(wasm: StretchModule, ring: PcmRing, sampleRate: number) {
    this.wasm = wasm;
    this.ring = ring;
    // Split: the work of a block is spread over the render quanta of the next one.
    wasm._configure(
      2,
      Math.round(BLOCK_SEC * sampleRate),
      Math.round(INTERVAL_SEC * sampleRate),
      true,
    );
    wasm._reset();
    this.inputLatency = wasm._inputLatency();
    this.outputLatency = wasm._outputLatency();
    this.bufferLength = this.inputLatency + this.outputLatency;
    this.pointer = wasm._setBuffers(2, this.bufferLength);
    this.enterFade = Math.round(ENTER_FADE_SEC * sampleRate);
    this.leaveFade = Math.round(LEAVE_FADE_SEC * sampleRate);
  }

  get position(): number {
    return this.heard;
  }

  get stretching(): boolean {
    return this.mode !== "direct";
  }

  reset(frame: number) {
    this.mode = "direct";
    this.direct = Math.round(frame);
    this.heard = this.direct;
  }

  /** Whether the ring has what the next `n` frames need. */
  ready(n: number, rate: number): boolean {
    if (!this.ring.has(this.direct + n)) return false;
    return this.mode === "direct" || this.ring.has(this.given + Math.ceil(rate * n) + 1);
  }

  /**
   * Before a scheduled start, exactly outputLatency frames ahead of it: the
   * engine then sounds from the current position on the first frame.
   */
  primeAhead(rate: number): boolean {
    if (!this.ring.has(this.direct + this.lookahead(rate))) return false;
    this.startEngine(this.direct);
    return true;
  }

  /** The silent frames between primeAhead() and the start. */
  runSilent(n: number, rate: number) {
    if (n > 0) this.runEngine(n, rate);
  }

  /** The scheduled start: the primed engine is what sounds. */
  begin() {
    this.mode = "stretch";
    this.settled = 0;
  }

  render(out: Float32Array[], n: number, rate: number) {
    if (this.mode === "direct" && !isUnity(rate)) {
      if (this.ring.has(this.direct + this.outputLatency + this.lookahead(1))) {
        this.startEngine(this.direct + this.outputLatency);
        this.mode = "priming";
      }
    } else if (this.mode === "priming" && this.engineOut >= this.outputLatency) {
      this.mode = "entering";
      this.fadePos = 0;
      this.settled = 0;
    } else if (this.mode === "stretch") {
      // Once the latency is flushed at 1 the sound moves at exactly 1 too.
      this.settled = isUnity(rate) ? this.settled + n : 0;
      if (this.settled > this.outputLatency + MATCH) {
        this.mode = "leaving";
        this.fadePos = 0;
        this.direct = this.leavePoint();
      }
    }

    // Until the engine has caught up it must move like the untouched audio.
    if (this.mode !== "direct") this.runEngine(n, this.mode === "priming" ? 1 : rate);

    if (this.mode === "stretch") {
      for (let c = 0; c < 2; c++) out[c].set(this.outs[c].subarray(0, n));
    } else {
      const fade = this.mode === "entering" ? this.enterFade : this.leaveFade;
      const mixing = this.mode === "entering" || this.mode === "leaving";
      for (let c = 0; c < 2; c++) {
        const dry = out[c];
        this.ring.copy(c, this.direct, dry);
        if (!mixing) continue;
        const wet = this.outs[c];
        for (let i = 0; i < n; i++) {
          const x = Math.min(1, (this.fadePos + i) / fade);
          const w = this.mode === "entering" ? x : 1 - x;
          // The two are (nearly) the same waveform: linear.
          dry[i] += (wet[i] - dry[i]) * w;
        }
      }
    }

    if (this.mode === "stretch") {
      this.heard = Math.max(this.heard, this.heardThroughEngine());
      this.direct = Math.floor(this.heard);
      return;
    }
    this.direct += n;
    this.fadePos += n;
    if (this.mode === "entering") {
      this.heard = Math.max(this.heard, this.heardThroughEngine());
      if (this.fadePos >= this.enterFade) this.mode = "stretch";
      return;
    }
    this.heard = this.direct;
    if (this.mode === "leaving" && this.fadePos >= this.leaveFade) this.mode = "direct";
  }

  private lookahead(rate: number): number {
    return this.inputLatency + Math.ceil(this.outputLatency * rate) + MARGIN;
  }

  /** Views of the WASM buffers (the memory may have grown). */
  private views() {
    const { buffer } = this.wasm.HEAP8;
    if (buffer === this.heap) return;
    this.heap = buffer;
    const view = (i: number) =>
      new Float32Array(buffer, this.pointer + i * this.bufferLength * 4, this.bufferLength);
    this.ins = [view(0), view(1)];
    this.outs = [view(2), view(3)];
  }

  /** From now on the engine's sound, outputLatency frames later, is `frame` onwards. */
  private startEngine(frame: number) {
    this.views();
    this.given = frame + this.inputLatency;
    for (let c = 0; c < 2; c++) {
      this.ring.copy(c, this.given - this.bufferLength, this.ins[c]);
    }
    this.wasm._reset();
    this.wasm._seek(this.bufferLength, 1);
    this.carry = 0;
    this.engineOut = 0;
    this.histCount = 0;
    this.pushHistory(-this.outputLatency, this.given - this.outputLatency);
    this.pushHistory(0, this.given);
  }

  private runEngine(n: number, rate: number) {
    this.views();
    const exact = this.carry + rate * n;
    const frames = Math.floor(exact);
    this.carry = exact - frames;
    for (let c = 0; c < 2; c++) this.ring.copy(c, this.given, this.ins[c].subarray(0, frames));
    this.wasm._process(frames, n);
    this.views();
    this.given += frames;
    this.engineOut += n;
    this.pushHistory(this.engineOut, this.given + this.carry);
    const [l, r] = this.outs;
    for (let i = 0; i < n; i++) {
      this.recent[this.recentPos] = l[i] + r[i];
      this.recentPos = (this.recentPos + 1) % MATCH;
    }
  }

  private pushHistory(out: number, input: number) {
    const i = this.histCount++ % HISTORY;
    this.histOut[i] = out;
    this.histIn[i] = input;
  }

  /** The engine's sound now is the input it had been given one output latency ago, less its input latency. */
  private heardThroughEngine(): number {
    const at = this.engineOut - this.outputLatency;
    const oldest = Math.max(0, this.histCount - HISTORY);
    for (let n = this.histCount - 1; n > oldest; n--) {
      const a = (n - 1) % HISTORY;
      const b = n % HISTORY;
      if (this.histOut[a] <= at && this.histOut[b] > this.histOut[a]) {
        const x = (at - this.histOut[a]) / (this.histOut[b] - this.histOut[a]);
        return this.histIn[a] + (this.histIn[b] - this.histIn[a]) * x - this.inputLatency;
      }
    }
    return this.histIn[oldest % HISTORY] - this.inputLatency;
  }

  /** The frame near the heard one whose waveform meets the engine's output best. */
  private leavePoint(): number {
    const heard = Math.round(this.heard);
    const from = heard - MATCH - MATCH_SEARCH;
    if (from < this.ring.start || !this.ring.has(heard + MATCH_SEARCH)) return heard;
    const mono = new Float32Array(MATCH + 2 * MATCH_SEARCH);
    for (let i = 0; i < mono.length; i++) {
      mono[i] = this.ring.sample(0, from + i) + this.ring.sample(1, from + i);
    }
    let best = -Infinity;
    let point = heard;
    for (let shift = 0; shift <= 2 * MATCH_SEARCH; shift++) {
      let dot = 0;
      let energy = 1e-9;
      // Every other frame is plenty: the bass and mids decide.
      for (let i = 0; i < MATCH; i += 2) {
        const x = mono[shift + i];
        dot += x * this.recent[(this.recentPos + i) % MATCH];
        energy += x * x;
      }
      const score = dot / Math.sqrt(energy);
      if (score > best) {
        best = score;
        point = heard + shift - MATCH_SEARCH;
      }
    }
    return point;
  }
}
