/**
 * One command for a release of the apps: raises the version, builds, puts the
 * files on GitHub Releases, updates releases.json, commits and pushes.
 *   npm run release                    all apps, next minor version
 *   npm run release -- android         one app (mac|windows|android|ios)
 *   npm run release -- android --patch 1.4.0 -> 1.4.1
 *   npm run release -- --dry-run       only shows what would happen
 * Pushing no-cc deploys the site, which is when people are offered the version.
 * After a failure run it again: a version that is already raised or published
 * is not raised or published twice.
 */
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { createInterface } from "node:readline/promises";

const ROOT = path.join(import.meta.dirname, "..");
const BRANCH = "no-cc";
const RELEASES = "landing/public/releases.json";
/** The only files a release changes. */
const ALTSTORE = "landing/public/altstore.json";
const RELEASE_FILES = ["desktop/package.json", "desktop/package-lock.json", "mobile/app.json", RELEASES, ALTSTORE];

const read = (file) => readFileSync(path.join(ROOT, file), "utf8");

function run(command, args, dir = ".") {
  const { status, error } = spawnSync(command, args, { cwd: path.join(ROOT, dir), stdio: "inherit" });
  if (error) throw error;
  if (status !== 0) throw new Error(`${command} ${args.join(" ")} failed`);
}

function git(...args) {
  const { status, stdout, stderr } = spawnSync("git", args, { cwd: ROOT, encoding: "utf8" });
  if (status !== 0) throw new Error(stderr);
  return stdout.trimEnd();
}

/** Mac and Windows are one Electron app with one version. */
const desktop = {
  version: () => JSON.parse(read("desktop/package.json")).version,
  setVersion: (v) => run("npm", ["version", v, "--no-git-tag-version"], "desktop"),
};

/** Android and iOS are one Expo app with one version. */
const mobile = {
  version: () => JSON.parse(read("mobile/app.json")).expo.version,
  setVersion: (v) =>
    writeFileSync(
      path.join(ROOT, "mobile/app.json"),
      read("mobile/app.json").replace(/("version":\s*")[^"]*(")/, `$1${v}$2`),
    ),
};

const apps = {
  mac: {
    title: "Mac",
    ...desktop,
    build: () => run("npm", ["run", "build"], "desktop"),
  },
  windows: {
    title: "Windows",
    ...desktop,
    build: () => run("npm", ["run", "build:win"], "desktop"),
  },
  android: {
    title: "Android",
    ...mobile,
    build: () => run("npm", ["run", "release:android"], "mobile"),
  },
  ios: {
    title: "iOS",
    ...mobile,
    build: () => run("npm", ["run", "release:ipa"], "mobile"),
  },
};

const args = process.argv.slice(2);
const flags = args.filter((a) => a.startsWith("--"));
const names = args.filter((a) => !a.startsWith("--"));
const unknown =
  names.find((n) => !Object.hasOwn(apps, n)) ??
  flags.find((f) => !["--patch", "--dry-run", "--yes"].includes(f));
if (unknown) throw new Error(`Unknown argument ${unknown}. Usage: npm run release -- [mac] [windows] [android] [ios] [--patch] [--dry-run] [--yes]`);

const next = (version) => {
  const [major, minor, patch] = version.split(".").map(Number);
  return flags.includes("--patch") ? `${major}.${minor}.${patch + 1}` : `${major}.${minor + 1}.0`;
};

// Everything that is built has to be committed: the release is made from it.
if (git("branch", "--show-current") !== BRANCH) throw new Error(`Switch to ${BRANCH} first`);
const dirty = git("status", "--porcelain")
  .split("\n")
  .filter(Boolean)
  .map((line) => line.slice(3))
  .filter((file) => !RELEASE_FILES.includes(file));
if (dirty.length && !flags.includes("--dry-run")) {
  throw new Error(`Commit or remove these first:\n  ${dirty.join("\n  ")}`);
}
git("fetch", "-q", "origin", BRANCH);
if (git("rev-list", "--count", `HEAD..origin/${BRANCH}`) !== "0") throw new Error("Run git pull first");

const released = JSON.parse(git("show", `HEAD:${RELEASES}`));
const local = JSON.parse(read(RELEASES));
const selected = names.length ? names : Object.keys(apps);
// One version file for two apps: if either is released at this number, both move on.
const isUsed = ({ version }) => selected.some((n) => apps[n].version === version && released[n]?.version === version());
const plan = selected.map((name) => {
  const app = apps[name];
  const current = app.version();
  const published = local[name]?.version === current && released[name]?.version !== current;
  // Raised but not released yet: a run that failed, keep that number.
  const version = !published && isUsed(app) ? next(current) : current;
  return { name, app, current, version, published };
});

for (const { app, name, version, published } of plan) {
  console.log(`${app.title}: ${released[name]?.version ?? "none"} -> ${version}${published ? " (already on GitHub)" : ""}`);
}
const unpushed = git("log", "--oneline", `origin/${BRANCH}..HEAD`);
if (unpushed) console.log(`Will also be pushed and deployed:\n${unpushed}`);

if (plan.some((p) => p.name === "android") && !existsSync(path.join(homedir(), ".moodify-signing/keystore.properties"))) {
  // A debug-signed APK cannot update the installed app.
  throw new Error("No ~/.moodify-signing/keystore.properties: the APK would be signed with the debug key");
}
if (flags.includes("--dry-run")) {
  if (dirty.length) console.log(`A real run needs these committed first:\n  ${dirty.join("\n  ")}`);
  process.exit(0);
}
run("gh", ["auth", "status"]);

if (!flags.includes("--yes")) {
  const prompt = createInterface({ input: process.stdin, output: process.stdout });
  const answer = await prompt.question("Build, publish and push to production? [y/N] ");
  prompt.close();
  if (answer.trim().toLowerCase() !== "y") process.exit(1);
}

// All builds before the first upload, so a broken one publishes nothing.
const todo = plan.filter((p) => !p.published);
for (const { app, version } of todo) {
  // The other app of the pair may have raised it already.
  if (version !== app.version()) app.setVersion(version);
  app.build();
}
for (const { name } of todo) run("node", ["scripts/publish-release.mjs", name]);

run("git", ["add", ...RELEASE_FILES.filter((file) => existsSync(path.join(ROOT, file)))]);
run("git", ["commit", "-m", `Release: ${plan.map((p) => `${p.app.title} ${p.version}`).join(", ")}.`]);
run("git", ["push", "origin", BRANCH]);
console.log("\nDone. The new version shows up once the deploy finishes.");
