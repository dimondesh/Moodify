/** A deck on the audio thread: plays the decoded PCM at any rate, starts sample-accurately, reports where the sound is. */
import type { FromWorklet, PcmMessage, PcmRequest, ToWorklet } from "./deckMessages";
import { PcmRing } from "./pcmRing";
import { sincAt, sincTable } from "./sinc";
import { isUnity, Stretcher } from "./stretcher";
import createSignalsmithStretch from "./vendor/signalsmithStretch.js";

declare const sampleRate: number;
declare const currentFrame: number;
declare function registerProcessor(name: string, processor: unknown): void;
declare class AudioWorkletProcessor {
  readonly port: MessagePort;
}

const RING_SEC = 45;
/** Reports: this often while playing (quanta; ~23 ms)... */
const REPORT_QUANTA = 8;
/** ...and to the worker, which decodes ahead of it (~0.25 s). */
const REQUEST_QUANTA = 86;
/** A start in the middle of a track fades in over this (a click otherwise). */
const FADE_IN = 256;

class DeckProcessor extends AudioWorkletProcessor {
  private readonly ring = new PcmRing(RING_SEC * sampleRate);
  private stretcher: Stretcher | null = null;
  private pcm: MessagePort | null = null;
  private gen = 0;
  /** The load or jump the ring's audio is from. */
  private place = 0;
  private loaded = false;
  private total = Infinity;
  private playing = false;
  /** Context frame of a scheduled start. */
  private startAt: number | null = null;
  private primed = false;
  private rate = 1;
  private preservesPitch = true;
  /** Position when the stretcher isn't what plays (resampling), fractional. */
  private at = 0;
  private resampling = false;
  private fadeIn = 0;
  /** Rendered once more, fading out, before it takes effect. */
  private leaving: (() => void) | null = null;
  private buffering = false;
  private quanta = 0;

  constructor() {
    super();
    this.port.onmessage = ({ data }: MessageEvent<ToWorklet>) => this.onCommand(data);
    void createSignalsmithStretch().then((wasm) => {
      wasm._main();
      const stretcher = new Stretcher(wasm, this.ring, sampleRate);
      stretcher.reset(this.position);
      this.stretcher = stretcher;
    });
  }

  private get position(): number {
    return this.resampling || !this.stretcher ? this.at : this.stretcher.position;
  }

  private moveTo(frame: number) {
    this.at = frame;
    this.stretcher?.reset(frame);
    this.primed = false;
  }

  /** After the sound has faded out within one quantum, if there is any. */
  private quietly(action: () => void) {
    const pending = this.leaving;
    if (pending) {
      this.leaving = () => {
        pending();
        action();
      };
    } else if (this.playing && this.startAt === null && !this.buffering) {
      this.leaving = action;
    } else {
      action();
    }
  }

  private onCommand(m: ToWorklet) {
    switch (m.type) {
      case "pcm":
        this.pcm = m.port;
        this.pcm.onmessage = ({ data }: MessageEvent<PcmMessage>) => {
          if (data.place !== this.place || !this.loaded) return;
          if ("eos" in data) this.ring.eos = true;
          else this.ring.write(data.left, data.right);
        };
        return;
      case "load":
        this.gen = m.gen;
        this.place = m.gen;
        this.loaded = true;
        this.total = Infinity;
        this.playing = false;
        this.startAt = null;
        this.leaving = null;
        this.resampling = false;
        this.ring.reset(0);
        this.moveTo(0);
        return;
      case "opened":
        if (m.gen === this.gen) this.total = m.frames;
        return;
      case "seek":
        this.quietly(() => this.seek(m.gen, m.frame));
        return;
      case "play": {
        const start = () => {
          this.playing = true;
          this.startAt = m.at !== null && m.at > currentFrame ? m.at : null;
          this.primed = false;
          this.fadeIn = this.startAt === null && this.position > 0 ? FADE_IN : 0;
        };
        // A pause or a seek still fading out comes first.
        if (this.leaving) this.quietly(start);
        else start();
        return;
      }
      case "pause":
        this.quietly(() => {
          this.playing = false;
          this.startAt = null;
          this.report();
        });
        return;
      case "rate":
        this.rate = m.rate;
        this.preservesPitch = m.preservesPitch;
        return;
      case "unload":
        this.loaded = false;
        this.playing = false;
        this.leaving = null;
        this.ring.reset(0);
        return;
    }
  }

  private seek(gen: number, frame: number) {
    // The audio is here already: only the position moves.
    const here = frame >= this.ring.start && frame <= this.ring.end - sampleRate / 2;
    this.gen = gen;
    if (!here) {
      this.ring.reset(frame);
      this.place = gen;
    }
    this.moveTo(frame);
    this.fadeIn = frame > 0 ? FADE_IN : 0;
    this.request(!here);
    this.report();
  }

  private request(jump: boolean) {
    const message: PcmRequest = { place: this.place, frame: Math.floor(this.position), jump };
    this.pcm?.postMessage(message);
  }

  private report(rate = 0, offset = 0) {
    const message: FromWorklet = {
      type: "position",
      gen: this.gen,
      time: (currentFrame + offset) / sampleRate,
      frame: this.position,
      rate,
      buffering: this.buffering,
    };
    this.port.postMessage(message);
  }

  process(_inputs: Float32Array[][], outputs: Float32Array[][]): boolean {
    const out = outputs[0];
    const n = out[0].length;
    if (!this.loaded || !this.playing || !this.stretcher) return true;

    let offset = 0;
    if (this.startAt !== null) {
      const wait = this.startAt - currentFrame;
      if (wait > 0) this.prime(wait, n);
      if (wait >= n) return true;
      offset = Math.max(0, wait);
      this.startAt = null;
      if (this.primed) this.stretcher.begin();
      this.primed = false;
    }

    const count = n - offset;
    const parts = offset ? out.map((c) => c.subarray(offset)) : out;
    if (!this.render(parts, count)) {
      if (!this.buffering) {
        this.buffering = true;
        this.fadeIn = FADE_IN;
        this.report();
        this.request(false);
      }
      const { leaving } = this;
      this.leaving = null;
      leaving?.();
      return true;
    }
    const resumed = this.buffering;
    this.buffering = false;

    if (this.fadeIn > 0) {
      for (let i = 0; i < count && this.fadeIn > 0; i++, this.fadeIn--) {
        const g = 1 - this.fadeIn / FADE_IN;
        parts[0][i] *= g;
        parts[1][i] *= g;
      }
    }
    if (this.leaving) {
      for (let i = 0; i < count; i++) {
        const g = 1 - (i + 1) / count;
        parts[0][i] *= g;
        parts[1][i] *= g;
      }
      const { leaving } = this;
      this.leaving = null;
      leaving();
      return true;
    }

    if (this.position >= this.total) {
      this.playing = false;
      this.report();
      this.port.postMessage({ type: "ended", gen: this.gen } satisfies FromWorklet);
      return true;
    }
    this.quanta++;
    if (resumed || offset || this.quanta % REPORT_QUANTA === 0) this.report(this.rate, n);
    if (this.quanta % REQUEST_QUANTA === 0) this.request(false);
    return true;
  }

  /** A stretched start must sound right from its first frame: the engine runs ahead of it. */
  private prime(wait: number, n: number) {
    const s = this.stretcher as Stretcher;
    if (!this.preservesPitch || this.resampling) return;
    if (this.primed) {
      s.runSilent(Math.min(n, wait), this.rate);
      return;
    }
    if (isUnity(this.rate)) return;
    const before = wait - s.outputLatency;
    if (before < 0 || before >= n) return;
    if (!s.primeAhead(this.rate)) return;
    this.primed = true;
    s.runSilent(n - before, this.rate);
  }

  /** False: the audio isn't here yet. */
  private render(out: Float32Array[], n: number): boolean {
    const s = this.stretcher as Stretcher;
    const resample = !this.preservesPitch && !isUnity(this.rate);
    if (resample !== this.resampling) {
      const at = this.position;
      this.resampling = resample;
      this.at = at;
      if (!resample) s.reset(at);
    }
    if (!resample) {
      if (!s.ready(n, this.rate)) return false;
      if (out[0].length === n) s.render(out, n, this.preservesPitch ? this.rate : 1);
      return true;
    }
    if (!this.ring.has(Math.ceil(this.at + n * this.rate) + 32)) return false;
    const table = sincTable(this.rate);
    for (let c = 0; c < 2; c++) {
      const read = (i: number) => this.ring.sample(c, i);
      for (let i = 0; i < n; i++) out[c][i] = sincAt(table, this.at + i * this.rate, read);
    }
    this.at += n * this.rate;
    return true;
  }
}

registerProcessor("moodify-deck", DeckProcessor);
