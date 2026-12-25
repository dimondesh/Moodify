/** What the deck needs from an .m4a: where its AAC frames are and how the timeline starts. */
export interface M4aTrack {
  codec: string;
  /** AudioSpecificConfig. */
  description: Uint8Array;
  sampleRate: number;
  channels: number;
  /** PCM frames per AAC frame (1024). */
  frameLength: number;
  offsets: Float64Array;
  sizes: Uint32Array;
  /** Decoded frames before the track's 0:00 (encoder delay, from the edit list). */
  skip: number;
  /** Length in PCM frames, without the skipped ones. */
  frames: number;
}

interface Box {
  type: string;
  /** Contents: [start, end). */
  start: number;
  end: number;
}

/** Header of the top-level box at `offset` of `head`; `size` 0: to the end of the file. */
export function readBoxHeader(head: DataView): { type: string; size: number } {
  const type = String.fromCharCode(head.getUint8(4), head.getUint8(5), head.getUint8(6), head.getUint8(7));
  const size = head.getUint32(0);
  return { type, size: size === 1 ? Number(head.getBigUint64(8)) : size };
}

function boxes(v: DataView, start: number, end: number): Box[] {
  const out: Box[] = [];
  let at = start;
  while (at + 8 <= end) {
    const large = v.getUint32(at) === 1;
    const { type, size } = readBoxHeader(new DataView(v.buffer, v.byteOffset + at));
    const next = size === 0 ? end : at + size;
    if (next <= at || next > end) break;
    out.push({ type, start: at + (large ? 16 : 8), end: next });
    at = next;
  }
  return out;
}

/** AudioSpecificConfig out of an esds box. */
function decoderConfig(v: DataView, esds: Box): Uint8Array {
  let at = esds.start + 4;
  while (at < esds.end) {
    const tag = v.getUint8(at++);
    let length = 0;
    let byte: number;
    do {
      byte = v.getUint8(at++);
      length = (length << 7) | (byte & 0x7f);
    } while (byte & 0x80);
    if (tag === 5) return new Uint8Array(v.buffer, v.byteOffset + at, length).slice();
    // ES_Descriptor and DecoderConfigDescriptor: step inside, past their fields.
    if (tag === 3) at += 3;
    else if (tag === 4) at += 13;
    else at += length;
  }
  throw new Error("m4a: no decoder config");
}

/** `moov`: the box's contents (without its header). */
export function parseMoov(moov: Uint8Array): M4aTrack {
  const v = new DataView(moov.buffer, moov.byteOffset, moov.byteLength);
  const find = (parent: Box, ...path: string[]): Box | undefined => {
    let box: Box | undefined = parent;
    for (const type of path) box = box && boxes(v, box.start, box.end).find((b) => b.type === type);
    return box;
  };
  const need = (parent: Box, ...path: string[]): Box => {
    const box = find(parent, ...path);
    if (!box) throw new Error(`m4a: no ${path.join("/")}`);
    return box;
  };
  const root: Box = { type: "moov", start: 0, end: moov.byteLength };
  // A cover can be a (video) track of its own.
  const trak = boxes(v, 0, moov.byteLength).find(
    (b) => b.type === "trak" && v.getUint32(need(b, "mdia", "hdlr").start + 8) === 0x736f756e, // "soun"
  );
  if (!trak) throw new Error("m4a: no audio track");
  const mvhd = need(root, "mvhd");
  const movieScale = v.getUint32(mvhd.start + (v.getUint8(mvhd.start) === 1 ? 20 : 12));
  const mdhd = need(trak, "mdia", "mdhd");
  const timescale = v.getUint32(mdhd.start + (v.getUint8(mdhd.start) === 1 ? 20 : 12));

  const stbl = need(trak, "mdia", "minf", "stbl");
  const stsd = need(stbl, "stsd");
  const entry = boxes(v, stsd.start + 8, stsd.end)[0];
  if (entry?.type !== "mp4a") throw new Error(`m4a: codec ${entry?.type}`);
  const esds = boxes(v, entry.start + 28, entry.end).find((b) => b.type === "esds");
  if (!esds) throw new Error("m4a: no esds");
  const description = decoderConfig(v, esds);

  const stsz = need(stbl, "stsz");
  const fixed = v.getUint32(stsz.start + 4);
  const count = v.getUint32(stsz.start + 8);
  const sizes = new Uint32Array(count);
  for (let i = 0; i < count; i++) sizes[i] = fixed || v.getUint32(stsz.start + 12 + i * 4);

  const co64 = find(stbl, "co64");
  const stco = co64 ?? need(stbl, "stco");
  const chunks = v.getUint32(stco.start + 4);
  const chunkAt = (i: number) =>
    co64 ? Number(v.getBigUint64(stco.start + 8 + i * 8)) : v.getUint32(stco.start + 8 + i * 4);
  const stsc = need(stbl, "stsc");
  const runs = v.getUint32(stsc.start + 4);
  const offsets = new Float64Array(count);
  let sample = 0;
  let run = 0;
  for (let chunk = 0; chunk < chunks && sample < count; chunk++) {
    while (run + 1 < runs && v.getUint32(stsc.start + 8 + (run + 1) * 12) <= chunk + 1) run++;
    let at = chunkAt(chunk);
    for (let n = v.getUint32(stsc.start + 12 + run * 12); n > 0 && sample < count; n--) {
      offsets[sample] = at;
      at += sizes[sample++];
    }
  }

  const stts = need(stbl, "stts");
  const frameLength = v.getUint32(stts.start + 12);
  let frames = 0;
  for (let i = 0; i < v.getUint32(stts.start + 4); i++) {
    frames += v.getUint32(stts.start + 8 + i * 8) * v.getUint32(stts.start + 12 + i * 8);
  }

  let skip = 0;
  const elst = find(trak, "edts", "elst");
  if (elst) {
    const long = v.getUint8(elst.start) === 1;
    for (let i = 0; i < v.getUint32(elst.start + 4); i++) {
      const at = elst.start + 8 + i * (long ? 20 : 12);
      const length = long ? Number(v.getBigUint64(at)) : v.getUint32(at);
      const from = long ? Number(v.getBigInt64(at + 8)) : v.getInt32(at + 4);
      if (from < 0) continue; // An empty edit.
      skip = from;
      frames -= skip;
      // In the movie's timescale (often ms): it may only shorten the track.
      if (length > 0) frames = Math.min(frames, Math.round((length / movieScale) * timescale));
      break;
    }
  }

  return {
    codec: `mp4a.40.${description[0] >> 3}`,
    description,
    sampleRate: timescale,
    channels: v.getUint16(entry.start + 16),
    frameLength,
    offsets,
    sizes,
    skip,
    frames,
  };
}
