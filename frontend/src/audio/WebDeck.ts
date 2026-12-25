import { DeckTone } from "@moodify/shared/audio/DeckTone";
import type { GraphContext, GraphNode } from "@moodify/shared/audio/graph";
import type { DeckState, EngineDeck } from "@moodify/shared/audio/types";
import { OFFLINE_MEDIA_CACHE } from "@/lib/offlineCacheNames";
import type { FromWorker, FromWorklet, ToWorker, ToWorklet } from "./deckMessages";

let generation = 0;

/**
 * One playback deck of the desktop app: a worker downloads and decodes the
 * .m4a (WebCodecs), a worklet plays it (tempo with the pitch kept, starts on
 * the exact sample). The strip after it is DeckTone, as on mobile.
 */
export class WebDeck extends DeckTone implements EngineDeck {
  readonly name: string;
  state: DeckState = "empty";
  buffering = false;
  error: string | null = null;
  url: string | null = null;
  duration = 0;

  private readonly ctx: AudioContext;
  private readonly onChange: () => void;
  private readonly node: AudioWorkletNode;
  private readonly worker: Worker;
  /** The load whose answers count; `gen` moves on with every seek too. */
  private loadGen = 0;
  private gen = 0;
  private rate = 1;
  /** While loading: play as soon as it is open, from `startPos`. */
  private wantPlay = false;
  private startPos = 0;
  /** Where the sound was at a moment of the context clock, and how fast it moves. */
  private heard = { time: 0, position: 0, rate: 0 };
  /** A seek (or a stop) whose report isn't back yet. */
  private target: number | null = null;
  private downloadedTo: number | null = 0;

  /** The context must have the worklet module already. */
  constructor(
    ctx: AudioContext,
    name: string,
    destination: GraphNode,
    onChange: () => void,
    tailBus?: GraphNode,
  ) {
    super(ctx as unknown as GraphContext, destination, tailBus);
    this.ctx = ctx;
    this.name = name;
    this.onChange = onChange;
    this.node = new AudioWorkletNode(ctx, "moodify-deck", {
      numberOfInputs: 0,
      outputChannelCount: [2],
    });
    this.node.connect(this.input as unknown as AudioNode);
    this.node.port.onmessage = (e: MessageEvent<FromWorklet>) => this.onWorklet(e.data);
    this.worker = new Worker(new URL("./deckWorker.ts", import.meta.url), { type: "module" });
    this.worker.onmessage = (e: MessageEvent<FromWorker>) => this.onWorker(e.data);
    const { port1, port2 } = new MessageChannel();
    this.toWorklet({ type: "pcm", port: port1 }, [port1]);
    this.toWorker(
      {
        type: "init",
        port: port2,
        sampleRate: ctx.sampleRate,
        offlineCache: OFFLINE_MEDIA_CACHE,
      },
      [port2],
    );
  }

  private toWorklet(message: ToWorklet, transfer: Transferable[] = []) {
    this.node.port.postMessage(message, transfer);
  }

  private toWorker(message: ToWorker, transfer: Transferable[] = []) {
    this.worker.postMessage(message, transfer);
  }

  load(source: string) {
    this.unload();
    this.resetTone();
    this.url = source;
    this.state = "loading";
    this.loadGen = this.gen = ++generation;
    this.toWorklet({ type: "load", gen: this.gen });
    this.toWorker({ type: "open", gen: this.gen, url: source });
    this.onChange();
  }

  private onWorker(m: FromWorker) {
    if (m.gen !== this.loadGen || this.state === "empty") return;
    if (m.type === "downloaded") {
      this.downloadedTo = m.to;
      return;
    }
    if (m.type === "error") {
      this.toWorklet({ type: "unload" });
      this.target = this.position;
      this.state = "error";
      this.error = m.message;
      this.buffering = false;
      this.wantPlay = false;
      this.onChange();
      return;
    }
    this.duration = m.frames / this.ctx.sampleRate;
    this.toWorklet({ type: "opened", gen: m.gen, frames: m.frames });
    const { startPos, wantPlay } = this;
    this.startPos = 0;
    this.wantPlay = false;
    this.state = "ready";
    if (startPos > 0) this.seek(startPos);
    else this.onChange();
    // The listener may have reused the deck.
    if (wantPlay && (this.state as DeckState) === "ready" && this.loadGen === m.gen) this.play();
  }

  private onWorklet(m: FromWorklet) {
    if (m.gen !== this.gen || this.state === "empty" || this.state === "loading") return;
    if (m.type === "ended") {
      if (this.state !== "playing") return;
      this.state = "ended";
      this.target = this.duration;
      this.onChange();
      return;
    }
    this.target = null;
    this.heard = { time: m.time, position: m.frame / this.ctx.sampleRate, rate: m.rate };
    if (m.buffering !== this.buffering) {
      this.buffering = m.buffering;
      this.onChange();
    }
  }

  get starting(): boolean {
    return this.state === "loading" && this.wantPlay;
  }

  get bufferedAhead(): number {
    if (this.downloadedTo === null) return Infinity;
    return Math.max(0, this.downloadedTo - this.position);
  }

  get playbackRate(): number {
    return this.rate;
  }

  get position(): number {
    if (this.state === "loading") return this.startPos;
    if (this.target !== null) return this.target;
    const { time, position, rate } = this.heard;
    if (this.state !== "playing") return position;
    const now = position + (this.ctx.currentTime - time) * rate;
    return Math.max(0, Math.min(now, this.duration));
  }

  play(when?: number) {
    if (this.state === "loading") {
      this.wantPlay = true;
      void this.ctx.resume().catch(() => {});
      this.onChange();
      return;
    }
    if (this.state === "empty" || this.state === "error") return;
    // Like <audio>: play after the end starts the track over.
    if (this.state === "ended") this.move(0);
    void this.ctx.resume().catch(() => {});
    this.toWorklet({
      type: "play",
      at: when === undefined ? null : Math.round(when * this.ctx.sampleRate),
    });
    this.state = "playing";
    this.onChange();
  }

  pause() {
    if (this.state === "loading") {
      this.wantPlay = false;
      this.onChange();
      return;
    }
    if (this.state !== "playing") return;
    const at = this.position;
    this.toWorklet({ type: "pause" });
    this.heard = { time: 0, position: at, rate: 0 };
    this.state = "paused";
    this.onChange();
  }

  seek(seconds: number) {
    if (this.state === "loading") {
      this.startPos = Math.max(0, seconds);
      this.onChange();
      return;
    }
    if (this.state === "empty" || this.state === "error") return;
    this.move(Math.max(0, Math.min(seconds, this.duration)));
    if (this.state === "ended") this.state = "paused";
    this.onChange();
  }

  private move(target: number) {
    this.gen = ++generation;
    this.target = target;
    this.toWorklet({
      type: "seek",
      gen: this.gen,
      frame: Math.round(target * this.ctx.sampleRate),
    });
  }

  setRate(rate: number, preservesPitch = false) {
    this.rate = rate;
    this.toWorklet({ type: "rate", rate, preservesPitch });
  }

  unload() {
    if (this.state !== "empty") {
      this.toWorklet({ type: "unload" });
      this.toWorker({ type: "close" });
    }
    this.state = "empty";
    this.url = null;
    this.error = null;
    this.buffering = false;
    this.wantPlay = false;
    this.startPos = 0;
    this.duration = 0;
    this.downloadedTo = 0;
    this.target = null;
    this.heard = { time: 0, position: 0, rate: 0 };
  }
}
