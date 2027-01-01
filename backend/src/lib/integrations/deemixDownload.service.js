import { spawn } from "child_process";
import fs from "fs/promises";
import fsSync from "fs";
import path from "path";
import axios from "axios";
import * as mm from "music-metadata";
import { reportService } from "./serviceHealth.service.js";
import { getAlbumDataFromSpotify } from "./spotifyService.js";
import {
  buildTrackFilesMap,
  findTrackFiles,
  listFilesRecursive,
  cleanUpTempDir,
} from "../media/zipHandler.js";
import { progressPercent } from "../media/albumUploadProgress.service.js";

const DEEMIX_BITRATE = () => String(process.env.DEEMIX_BITRATE || "128");
const getDeezerArl = () => process.env.DEEZER_ARL;

const ABSOLUTE_DEEMIX_CANDIDATES = [() => process.env.DEEMIX_BIN];

/** Prefer DEEMIX_BIN if set; otherwise PATH `deemix`. */
const resolveDeemixBin = () => {
  for (const getCandidate of ABSOLUTE_DEEMIX_CANDIDATES) {
    const raw = getCandidate()?.trim();
    if (!raw) continue;
    if (raw.includes("/") || raw.startsWith(".")) {
      if (fsSync.existsSync(raw)) return raw;
      continue;
    }
    return raw;
  }
  return "deemix";
};

class DeemixBinaryMissingError extends Error {
  constructor(bin, cause) {
    super(
      `[Deemix] Failed to start "${bin}": ${cause}. Set DEEMIX_BIN in backend/.env to the absolute path of the deemix CLI.`,
    );
    this.name = "DeemixBinaryMissingError";
    this.isBinaryMissing = true;
  }
}

/** jobId -> { child, kill } for cancel while deemix runs */
const activeDeemixByJobId = new Map();

export const killDeemixJob = (jobId) => {
  const entry = activeDeemixByJobId.get(String(jobId));
  if (!entry?.child) return false;
  try {
    entry.child.kill("SIGTERM");
    setTimeout(() => {
      try {
        entry.child.kill("SIGKILL");
      } catch {
        /* ignore */
      }
    }, 2000).unref?.();
  } catch {
    /* ignore */
  }
  return true;
};

// A stuck deemix would hold its queue forever. Albums take longer than tracks.
const TRACK_TIMEOUT_MS = 3 * 60 * 1000;
const ALBUM_TIMEOUT_MS = 30 * 60 * 1000;

const runDeemix = (
  downloadUrl,
  downloadDir,
  homeDir,
  jobId,
  timeoutMs = TRACK_TIMEOUT_MS,
) =>
  new Promise((resolve, reject) => {
    const deemixBin = resolveDeemixBin();
    const args = ["-p", downloadDir, "-b", DEEMIX_BITRATE(), downloadUrl];
    console.log(`[Deemix] ${deemixBin} ${args.join(" ")}`);

    const child = spawn(deemixBin, args, {
      env: { ...process.env, HOME: homeDir },
      cwd: homeDir,
      // No stdin: a prompt fails at once instead of waiting for an answer.
      stdio: ["ignore", "pipe", "pipe"],
    });

    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill("SIGKILL");
    }, timeoutMs);

    if (jobId) {
      activeDeemixByJobId.set(String(jobId), { child });
    }

    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk) => {
      const text = chunk.toString();
      stdout += text;
      process.stdout.write(`[Deemix] ${text}`);
    });
    child.stderr.on("data", (chunk) => {
      const text = chunk.toString();
      stderr += text;
      process.stderr.write(`[Deemix] ${text}`);
    });

    child.on("error", (err) => {
      clearTimeout(timer);
      if (jobId) activeDeemixByJobId.delete(String(jobId));
      if (err.code === "ENOENT") {
        reject(new DeemixBinaryMissingError(deemixBin, err.message));
        return;
      }
      reject(
        new Error(`[Deemix] Failed to start "${deemixBin}": ${err.message}`),
      );
    });

    child.on("close", (code, signal) => {
      if (jobId) activeDeemixByJobId.delete(String(jobId));
      clearTimeout(timer);
      // Not isCancelled: callers treat a timeout as an ordinary failure.
      if (timedOut) {
        reject(new Error(`[Deemix] Timed out after ${timeoutMs / 1000}s.`));
        return;
      }
      if (signal) {
        const err = new Error(`Deemix killed (${signal}).`);
        err.isCancelled = true;
        reject(err);
        return;
      }
      if (code === 0) {
        resolve({ stdout, stderr });
        return;
      }
      reject(
        new Error(
          `[Deemix] Exit code ${code} for ${downloadUrl}. ${stderr.slice(-500)}`,
        ),
      );
    });
  });

const ARL_VALID_CACHE_MS = 10 * 60 * 1000;
let arlValidatedAt = { arl: null, at: 0 };

/**
 * deemix answers a rejected ARL by prompting "Paste here your arl:" on stdin
 * and waits forever, stalling the queue. Check the ARL against Deezer first
 * so an expired one fails fast. A valid result is cached for 10 minutes.
 */
const assertDeezerArlValid = async (arl, { fresh = false } = {}) => {
  if (
    !fresh &&
    arlValidatedAt.arl === arl &&
    Date.now() - arlValidatedAt.at < ARL_VALID_CACHE_MS
  ) {
    return;
  }

  let userId = 0;
  try {
    const { data } = await axios.get(
      "https://www.deezer.com/ajax/gw-light.php",
      {
        params: {
          method: "deezer.getUserData",
          input: 3,
          api_version: "1.0",
          api_token: "",
        },
        headers: { Cookie: `arl=${arl}` },
        timeout: 15000,
      },
    );
    userId = Number(data?.results?.USER?.USER_ID) || 0;
  } catch (err) {
    throw new Error(`DEEZER_ARL check failed: ${err.message}`);
  }

  if (userId <= 0) {
    arlValidatedAt = { arl: null, at: 0 };
    await reportService("deezer", "badArl");
    throw codedError(
      DEEMIX_ARL_INVALID,
      "DEEZER_ARL is invalid or expired: Deezer did not log in with it. Update DEEZER_ARL in backend/.env.",
    );
  }
  arlValidatedAt = { arl, at: Date.now() };
  await reportService("deezer", null);
};

/** Log in to Deezer now and report the result; a network failure changes nothing. */
export const checkDeezer = async () => {
  const arl = getDeezerArl()?.trim();
  if (!arl) return reportService("deezer", "badArl");
  try {
    await assertDeezerArlValid(arl, { fresh: true });
  } catch (err) {
    console.warn("[Deemix] Login check:", err.message);
  }
};

const ensureDeemixHome = async (jobRoot) => {
  const configDir = path.join(jobRoot, ".config", "deemix");
  await fs.mkdir(configDir, { recursive: true });

  const arl = getDeezerArl()?.trim();
  if (!arl) {
    throw new Error("DEEZER_ARL is not set in environment.");
  }
  await assertDeezerArlValid(arl);
  await fs.writeFile(path.join(configDir, ".arl"), arl.trim(), "utf8");
  return configDir;
};

const getDownloadedAudioMap = async (downloadDir) => {
  if (!fsSync.existsSync(downloadDir)) {
    return { files: [], trackFilesMap: {} };
  }
  const files = await listFilesRecursive(downloadDir);
  return { files, trackFilesMap: buildTrackFilesMap(files) };
};

/** Max |file or Deezer hit − Spotify| seconds for it to be the asked track. */
const SPOTIFY_DURATION_TOLERANCE_SEC = 5;

const fitsSpotify = (seconds, track) =>
  Math.abs(seconds - track.duration_ms / 1000) <=
  SPOTIFY_DURATION_TOLERANCE_SEC;

/** An unreadable length does not count against a file. */
const fileFits = async (filePath, track) => {
  try {
    const { duration } = (await mm.parseFile(filePath)).format;
    return !duration || fitsSpotify(duration, track);
  } catch {
    return true;
  }
};

/** Tracks with no file, or only one of another length (so of another song). */
const missingSpotifyTracks = async (spotifyTracks, trackFilesMap) => {
  const missing = [];
  for (const track of spotifyTracks) {
    const files = findTrackFiles(trackFilesMap, track.name);
    if (!files?.audioPath || !(await fileFits(files.audioPath, track))) {
      missing.push(track.name);
    }
  }
  return missing;
};

/** Max |Deezer − Spotify| seconds for two album tracks to be the same one. */
const ALBUM_DURATION_TOLERANCE_SEC = 3;

/**
 * Deezer may spell a title in another way than Spotify ("Артём" → "Artjom") or
 * translate it, so no title comparison finds the file. The album's order and
 * durations do: when every position matches, the two lists are one album.
 * @returns {[string, string][]} [Spotify title, Deezer title] per position;
 *   empty when the albums differ.
 */
export const pairAlbumTracks = (spotifyTracks, deezerTracks) => {
  const sameAlbum =
    spotifyTracks.length === deezerTracks.length &&
    spotifyTracks.every(
      (t, i) =>
        Math.abs(t.duration_ms / 1000 - deezerTracks[i].duration) <=
        ALBUM_DURATION_TOLERANCE_SEC,
    );
  return sameAlbum
    ? spotifyTracks.map((t, i) => [t.name, deezerTracks[i].title])
    : [];
};

/** Rename files of unrecognized titles to the Spotify title at their position. */
const getDeezerAlbumTracks = async (id) => {
  const { data } = await axios.get(
    `https://api.deezer.com/album/${id}/tracks?limit=500`,
    { timeout: 15000 },
  );
  return data?.data || [];
};

const renameByAlbumPosition = async (
  deezerAlbumUrl,
  spotifyTracks,
  trackFilesMap,
) => {
  const id = deezerAlbumUrl.split("/").pop();
  const pairs = pairAlbumTracks(spotifyTracks, await getDeezerAlbumTracks(id));
  const missing = new Set(await missingSpotifyTracks(spotifyTracks, trackFilesMap));
  const taken = new Set(
    spotifyTracks
      .filter((t) => !missing.has(t.name))
      .map((t) => findTrackFiles(trackFilesMap, t.name).audioPath),
  );

  for (const [spotifyName, deezerName] of pairs) {
    if (!missing.has(spotifyName)) continue;
    const from = findTrackFiles(trackFilesMap, deezerName)?.audioPath;
    if (!from || taken.has(from)) continue;
    taken.add(from);
    const name = spotifyName.replace(/[/\\]/g, " ");
    await fs.rename(
      from,
      path.join(path.dirname(from), name + path.extname(from)),
    );
    console.log(`[Deemix] By position: "${deezerName}" is "${spotifyName}"`);
  }
};

const searchDeezerAlbumUrl = async (artistName, albumName, spotifyTracks) => {
  const q = encodeURIComponent(`${artistName} ${albumName}`);
  const { data } = await axios.get(
    `https://api.deezer.com/search/album?q=${q}&limit=5`,
    { timeout: 15000 },
  );
  const albums = data?.data || [];
  if (albums.length === 0) return null;

  const normalize = (s) =>
    String(s || "")
      .toLowerCase()
      .replace(/[^\p{L}\p{N}]/gu, "");
  const wantAlbum = normalize(albumName);
  const wantArtist = normalize(artistName);

  const isTitle = (a) => normalize(a.title) === wantAlbum;
  const isArtist = (a) => normalize(a.artist?.name).includes(wantArtist);

  // Same durations in the same order: the same album, however it is spelled.
  const sameTracks = [];
  for (const album of albums) {
    // A single or two of someone else can match by length alone.
    if (!isArtist(album) && spotifyTracks.length < 3) continue;
    const tracks = await getDeezerAlbumTracks(album.id);
    if (pairAlbumTracks(spotifyTracks, tracks).length) sameTracks.push(album);
  }
  // Never just the first result: it may be another release ("X 2" for "X").
  const pick =
    sameTracks.find(isTitle) ||
    sameTracks[0] ||
    albums.find((a) => isTitle(a) && isArtist(a)) ||
    albums.find(isTitle);
  if (!pick) return null;
  console.log(
    `[Deemix] Album match: ${pick.title} — ${pick.artist?.name} (${pick.id})`,
  );
  return `https://www.deezer.com/album/${pick.id}`;
};

/** @returns {Promise<boolean>} true if a track failed for a reason that may pass */
const searchAndDownloadMissingTracks = async (
  spotifyTracks,
  trackFilesMap,
  downloadDir,
  homeDir,
  jobId,
  onProgress,
) => {
  const stillMissing = await missingSpotifyTracks(spotifyTracks, trackFilesMap);
  let done = spotifyTracks.length - stillMissing.length;
  const total = spotifyTracks.length;
  let mayPass = false;

  for (const trackName of stillMissing) {
    const track = spotifyTracks.find((t) => t.name === trackName);
    const artistName = track?.artists?.[0]?.name || "";
    const q = encodeURIComponent(`${artistName} ${trackName}`);
    const { data } = await axios.get(
      `https://api.deezer.com/search/track?q=${q}&limit=10`,
      { timeout: 15000 },
    );
    const hits = (data?.data || []).filter((t) =>
      fitsSpotify(t.duration, track),
    );
    const hit =
      hits.find((t) => trackTitleKey(t.title) === trackTitleKey(trackName)) ||
      hits[0];
    // Quota and limits come as HTTP 200 with { error }.
    if (data?.error) mayPass = true;
    if (!hit?.link) {
      console.warn(`[Deemix] No track: ${artistName} - ${trackName}`);
      continue;
    }
    console.log(`[Deemix] Track DL: ${hit.artist?.name} - ${hit.title}`);
    try {
      await runDeemix(hit.link, downloadDir, homeDir, jobId);
      done += 1;
      await onProgress?.({
        phase: "downloading",
        tracksDone: done,
        tracksTotal: total,
        percent: progressPercent(done, total),
      });
    } catch (err) {
      if (err?.isBinaryMissing || err?.isCancelled) throw err;
      mayPass = true;
      console.warn(`[Deemix] Track download failed: ${err.message}`);
    }
  }
  return mayPass;
};

/**
 * Download album audio via deemix into temp/deemix/{jobId}/downloads.
 * @param {string} spotifyAlbumUrl
 * @param {string} jobId
 * @param {object} [opts]
 * @param {object} [opts.spotifyAlbumData]
 * @param {(p: object) => void | Promise<void>} [opts.onProgress]
 * @returns {{ downloadDir: string, jobRoot: string, spotifyAlbumData: object }}
 */
export const downloadAlbumWithDeemix = async (
  spotifyAlbumUrl,
  jobId,
  { spotifyAlbumData: prefetched, onProgress } = {},
) => {
  const jobRoot = path.join(process.cwd(), "temp", "deemix", String(jobId));
  const downloadDir = path.join(jobRoot, "downloads");

  await cleanUpTempDir(jobRoot);
  await fs.mkdir(downloadDir, { recursive: true });
  await ensureDeemixHome(jobRoot);

  const spotifyAlbumData =
    prefetched || (await getAlbumDataFromSpotify(spotifyAlbumUrl));
  if (!spotifyAlbumData) {
    throw new Error("Could not get album data from Spotify.");
  }

  const spotifyTracks =
    spotifyAlbumData.tracks?.items || spotifyAlbumData.tracks || [];
  const primaryArtist = spotifyAlbumData.artists?.[0]?.name || "";
  const total = spotifyTracks.length;

  console.log(
    `[Deemix] ${total} tracks: "${spotifyAlbumData.name}" — ${primaryArtist}`,
  );

  await onProgress?.({
    phase: "downloading",
    tracksDone: 0,
    tracksTotal: total,
    percent: 0,
  });

  let trackFilesMap = {};
  let missing = spotifyTracks.map((t) => t.name);
  let mayPass = false;

  // 1) Deezer album by Spotify metadata
  try {
    const deezerAlbumUrl = await searchDeezerAlbumUrl(
      primaryArtist,
      spotifyAlbumData.name,
      spotifyTracks,
    );
    if (!deezerAlbumUrl) {
      console.warn(
        `[Deemix] No album: ${primaryArtist} - ${spotifyAlbumData.name}`,
      );
    } else {
      await runDeemix(
        deezerAlbumUrl,
        downloadDir,
        jobRoot,
        jobId,
        ALBUM_TIMEOUT_MS,
      );
      ({ trackFilesMap } = await getDownloadedAudioMap(downloadDir));
      if ((await missingSpotifyTracks(spotifyTracks, trackFilesMap)).length) {
        await renameByAlbumPosition(
          deezerAlbumUrl,
          spotifyTracks,
          trackFilesMap,
        );
        ({ trackFilesMap } = await getDownloadedAudioMap(downloadDir));
      }
      missing = await missingSpotifyTracks(spotifyTracks, trackFilesMap);
      const done = total - missing.length;
      console.log(
        `[Deemix] Album DL: ${done}/${total}` +
          (missing.length ? ` missing: ${missing.join(", ")}` : ""),
      );
      await onProgress?.({
        phase: "downloading",
        tracksDone: done,
        tracksTotal: total,
        percent: progressPercent(done, total),
      });
    }
  } catch (err) {
    if (err?.isBinaryMissing || err?.isCancelled) {
      await cleanUpTempDir(jobRoot);
      throw err;
    }
    console.warn(`[Deemix] Deezer album download failed: ${err.message}`);
  }

  // 2) Per-track Deezer search for leftovers
  if (missing.length > 0) {
    try {
      mayPass = await searchAndDownloadMissingTracks(
        spotifyTracks,
        trackFilesMap,
        downloadDir,
        jobRoot,
        jobId,
        onProgress,
      );
    } catch (err) {
      if (err?.isBinaryMissing || err?.isCancelled) {
        await cleanUpTempDir(jobRoot);
        throw err;
      }
      throw err;
    }
    ({ trackFilesMap } = await getDownloadedAudioMap(downloadDir));
    missing = await missingSpotifyTracks(spotifyTracks, trackFilesMap);
    console.log(
      `[Deemix] Per-track DL: ${total - missing.length}/${total}` +
        (missing.length ? ` missing: ${missing.join(", ")}` : ""),
    );
  }

  if (missing.length > 0) {
    await cleanUpTempDir(jobRoot);
    throw Object.assign(
      new Error(
        `Deemix could not download all tracks. Missing: ${missing.join(", ")}`,
      ),
      { missingTracks: missing, isPermanent: !mayPass },
    );
  }

  await onProgress?.({
    phase: "downloading",
    tracksDone: total,
    tracksTotal: total,
    percent: 100,
  });

  return { downloadDir, jobRoot, spotifyAlbumData };
};

export const cleanupDeemixJob = async (jobRoot) => {
  if (jobRoot) await cleanUpTempDir(jobRoot);
};

/**
 * Download a single track via Deezer search + deemix (same bitrate as album ingest).
 * @param {{ title: string, artistName: string, jobId: string }} opts
 * @returns {Promise<{ audioPath: string, jobRoot: string }>}
 */
/** Max |Deezer duration − our song.duration| before a hit counts as another version. */
const TRACK_DURATION_TOLERANCE_SEC = 2;

const durationMatches = (actual, expected) =>
  !expected ||
  (Number.isFinite(actual) &&
    Math.abs(actual - expected) <= TRACK_DURATION_TOLERANCE_SEC);

/**
 * Error codes of downloadTrackWithDeemix, so a caller can tell "Deezer has no
 * such track" (permanent) from a failure worth retrying (network, quota,
 * deemix crash) or one that stops everything (ARL).
 */
export const DEEMIX_NO_MATCH = "DEEMIX_NO_MATCH"; // no matching track/version
export const DEEMIX_NO_FILE = "DEEMIX_NO_FILE"; // deemix ran, wrote nothing
export const DEEMIX_ARL_INVALID = "DEEMIX_ARL_INVALID";
const codedError = (code, message) =>
  Object.assign(new Error(message), { code });

/** Deezer's public API answers HTTP 200 with { error } on quota/limits. */
const deezerSearch = async (q, limit) => {
  const { data } = await axios.get(
    `https://api.deezer.com/search/track?q=${q}&limit=${limit}`,
    { timeout: 15000 },
  );
  if (data?.error) {
    throw new Error(
      `Deezer API error ${data.error.code ?? ""}: ${data.error.message || data.error.type || "unknown"}`,
    );
  }
  return data?.data || [];
};

// Credits and remaster tags that Spotify and Deezer spell differently.
const FEAT_RE = String.raw`(?:feat\.?|ft\.?|featuring|with|при уч\.?|при участии)`;
const BRACKETED_FEAT = new RegExp(String.raw`[(\[]\s*${FEAT_RE}\s[^)\]]*[)\]]`, "giu");
// Unbracketed only for unambiguous credits: "Stay With Me" must survive.
const TRAILING_FEAT = new RegExp(
  String.raw`\s[-–—]?\s*(?:feat\.?|ft\.|featuring)\s.*$`,
  "iu",
);
const REMASTER_RE = String.raw`(?:\d{4}\s+)?remaster(?:ed)?(?:\s+\d{4})?(?:\s+version)?`;
const BRACKETED_REMASTER = new RegExp(String.raw`[(\[]\s*${REMASTER_RE}\s*[)\]]`, "giu");
const DASH_REMASTER = new RegExp(String.raw`\s[-–—]\s*${REMASTER_RE}\s*$`, "iu");

/**
 * Key for comparing track titles across Spotify/Deezer/our DB: drops "feat.
 * X" / "(with X)" credits and "Remastered 2011" tags (spelled differently by
 * each service), then case and punctuation. Version tags that change the
 * audio (Live, Remix, Acoustic, Edit, Version, Sped Up …) are kept, so
 * "Rust" ≠ "Rust (El Huervo Version 2)". Guarded by trackTitleKey.selfcheck.js.
 */
export function trackTitleKey(title) {
  return String(title || "")
    .replace(BRACKETED_FEAT, " ")
    .replace(BRACKETED_REMASTER, " ")
    .replace(DASH_REMASTER, " ")
    .replace(TRAILING_FEAT, " ")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]/gu, "");
}

/**
 * @param {{ title: string, artistName?: string, jobId?: string, expectedDuration?: number, albumTitle?: string, requireTitleMatch?: boolean }} args
 *   expectedDuration (seconds): when set, only a Deezer hit and a downloaded
 *   file within ±2s are accepted, so a remix/live/sped-up version is never used.
 *   albumTitle: when set, Deezer is also searched with the album and a hit
 *   from the same album (any edition: "X" ↔ "X (Deluxe Edition)") is
 *   preferred, as album ingest takes tracks from the album itself. Without
 *   it the search is unchanged (instrumentals).
 *   requireTitleMatch: throw instead of falling back to a hit whose title
 *   differs (any track of the album / the first hit), so the caller can use
 *   another source rather than risk a different song.
 */
export const downloadTrackWithDeemix = async ({
  title,
  artistName,
  jobId,
  expectedDuration,
  albumTitle,
  requireTitleMatch = false,
}) => {
  if (!title) throw new Error("Track title is required for deemix download");

  const jobRoot = path.join(
    process.cwd(),
    "temp",
    "deemix",
    String(jobId || `track-${Date.now()}`),
  );
  const downloadDir = path.join(jobRoot, "downloads");

  await cleanUpTempDir(jobRoot);
  await fs.mkdir(downloadDir, { recursive: true });
  await ensureDeemixHome(jobRoot);

  const q = encodeURIComponent(`${artistName || ""} ${title}`.trim());
  let allHits;
  try {
    allHits = await deezerSearch(q, 5);
  } catch (err) {
    await cleanUpTempDir(jobRoot);
    throw err;
  }
  if (albumTitle) {
    // Same plain search with the album name added: Deezer then ranks that
    // album (that edition) first. Its hits go first, plain ones after.
    // (Deezer's advanced artist:"…" track:"…" syntax returns nothing now.)
    const aq = encodeURIComponent(
      `${artistName || ""} ${title} ${albumTitle}`.trim(),
    );
    try {
      const albumHits = await deezerSearch(aq, 10);
      const seenIds = new Set();
      allHits = [...albumHits, ...allHits].filter((t) => {
        if (seenIds.has(t.id)) return false;
        seenIds.add(t.id);
        return true;
      });
    } catch (err) {
      console.warn(`[Deemix] album search failed: ${err.message}`);
    }
  }
  if (allHits.length === 0) {
    await cleanUpTempDir(jobRoot);
    throw codedError(
      DEEMIX_NO_MATCH,
      `No Deezer track found for "${artistName || "?"} - ${title}"`,
    );
  }

  const expected =
    Number.isFinite(expectedDuration) && expectedDuration > 0
      ? expectedDuration
      : null;
  const hits = allHits.filter((t) => durationMatches(t.duration, expected));
  if (hits.length === 0) {
    await cleanUpTempDir(jobRoot);
    const seen = allHits
      .map((t) => `${t.artist?.name} - ${t.title} (${t.duration}s)`)
      .join("; ");
    throw codedError(
      DEEMIX_NO_MATCH,
      `No Deezer track within ±${TRACK_DURATION_TOLERANCE_SEC}s of ${expected}s for "${artistName || "?"} - ${title}". Hits: ${seen}`,
    );
  }

  const normalize = (s) =>
    String(s || "")
      .toLowerCase()
      .replace(/[^\p{L}\p{N}]/gu, "");
  const wantTitle = trackTitleKey(title);
  const wantArtist = normalize(artistName);

  const wantAlbum = normalize(albumTitle);
  // Same album in any edition: one normalized title contains the other.
  const sameAlbum = (t) => {
    if (!wantAlbum) return false;
    const got = normalize(t.album?.title);
    return Boolean(got) && (got.includes(wantAlbum) || wantAlbum.includes(got));
  };
  const isTitle = (t) => trackTitleKey(t.title) === wantTitle;
  const isExact = (t) =>
    isTitle(t) &&
    (!wantArtist || normalize(t.artist?.name).includes(wantArtist));

  const titled =
    hits.find((t) => isExact(t) && sameAlbum(t)) ||
    hits.find((t) => isTitle(t) && sameAlbum(t)) ||
    hits.find(isExact) ||
    hits.find(isTitle);
  if (!titled && requireTitleMatch) {
    await cleanUpTempDir(jobRoot);
    const seen = hits
      .map((t) => `"${t.artist?.name} - ${t.title}" [${t.album?.title}]`)
      .join(", ");
    throw codedError(
      DEEMIX_NO_MATCH,
      `No Deezer track with the same title "${title}" (within duration). Hits: ${seen}`,
    );
  }
  const hit = titled || hits.find(sameAlbum) || hits[0];

  console.log(
    `[Deemix] Track: ${hit.artist?.name} - ${hit.title}` +
      (hit.album?.title ? ` [${hit.album.title}]` : "") +
      (wantAlbum ? (sameAlbum(hit) ? " (same album)" : " (other album)") : ""),
  );

  try {
    await runDeemix(hit.link, downloadDir, jobRoot, jobId);
  } catch (err) {
    await cleanUpTempDir(jobRoot);
    throw err;
  }

  const { files } = await getDownloadedAudioMap(downloadDir);
  const audioExt = new Set([".mp3", ".flac", ".wav", ".m4a", ".ogg"]);
  const audioPath = files.find((f) =>
    audioExt.has(path.extname(f).toLowerCase()),
  );

  if (!audioPath) {
    await cleanUpTempDir(jobRoot);
    throw codedError(
      DEEMIX_NO_FILE,
      `Deemix finished but no audio file found for "${artistName} - ${title}"`,
    );
  }

  if (expected) {
    let fileDuration = null;
    try {
      fileDuration = (await mm.parseFile(audioPath)).format.duration ?? null;
    } catch {
      /* unreadable metadata: treated as a mismatch below */
    }
    if (!durationMatches(fileDuration, expected)) {
      await cleanUpTempDir(jobRoot);
      throw codedError(
        DEEMIX_NO_MATCH,
        `Deemix file is ${fileDuration?.toFixed?.(1) ?? "?"}s, expected ${expected}s ±${TRACK_DURATION_TOLERANCE_SEC}s for "${artistName} - ${title}"`,
      );
    }
  }

  return { audioPath, jobRoot };
};
