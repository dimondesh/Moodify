/**
 * Updates. The site says which version is out (landing/public/releases.json);
 * on "Update" the app downloads it, checks it, replaces itself and restarts. On
 * macOS that is a .zip with the bundle: Electron's own updater needs a Developer
 * ID signature, which the app doesn't have. On Windows it is the installer that
 * people download too, run silently.
 */
import { execFile, spawn } from "node:child_process";
import { once } from "node:events";
import { createHash } from "node:crypto";
import { createWriteStream } from "node:fs";
import path from "node:path";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { promisify } from "node:util";
import originalFs from "original-fs";
import { app, net, shell } from "electron";

const RELEASES_URL = process.env.MOODIFY_RELEASES_URL || "https://moodify-music.com/releases.json";
const DOWNLOADS_PAGE = "https://moodify-music.com/#download";
const CHECK_EVERY_MS = 4 * 60 * 60_000;
const BUNDLE_ID = "com.moodify.desktop";
const STAGE_PREFIX = "update-";

// The usual fs shows app.asar as a folder, and a bundle can't be removed with it.
const { mkdtemp, readdir, rename, rm } = originalFs.promises;
const run = promisify(execFile);
const isWindows = process.platform === "win32";

/** Moodify.app of the running process. */
const bundlePath = () => path.resolve(process.execPath, "../../..");

/** Is version `a` (1.2.3) after `b`? */
export function isNewer(a, b) {
  const [left, right] = [a, b].map((v) => v.split(".").map(Number));
  const at = left.findIndex((part, i) => part !== right[i]);
  return at !== -1 && left[at] > right[at];
}

/** null, or { version, status: "available" | "downloading" | "installing" | "failed", progress } */
let state = null;
let release = null;
let onChange = () => {};

export const updateState = () => state;

function set(next) {
  state = next;
  onChange(state);
}

/** The version that is out now, or null if it is not after this one. */
async function latestRelease() {
  const response = await net.fetch(RELEASES_URL, { cache: "no-store" });
  if (!response.ok) throw new Error(`releases.json: ${response.status}`);
  const { mac, windows } = await response.json();
  const latest = isWindows ? windows : mac;
  return latest && isNewer(latest.version, app.getVersion()) ? latest : null;
}

/** Resolves with whether there is a new version. */
export async function checkForUpdate() {
  const busy = () => state?.status === "downloading" || state?.status === "installing";
  if (busy()) return true;
  const latest = await latestRelease();
  // "Update" was pressed in the meantime: that run has its own version.
  if (busy()) return true;
  if (!latest) return false;
  // The same version again: keep "failed" as it is.
  if (state?.version !== latest.version) set({ version: latest.version, status: "available", progress: 0 });
  release = latest;
  return true;
}

async function download({ url, size, sha512 }, file) {
  const response = await net.fetch(url);
  if (!response.ok) throw new Error(`${url}: ${response.status}`);
  const hash = createHash("sha512");
  let received = 0;
  const count = new Transform({
    transform(chunk, _encoding, done) {
      hash.update(chunk);
      received += chunk.length;
      const progress = Math.min(1, received / size);
      if (progress - state.progress >= 0.01) set({ ...state, progress });
      done(null, chunk);
    },
  });
  await pipeline(Readable.fromWeb(response.body), count, createWriteStream(file));
  if (hash.digest("base64") !== sha512) throw new Error("the download does not match its checksum");
}

/** Unpacks the archive and makes sure that it holds this app in the version promised. */
async function unpack(zip, directory, version) {
  await run("/usr/bin/ditto", ["-x", "-k", zip, directory]);
  const name = (await readdir(directory)).find((entry) => entry.endsWith(".app"));
  if (!name) throw new Error("no app in the archive");
  const bundle = path.join(directory, name);
  const read = async (key) => {
    const plist = path.join(bundle, "Contents/Info.plist");
    const { stdout } = await run("/usr/bin/plutil", ["-extract", key, "raw", "-o", "-", plist]);
    return stdout.trim();
  };
  if ((await read("CFBundleIdentifier")) !== BUNDLE_ID) throw new Error("another app in the archive");
  if ((await read("CFBundleShortVersionString")) !== version) throw new Error("another version in the archive");
  await run("/usr/bin/codesign", ["--verify", "--deep", "--strict", bundle]);
  return bundle;
}

/** Both are on the same disk or this throws, with the old app still in its place. */
async function swap(fresh, stage) {
  const current = bundlePath();
  const old = path.join(stage, "old.app");
  await rename(current, old);
  try {
    await rename(fresh, current);
  } catch (error) {
    await rename(old, current);
    throw error;
  }
}

/** The installer waits for the app to quit, replaces it and starts it again. */
async function runInstaller(file) {
  const installer = spawn(file, ["--updated", "/S", "--force-run"], { detached: true, stdio: "ignore" });
  await once(installer, "spawn");
  installer.unref();
}

/**
 * Installs the update and restarts. After a failure the next call opens the
 * downloads page instead: the app may be in a folder it can't change.
 */
export async function installUpdate(quit) {
  if (!state || !release) return;
  if (state.status === "failed") return void shell.openExternal(DOWNLOADS_PAGE);
  if (state.status !== "available") return;
  set({ version: release.version, status: "downloading", progress: 0 });
  // The button may be hours old: a later version could be out by now, and
  // installing the known one would only lead to the next update.
  release = (await latestRelease().catch(() => null)) ?? release;
  const { version } = release;
  set({ version, status: "downloading", progress: 0 });
  let stage;
  try {
    if (!app.isPackaged) throw new Error("only the built app can be updated");
    stage = await mkdtemp(path.join(app.getPath("userData"), STAGE_PREFIX));
    const file = path.join(stage, isWindows ? `Moodify-${version}.exe` : "update.zip");
    await download(isWindows ? release : release.zip, file);
    set({ version, status: "installing", progress: 1 });
    if (isWindows) await runInstaller(file);
    else await swap(await unpack(file, path.join(stage, "new"), version), stage);
  } catch (error) {
    console.error("update:", error);
    if (stage) await rm(stage, { recursive: true, force: true }).catch(() => {});
    return set({ version, status: "failed", progress: 0 });
  }
  // `stage` holds the version running now, or the installer; the next start removes it.
  if (!isWindows) app.relaunch();
  quit();
}

async function removeLeftovers() {
  const directory = app.getPath("userData");
  for (const entry of await readdir(directory)) {
    if (!entry.startsWith(STAGE_PREFIX)) continue;
    // Windows keeps the installer locked until it has exited, moments after this start.
    await rm(path.join(directory, entry), { recursive: true, force: true, maxRetries: 5, retryDelay: 1000 });
  }
}

export function startUpdates(listener) {
  onChange = listener;
  const check = () => checkForUpdate().catch((error) => console.warn("update check:", error.message));
  removeLeftovers().catch(() => {});
  void check();
  setInterval(check, CHECK_EVERY_MS);
}
