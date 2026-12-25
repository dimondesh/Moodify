/** A deck's downloads and AAC decoding, off the page's thread: .m4a bytes → PCM at the context's rate. */
import {
  OFFLINE_PREFIX,
  type FromWorker,
  type PcmMessage,
  type PcmRequest,
  type ToWorker,
} from "./deckMessages";
import { parseMoov, readBoxHeader, type M4aTrack } from "./m4a";
import { RangeLoader } from "./rangeLoader";
import { SINC_HALF, sincAt, sincTable } from "./sinc";

/** Decoded this far ahead of the sound (the worklet's ring holds more). */
const AHEAD_SEC = 30;
const MAX_QUEUE = 24;
/** AAC frames decoded before the wanted one (each overlaps the one before it). */
const PREROLL = 2;

const scope = self as unknown as {
  postMessage(message: FromWorker): void;
  onmessage: ((event: MessageEvent<ToWorker>) => void) | null;
};

let pcm: MessagePort;
let contextRate = 44100;
let offlineCache = "";
let session: Session | null = null;

async function openLoader(url: string, onProgress: () => void): Promise<RangeLoader> {
  if (url.startsWith(OFFLINE_PREFIX)) {
    const cache = await caches.open(offlineCache);
    const hit = await cache.match(url.slice(OFFLINE_PREFIX.length), { ignoreVary: true });
    if (!hit?.ok) throw new Error("not downloaded");
    return RangeLoader.whole(new Uint8Array(await hit.arrayBuffer()));
  }
  const loader = new RangeLoader(url, onProgress);
  await loader.open();
  return loader;
}

async function readTrack(loader: RangeLoader): Promise<M4aTrack> {
  for (let at = 0; at + 8 <= loader.size; ) {
    const head = await loader.read(at, 16);
    const { type, size } = readBoxHeader(new DataView(head.buffer, head.byteOffset, head.byteLength));
    if (type === "moov") return parseMoov((await loader.read(at + 8, size - 8)).slice());
    if (size < 8) break;
    at += size;
  }
  throw new Error("m4a: no moov");
}

/** File-rate PCM → context rate, without a seam between chunks. */
class Resampler {
  private readonly step: number;
  private readonly table: Float32Array;
  private buffers: [Float32Array, Float32Array] = [new Float32Array(0), new Float32Array(0)];
  /** File frame of buffers[·][0]. */
  private base = 0;
  /** Next output frame (context rate). */
  private next = 0;

  constructor(fileRate: number) {
    this.step = fileRate / contextRate;
    this.table = sincTable(this.step);
  }

  /** Input the output frame `frame` needs starts here. */
  reset(frame: number): number {
    this.next = frame;
    this.base = Math.floor(frame * this.step) - SINC_HALF;
    this.buffers = [new Float32Array(0), new Float32Array(0)];
    return this.base;
  }

  push(input: [Float32Array, Float32Array], last: boolean): [Float32Array, Float32Array] {
    const tail = last ? SINC_HALF * 2 : 0;
    this.buffers = this.buffers.map((old, c) => {
      const joined = new Float32Array(old.length + input[c].length + tail);
      joined.set(old);
      joined.set(input[c], old.length);
      return joined;
    }) as [Float32Array, Float32Array];
    const end = this.base + this.buffers[0].length;
    const count = Math.max(0, Math.ceil((end - SINC_HALF) / this.step) - this.next);
    const out = this.buffers.map((buffer) => {
      const read = (i: number) => buffer[i - this.base] ?? 0;
      const channel = new Float32Array(count);
      for (let i = 0; i < count; i++) {
        channel[i] = sincAt(this.table, (this.next + i) * this.step, read);
      }
      return channel;
    }) as [Float32Array, Float32Array];
    this.next += count;
    const drop = Math.max(0, Math.min(Math.floor(this.next * this.step) - SINC_HALF - this.base, this.buffers[0].length));
    this.buffers = this.buffers.map((b) => b.slice(drop)) as [Float32Array, Float32Array];
    this.base += drop;
    return out;
  }
}

class Session {
  private readonly gen: number;
  private place: number;
  private readonly url: string;
  private closed = false;
  private loader: RangeLoader | null = null;
  private track: M4aTrack | null = null;
  private decoder: AudioDecoder | null = null;
  private resampler: Resampler | null = null;
  /** Track length in context frames. */
  private total = 0;
  /** Next AAC frame to decode. */
  private index = 0;
  /** The file frame that goes out next; decoded ones before it are dropped. */
  private wanted = 0;
  /** Track frame (context rate) after the last one sent. */
  private sent = 0;
  private heard = 0;
  private wake: (() => void) | null = null;
  private lastProgress = 0;

  constructor(gen: number, url: string) {
    this.gen = gen;
    this.place = gen;
    this.url = url;
    void this.run();
  }

  close() {
    this.closed = true;
    this.loader?.close();
    if (this.decoder && this.decoder.state !== "closed") this.decoder.close();
    this.poke();
  }

  request({ place, frame, jump }: PcmRequest) {
    if (jump ? place < this.place : place !== this.place) return;
    this.heard = frame;
    if (jump) {
      // Decoder output of the old place is dropped.
      this.place = place;
      if (this.track) this.jump(frame);
    }
    this.progress();
    this.poke();
  }

  private poke() {
    this.wake?.();
    this.wake = null;
  }

  private jump(frame: number) {
    const { track, decoder } = this;
    if (!track || !decoder) return;
    const { skip, frameLength, sizes, sampleRate } = track;
    if (decoder.state === "configured") decoder.reset();
    decoder.configure({
      codec: track.codec,
      sampleRate,
      numberOfChannels: track.channels,
      description: track.description,
    });
    this.sent = frame;
    this.wanted = frame;
    if (this.resampler) {
      // It looks back a little; before the file's first frame there is silence.
      const from = this.resampler.reset(frame);
      this.wanted = Math.max(-skip, from);
      const lead = this.wanted - from;
      if (lead > 0) this.resampler.push([new Float32Array(lead), new Float32Array(lead)], false);
    }
    this.index = Math.min(
      sizes.length,
      Math.max(0, Math.floor((this.wanted + skip) / frameLength) - PREROLL),
    );
  }

  private async run() {
    try {
      this.loader = await openLoader(this.url, () => this.progress());
      if (this.closed) {
        this.loader.close();
        return;
      }
      const track = await readTrack(this.loader);
      if (this.closed) return;
      const { sampleRate, frames } = track;
      if (sampleRate !== contextRate) this.resampler = new Resampler(sampleRate);
      this.total = Math.floor((frames * contextRate) / sampleRate);
      const decoder = this.newDecoder();
      this.track = track;
      this.decoder = decoder;
      this.jump(this.heard);
      scope.postMessage({ type: "opened", gen: this.gen, frames: this.total });
      this.progress();
      await this.decodeAll(track, decoder, this.loader);
    } catch (e) {
      if (this.closed) return;
      this.close();
      scope.postMessage({
        type: "error",
        gen: this.gen,
        message: e instanceof Error ? e.message : String(e),
      });
    }
  }

  private newDecoder(): AudioDecoder {
    const decoder = new AudioDecoder({
      output: (data) => this.onDecoded(data),
      error: (e) => {
        if (this.closed) return;
        this.close();
        scope.postMessage({ type: "error", gen: this.gen, message: `decoder: ${e.message}` });
      },
    });
    decoder.ondequeue = () => this.poke();
    return decoder;
  }

  private async decodeAll(track: M4aTrack, decoder: AudioDecoder, loader: RangeLoader) {
    const { sizes, offsets, frameLength, sampleRate } = track;
    while (!this.closed) {
      const place = this.place;
      if (this.index >= sizes.length) {
        // The last frames come out on a flush; then only a jump goes on.
        await decoder.flush().catch(() => {});
        if (this.place === place && !this.closed) {
          this.finish();
          while (this.place === place && !this.closed) await this.sleep();
        }
        continue;
      }
      if (
        this.sent > this.heard + AHEAD_SEC * contextRate ||
        decoder.decodeQueueSize >= MAX_QUEUE
      ) {
        await this.sleep();
        continue;
      }
      const index = this.index;
      const data = await loader.read(offsets[index], sizes[index]);
      if (this.closed || this.place !== place) continue;
      this.index++;
      decoder.decode(
        new EncodedAudioChunk({
          type: "key",
          timestamp: Math.round((index * frameLength * 1e6) / sampleRate),
          data,
        }),
      );
    }
  }

  private sleep() {
    return new Promise<void>((resolve) => (this.wake = resolve));
  }

  private onDecoded(data: AudioData) {
    if (!this.track) return;
    const { skip, sampleRate, frames } = this.track;
    const from = Math.round((data.timestamp * sampleRate) / 1e6) - skip;
    const drop = Math.max(0, this.wanted - from);
    const count = Math.min(data.numberOfFrames, frames - from) - drop;
    if (this.closed || count <= 0) {
      data.close();
      return;
    }
    const read = (planeIndex: number) => {
      const plane = new Float32Array(count);
      data.copyTo(plane, { planeIndex, format: "f32-planar", frameOffset: drop, frameCount: count });
      return plane;
    };
    const left = read(0);
    const right = data.numberOfChannels > 1 ? read(1) : left.slice();
    data.close();
    this.wanted = from + drop + count;
    this.send(this.resampler ? this.resampler.push([left, right], false) : [left, right]);
  }

  private send([left, right]: [Float32Array, Float32Array]) {
    const room = this.total - this.sent;
    if (left.length > room) {
      left = left.slice(0, room);
      right = right.slice(0, room);
    }
    if (!left.length) return;
    this.sent += left.length;
    const message: PcmMessage = { place: this.place, left, right };
    pcm.postMessage(message, [left.buffer, right.buffer]);
  }

  private finish() {
    if (this.resampler) {
      this.send(this.resampler.push([new Float32Array(0), new Float32Array(0)], true));
    }
    pcm.postMessage({ place: this.place, eos: true } satisfies PcmMessage);
  }

  /** How far from the sound on the file is downloaded. */
  private progress() {
    if (!this.track || !this.loader) return;
    const now = Date.now();
    const { offsets, sizes, frameLength, sampleRate } = this.track;
    const at = Math.min(
      sizes.length - 1,
      Math.floor((this.heard * sampleRate) / contextRate / frameLength),
    );
    const to = this.loader.availableTo(offsets[at]);
    const all = to >= offsets[sizes.length - 1] + sizes[sizes.length - 1];
    if (!all && now - this.lastProgress < 250) return;
    this.lastProgress = now;
    let lo = at;
    let hi = sizes.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (offsets[mid] + sizes[mid] <= to) lo = mid + 1;
      else hi = mid;
    }
    scope.postMessage({
      type: "downloaded",
      gen: this.gen,
      to: all ? null : (lo * frameLength) / sampleRate,
    });
  }
}

scope.onmessage = ({ data }) => {
  if (data.type === "init") {
    pcm = data.port;
    contextRate = data.sampleRate;
    offlineCache = data.offlineCache;
    pcm.onmessage = (event: MessageEvent<PcmRequest>) => session?.request(event.data);
    return;
  }
  session?.close();
  session = data.type === "open" ? new Session(data.gen, data.url) : null;
};
