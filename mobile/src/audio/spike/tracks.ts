export type SpikeTrack = {
  id: string;
  title: string;
  artist: string;
  artwork?: string;
  hlsUrl: string;
  instrumentalUrl?: string;
  duration: number;
};

type ApiImage = { size: number; url: string };
type ApiSong = {
  _id: string;
  title: string;
  artist?: ({ name?: string } | string)[];
  images?: ApiImage[];
  hlsUrl?: string;
  instrumentalUrl?: string;
  duration?: number;
};

export const API_URL = process.env.EXPO_PUBLIC_API_URL ?? 'http://localhost:5002/api';

const pickImage = (images?: ApiImage[]) =>
  images?.slice().sort((a, b) => b.size - a.size).find((i) => i.size <= 640)?.url;

/**
 * Trending is public and populates artists and images; /songs/:id is public
 * too and is the only one of the two that carries hlsUrl / instrumentalUrl.
 */
export async function loadSpikeTracks(limit = 4): Promise<SpikeTrack[]> {
  const res = await fetch(`${API_URL}/songs/trending`);
  if (!res.ok) throw new Error(`trending: HTTP ${res.status}`);
  const trending = ((await res.json()) as ApiSong[]).slice(0, limit);
  const full = await Promise.all(
    trending.map(async (s) => {
      const r = await fetch(`${API_URL}/songs/${s._id}`);
      if (!r.ok) throw new Error(`song ${s._id}: HTTP ${r.status}`);
      const body = (await r.json()) as ApiSong | { song: ApiSong };
      return 'song' in body ? body.song : body;
    }),
  );
  return trending
    .map((s, i): SpikeTrack | null => {
      const f = full[i];
      if (!f.hlsUrl) return null;
      return {
        id: s._id,
        title: s.title,
        artist: (s.artist ?? [])
          .map((a) => (typeof a === 'string' ? a : (a.name ?? '')))
          .filter(Boolean)
          .join(', '),
        artwork: pickImage(s.images),
        hlsUrl: f.hlsUrl,
        instrumentalUrl: f.instrumentalUrl,
        duration: s.duration ?? f.duration ?? 0,
      };
    })
    .filter((t): t is SpikeTrack => t !== null);
}

/**
 * Download a VOD media playlist's segments and join them into one MPEG-TS
 * buffer. FFmpeg then plays it as a regular file, which (unlike the HLS path
 * in react-native-audio-api 1.0.2) supports playbackRate and reports `ended`.
 */
export async function downloadHlsAsTs(playlistUrl: string): Promise<{ data: ArrayBuffer; ms: number; segments: number }> {
  const t0 = Date.now();
  const text = await (await fetch(playlistUrl)).text();
  const base = playlistUrl.slice(0, playlistUrl.lastIndexOf('/') + 1);
  const uris = text
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith('#'));
  if (uris.some((u) => u.endsWith('.m3u8'))) throw new Error('master playlists with variants are not handled in the spike');
  const parts = await Promise.all(
    uris.map(async (u) => {
      const r = await fetch(u.startsWith('http') ? u : base + u);
      if (!r.ok) throw new Error(`segment ${u}: HTTP ${r.status}`);
      return new Uint8Array(await r.arrayBuffer());
    }),
  );
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let off = 0;
  for (const p of parts) {
    out.set(p, off);
    off += p.length;
  }
  return { data: out.buffer, ms: Date.now() - t0, segments: uris.length };
}

/**
 * Extract the AAC elementary stream (ADTS frames) from MPEG-TS. Memory and
 * local-file sources go through the iOS system decoder, which reads ADTS but
 * not MPEG-TS. Audio PES is recognised by stream_id 0xC0–0xDF.
 */
export function tsToAdts(ts: ArrayBuffer): ArrayBuffer {
  const b = new Uint8Array(ts);
  const chunks: Uint8Array[] = [];
  let audioPid = -1;
  let total = 0;
  for (let i = 0; i + 188 <= b.length; i += 188) {
    if (b[i] !== 0x47) throw new Error(`TS sync lost at ${i}`);
    const pusi = (b[i + 1] & 0x40) !== 0;
    const pid = ((b[i + 1] & 0x1f) << 8) | b[i + 2];
    const afc = (b[i + 3] >> 4) & 3;
    if (afc === 0 || afc === 2) continue; // no payload
    let p = i + 4;
    if (afc === 3) p += 1 + b[i + 4];
    const end = i + 188;
    if (p >= end) continue;
    if (pusi && b[p] === 0 && b[p + 1] === 0 && b[p + 2] === 1) {
      const streamId = b[p + 3];
      if (streamId < 0xc0 || streamId > 0xdf) continue;
      if (audioPid === -1) audioPid = pid;
      if (pid !== audioPid) continue;
      p += 9 + b[p + 8]; // skip PES header
    } else if (pid !== audioPid) {
      continue;
    }
    if (p < end) {
      chunks.push(b.subarray(p, end));
      total += end - p;
    }
  }
  const out = new Uint8Array(total);
  let off = 0;
  for (const c of chunks) {
    out.set(c, off);
    off += c.length;
  }
  return out.buffer;
}
