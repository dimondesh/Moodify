/** Decoded stereo audio around the playing position, addressed by the track's own frame number. */
export class PcmRing {
  readonly channels: [Float32Array, Float32Array];
  /** Frames [start, end) are here. */
  start = 0;
  end = 0;
  /** Nothing follows `end`: past it is silence. */
  eos = false;
  private readonly capacity: number;

  constructor(capacity: number) {
    this.capacity = capacity;
    this.channels = [new Float32Array(capacity), new Float32Array(capacity)];
  }

  reset(frame: number) {
    this.start = frame;
    this.end = frame;
    this.eos = false;
  }

  write(left: Float32Array, right: Float32Array) {
    const at = this.end % this.capacity;
    const first = Math.min(left.length, this.capacity - at);
    [left, right].forEach((data, c) => {
      this.channels[c].set(data.subarray(0, first), at);
      if (first < data.length) this.channels[c].set(data.subarray(first), 0);
    });
    this.end += left.length;
    this.start = Math.max(this.start, this.end - this.capacity);
  }

  has(frame: number): boolean {
    return this.eos || frame <= this.end;
  }

  sample(channel: number, frame: number): number {
    return frame >= this.start && frame < this.end
      ? this.channels[channel][frame % this.capacity]
      : 0;
  }

  /** Frames from `from` into `out`; silence where there is no audio. */
  copy(channel: number, from: number, out: Float32Array) {
    const lo = Math.max(from, this.start);
    const hi = Math.min(from + out.length, this.end);
    if (lo >= hi) {
      out.fill(0);
      return;
    }
    out.fill(0, 0, lo - from);
    out.fill(0, hi - from);
    const data = this.channels[channel];
    const at = lo % this.capacity;
    const count = hi - lo;
    const first = Math.min(count, this.capacity - at);
    out.set(data.subarray(at, at + first), lo - from);
    if (first < count) out.set(data.subarray(0, count - first), lo - from + first);
  }
}
