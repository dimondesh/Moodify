// MusicBrainz search, without a key: at most one request a second and a generic User-Agent
// (no personal data). The caller caches the answers.

const BASE = "https://musicbrainz.org/ws/2";
const USER_AGENT = "Moodify/1.0 (genre lookup)";
const MIN_INTERVAL_MS = 1100;
const TIMEOUT_MS = 30_000;
const MAX_TRIES = 5;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
let nextAt = 0;

const get = async (path, query) => {
  const url = `${BASE}/${path}?${new URLSearchParams({ query, fmt: "json", limit: "10" })}`;
  for (let attempt = 1; ; attempt++) {
    await sleep(Math.max(0, nextAt - Date.now()));
    nextAt = Date.now() + MIN_INTERVAL_MS;
    try {
      const response = await fetch(url, {
        headers: { "User-Agent": USER_AGENT },
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      if (response.ok) return await response.json();
      throw new Error(`MusicBrainz ${response.status}`);
    } catch (error) {
      if (attempt === MAX_TRIES) throw error;
      // 503 is how it says "slow down".
      await sleep(attempt * 3000);
    }
  }
};

const phrase = (text) => `"${String(text).replace(/["\\]/g, "\\$&")}"`;

/** Only what the matching reads: the full answers are large. */
const slim = ({ id, name, title, tags, aliases, "artist-credit": credit }) => ({
  id,
  name,
  title,
  tags: tags?.map(({ name, count }) => ({ name, count })),
  aliases: aliases?.map(({ name }) => ({ name })),
  "artist-credit": credit?.map((c) => ({
    name: c.name,
    artist: { id: c.artist?.id, name: c.artist?.name },
  })),
});

export const searchArtist = async (name) =>
  (await get("artist", `artist:${phrase(name)}`)).artists.map(slim);

export const searchReleaseGroup = async (title, artist) =>
  (await get("release-group", `releasegroup:${phrase(title)} AND artist:${phrase(artist)}`))[
    "release-groups"
  ].map(slim);
