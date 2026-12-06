export type SpikeTrack = {
  id: string;
  title: string;
  artist: string;
  artwork?: string;
  audioUrl: string;
  instrumentalUrl?: string;
  duration: number;
};

type ApiImage = { size: number; url: string };
type ApiSong = {
  _id: string;
  title: string;
  artist?: ({ name?: string } | string)[];
  images?: ApiImage[];
  audioUrl?: string;
  instrumentalAudioUrl?: string;
  duration?: number;
};

export const API_URL = process.env.EXPO_PUBLIC_API_URL ?? 'http://localhost:5002/api';

const pickImage = (images?: ApiImage[]) =>
  images?.slice().sort((a, b) => b.size - a.size).find((i) => i.size <= 640)?.url;

/**
 * Trending is public and populates artists and images; /songs/:id is public
 * too and is the only one of the two that carries audioUrl / instrumentalAudioUrl.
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
      if (!f.audioUrl) return null;
      return {
        id: s._id,
        title: s.title,
        artist: (s.artist ?? [])
          .map((a) => (typeof a === 'string' ? a : (a.name ?? '')))
          .filter(Boolean)
          .join(', '),
        artwork: pickImage(s.images),
        audioUrl: f.audioUrl,
        instrumentalUrl: f.instrumentalAudioUrl ?? undefined,
        duration: s.duration ?? f.duration ?? 0,
      };
    })
    .filter((t): t is SpikeTrack => t !== null);
}
