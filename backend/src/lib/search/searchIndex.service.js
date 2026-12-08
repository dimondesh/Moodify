/**
 * In-memory search index over the catalog (thousands of tracks, so it fits).
 * Rebuilt in the background when stale; lyrics are re-read only for songs whose
 * updatedAt changed.
 */
import { Song } from "../../models/song.model.js";
import { Album } from "../../models/album.model.js";
import { Artist } from "../../models/artist.model.js";
import { Playlist } from "../../models/playlist.model.js";
import { User } from "../../models/user.model.js";
import {
  findLyricsLine,
  isLyricsQuery,
  parseQuery,
  pickTop,
  rank,
  rankHits,
  swapLayout,
  toEntry,
  toLyricsEntry,
} from "./match.js";

const TTL_MS = 60 * 1000;
const LYRICS_BATCH = 500;

const lyricsCache = new Map(); // songId -> { version, entry }
let index = null;
let builtAt = 0;
let building = null;

async function refreshLyrics(songs) {
  const stale = new Map();
  const alive = new Set();
  for (const song of songs) {
    const id = String(song._id);
    const version = Number(song.updatedAt) || 0;
    alive.add(id);
    if (lyricsCache.get(id)?.version !== version) stale.set(id, version);
  }
  for (const id of lyricsCache.keys()) {
    if (!alive.has(id)) lyricsCache.delete(id);
  }

  const ids = [...stale.keys()];
  for (let i = 0; i < ids.length; i += LYRICS_BATCH) {
    const docs = await Song.find({ _id: { $in: ids.slice(i, i + LYRICS_BATCH) } })
      .select("lyrics")
      .lean();
    for (const doc of docs) {
      const id = String(doc._id);
      lyricsCache.set(id, {
        version: stale.get(id),
        entry: toLyricsEntry(doc.lyrics),
      });
    }
  }
}

async function build() {
  const [songs, albums, artists, playlists, users] = await Promise.all([
    Song.find().select("title artist playCount updatedAt").lean(),
    Album.find().select("title artist releaseYear").lean(),
    Artist.find().select("name").lean(),
    Playlist.find({ isPublic: true })
      .select("title description sourceName localizedNames")
      .lean(),
    User.find().select("fullName").lean(),
  ]);
  await refreshLyrics(songs);

  const artistNames = new Map(artists.map((a) => [String(a._id), a.name]));
  const namesOf = (ids) =>
    (ids ?? []).map((id) => artistNames.get(String(id))).filter(Boolean);

  // Artists are ordered by how much their tracks are played.
  const artistPlays = new Map();
  for (const song of songs) {
    for (const id of song.artist ?? []) {
      const key = String(id);
      artistPlays.set(key, (artistPlays.get(key) ?? 0) + (song.playCount ?? 0));
    }
  }

  return {
    songs: songs.map((s) =>
      toEntry(String(s._id), [s.title], namesOf(s.artist), s.playCount ?? 0),
    ),
    albums: albums.map((a) =>
      toEntry(String(a._id), [a.title], namesOf(a.artist), a.releaseYear ?? 0),
    ),
    artists: artists.map((a) =>
      toEntry(String(a._id), [a.name], [], artistPlays.get(String(a._id)) ?? 0),
    ),
    playlists: playlists.map((p) =>
      toEntry(
        String(p._id),
        [p.title, p.sourceName, ...Object.values(p.localizedNames ?? {})],
        [p.description],
      ),
    ),
    users: users.map((u) => toEntry(String(u._id), [u.fullName])),
  };
}

export function refreshSearchIndex() {
  building ??= build()
    .then((next) => {
      index = next;
      builtAt = Date.now();
      return next;
    })
    .finally(() => {
      building = null;
    });
  return building;
}

async function getIndex() {
  if (!index) return refreshSearchIndex();
  if (Date.now() - builtAt > TTL_MS) {
    refreshSearchIndex().catch((error) =>
      console.error("[SearchIndex] refresh failed:", error.message),
    );
  }
  return index;
}

/** Songs quoting the query, most played first: id -> lyric line. */
function searchLyrics(query, songs, skip) {
  const lines = new Map();
  if (!isLyricsQuery(query)) return lines;
  const hits = [];
  for (const song of songs) {
    const entry = lyricsCache.get(song.id)?.entry;
    if (!entry || skip.has(song.id)) continue;
    const line = findLyricsLine(query, entry);
    if (line) hits.push({ id: song.id, line, weight: song.weight });
  }
  hits.sort((a, b) => b.weight - a.weight);
  for (const hit of hits) lines.set(hit.id, hit.line);
  return lines;
}

function searchWith(data, text) {
  const query = parseQuery(text);
  const songHits = rankHits(query, data.songs);
  const albumHits = rankHits(query, data.albums);
  const artistHits = rankHits(query, data.artists);
  const songIds = songHits.map((hit) => hit.id);
  const lyricsLines = searchLyrics(query, data.songs, new Set(songIds));
  const songs = [...songIds, ...lyricsLines.keys()];

  let top = pickTop([
    ["artist", artistHits],
    ["song", songHits],
    ["album", albumHits],
  ]);
  if (!top && songs.length) top = { kind: "song", id: songs[0] };

  return {
    top,
    songs,
    albums: albumHits.map((hit) => hit.id),
    artists: artistHits.map((hit) => hit.id),
    playlists: rank(query, data.playlists),
    users: rank(query, data.users),
    lyricsLines,
  };
}

const isEmpty = (r) =>
  ![r.songs, r.albums, r.artists, r.playlists, r.users].some((l) => l.length);

/** Ranked ids per category, plus lyric lines for songs found by their text. */
export async function searchCatalog(q) {
  const data = await getIndex();
  const result = searchWith(data, q);
  if (!isEmpty(result)) return result;
  const swapped = swapLayout(q);
  return swapped ? searchWith(data, swapped) : result;
}
