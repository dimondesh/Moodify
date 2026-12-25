/**
 * A remote file read by byte ranges while it downloads: one request at a time,
 * front to back, restarted where a read asks for bytes that are far off (a
 * seek). A lost connection is picked up again with a growing delay.
 */
const RETRY_WINDOW_MS = 60_000;
/** A read this close ahead of the download waits for it. */
const NEAR_BYTES = 256 * 1024;

interface Waiter {
  from: number;
  to: number;
  resolve: (bytes: Uint8Array) => void;
  reject: (error: Error) => void;
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export class RangeLoader {
  size = 0;
  private data = new Uint8Array(0);
  /** Downloaded [from, to), sorted, never touching. */
  private have: [number, number][] = [];
  private waiters: Waiter[] = [];
  private stream: { at: number; abort: AbortController } | null = null;
  private failure: Error | null = null;
  private closed = false;
  private readonly url: string;
  private readonly onProgress: () => void;

  constructor(url: string, onProgress: () => void) {
    this.url = url;
    this.onProgress = onProgress;
  }

  /** The whole file is here already (a download). */
  static whole(bytes: Uint8Array): RangeLoader {
    const loader = new RangeLoader("", () => {});
    loader.data = bytes;
    loader.size = bytes.length;
    loader.have = [[0, bytes.length]];
    return loader;
  }

  /** Fails at once when the file can't be reached. */
  async open(): Promise<void> {
    const abort = new AbortController();
    this.stream = { at: 0, abort };
    const response = await fetch(this.url, { signal: abort.signal, credentials: "omit" });
    if (!response.ok || !response.body) throw new Error(`HTTP ${response.status}`);
    this.size = Number(response.headers.get("content-length")) || 0;
    if (!this.size) {
      this.data = new Uint8Array(await response.arrayBuffer());
      this.size = this.data.length;
      this.have = [[0, this.size]];
      return;
    }
    this.data = new Uint8Array(this.size);
    void this.follow(response.body, this.stream);
  }

  /** End of the downloaded stretch that starts at (or covers) `from`. */
  availableTo(from: number): number {
    const range = this.have.find(([a, b]) => a <= from && from <= b);
    return range ? range[1] : from;
  }

  read(from: number, length: number): Promise<Uint8Array> {
    const to = Math.min(this.size, from + length);
    if (this.availableTo(from) >= to) return Promise.resolve(this.data.subarray(from, to));
    if (this.failure) return Promise.reject(this.failure);
    return new Promise((resolve, reject) => {
      this.waiters.push({ from, to, resolve, reject });
      const at = this.stream?.at ?? -1;
      if (at < 0 || from < at || from > at + NEAR_BYTES) this.request(from);
    });
  }

  close() {
    this.closed = true;
    this.stream?.abort.abort();
    this.stream = null;
    this.waiters = [];
  }

  /** Download from the first missing byte at or after `from` (else the first gap there is). */
  private request(from: number) {
    this.stream?.abort.abort();
    this.stream = null;
    let at = this.availableTo(from);
    if (at >= this.size) at = this.availableTo(0);
    if (at >= this.size) return;
    const stream = { at, abort: new AbortController() };
    this.stream = stream;
    void this.download(stream);
  }

  private async download(stream: { at: number; abort: AbortController }) {
    const deadline = Date.now() + RETRY_WINDOW_MS;
    for (let attempt = 0; this.stream === stream; attempt++) {
      try {
        const response = await fetch(this.url, {
          signal: stream.abort.signal,
          credentials: "omit",
          headers: { Range: `bytes=${stream.at}-` },
        });
        if (response.status !== 206 || !response.body) throw new Error(`HTTP ${response.status}`);
        void this.follow(response.body, stream);
        return;
      } catch (e) {
        if (this.stream !== stream || this.closed) return;
        if (Date.now() > deadline) {
          this.failure = e instanceof Error ? e : new Error(String(e));
          this.waiters.splice(0).forEach((w) => w.reject(this.failure as Error));
          return;
        }
        await sleep(Math.min(8000, 500 * 2 ** attempt));
      }
    }
  }

  private async follow(
    body: ReadableStream<Uint8Array>,
    stream: { at: number; abort: AbortController },
  ) {
    const reader = body.getReader();
    try {
      while (this.stream === stream) {
        const { done, value } = await reader.read();
        if (done || this.stream !== stream) break;
        this.data.set(value.subarray(0, this.size - stream.at), stream.at);
        this.add(stream.at, Math.min(this.size, stream.at + value.length));
        stream.at += value.length;
        this.settle();
        // The rest of this stretch came with an earlier request.
        if (this.availableTo(stream.at) > stream.at) break;
      }
    } catch {
      // Lost: asked again below.
    }
    if (this.stream !== stream || this.closed) return;
    this.request(stream.at);
  }

  private add(from: number, to: number) {
    const all = [...this.have, [from, to] as [number, number]].sort((a, b) => a[0] - b[0]);
    this.have = [];
    for (const range of all) {
      const last = this.have[this.have.length - 1];
      if (last && range[0] <= last[1]) last[1] = Math.max(last[1], range[1]);
      else this.have.push([range[0], range[1]]);
    }
    this.onProgress();
  }

  private settle() {
    this.waiters = this.waiters.filter((w) => {
      if (this.availableTo(w.from) < w.to) return true;
      w.resolve(this.data.subarray(w.from, w.to));
      return false;
    });
  }
}
