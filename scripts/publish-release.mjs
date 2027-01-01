/**
 * Puts a built app on GitHub Releases and into landing/public/releases.json,
 * which the site's download buttons and the apps' update checks read.
 *   node scripts/publish-release.mjs mac       after `npm run build` in desktop/
 *   node scripts/publish-release.mjs windows   after `npm run build:win` in desktop/
 *   node scripts/publish-release.mjs android   after `npm run release:android` in mobile/
 *   node scripts/publish-release.mjs ios       after `npm run release:ipa` in mobile/
 * People get the version once releases.json is deployed: commit it and push.
 */
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { altStorePresentation } from "./altstore-metadata.mjs";

const ROOT = path.join(import.meta.dirname, "..");
const REPO = "dimondesh/Moodify";
const RELEASES = path.join(ROOT, "landing/public/releases.json");
const json = (file) => JSON.parse(readFileSync(path.join(ROOT, file), "utf8"));

const platform = process.argv[2];
const targets = {
  mac() {
    const { version } = json("desktop/package.json");
    const name = `desktop/dist/Moodify-${version}-arm64`;
    return { version, files: [`${name}.dmg`, `${name}-mac.zip`] };
  },
  windows() {
    const { version } = json("desktop/package.json");
    return { version, files: [`desktop/dist/Moodify-${version}-x64.exe`] };
  },
  android() {
    const { version } = json("mobile/app.json").expo;
    return { version, files: [`mobile/releases/Moodify-${version}.apk`] };
  },
  ios() {
    const { version } = json("mobile/app.json").expo;
    return { version, files: [`mobile/releases/Moodify-${version}.ipa`] };
  },
};
if (!targets[platform]) throw new Error("Usage: node scripts/publish-release.mjs mac|windows|android|ios");

/**
 * landing/public/altstore.json: the source people add to AltStore to get updates.
 * AltStore refuses an app whose privacy strings differ from the ones listed here,
 * so they are read from the IPA itself. The build has no entitlements to list.
 */
function writeAltStoreSource(ipa, release) {
  const unzip = spawnSync("unzip", ["-p", ipa, "Payload/Moodify.app/Info.plist"], { maxBuffer: 1e7 });
  const plutil = spawnSync("plutil", ["-convert", "json", "-o", "-", "-"], { input: unzip.stdout, encoding: "utf8" });
  if (unzip.status !== 0 || plutil.status !== 0) throw new Error(`Cannot read Info.plist of ${ipa}`);
  const info = JSON.parse(plutil.stdout);
  const source = {
    name: "Moodify",
    website: "https://moodify-music.com",
    iconURL: "https://moodify-music.com/Moodify.png",
    apps: [
      {
        name: "Moodify",
        bundleIdentifier: info.CFBundleIdentifier,
        developerName: "Moodify",
        ...altStorePresentation,
        iconURL: "https://moodify-music.com/Moodify.png",
        category: "entertainment",
        appPermissions: {
          entitlements: [],
          privacy: Object.fromEntries(Object.entries(info).filter(([key]) => key.endsWith("UsageDescription"))),
        },
        versions: [
          {
            version: info.CFBundleShortVersionString,
            buildVersion: info.CFBundleVersion,
            date: new Date().toISOString(),
            downloadURL: release.url,
            size: release.size,
            minOSVersion: info.MinimumOSVersion,
          },
        ],
      },
    ],
    news: [],
  };
  writeFileSync(path.join(ROOT, "landing/public/altstore.json"), `${JSON.stringify(source, null, 2)}\n`);
}

const { version, files } = targets[platform]();
for (const file of files) {
  if (!existsSync(path.join(ROOT, file))) throw new Error(`${file} is not built`);
}

const tag = `${platform}-v${version}`;
const describe = (file) => ({
  url: `https://github.com/${REPO}/releases/download/${tag}/${path.basename(file)}`,
  size: statSync(path.join(ROOT, file)).size,
});
const [main, archive] = files;
const release = { version, ...describe(main) };
/** The desktop apps check what they download to update themselves. */
const sha512 = (file) => createHash("sha512").update(readFileSync(path.join(ROOT, file))).digest("base64");
if (archive) release.zip = { ...describe(archive), sha512: sha512(archive) };
if (platform === "windows") release.sha512 = sha512(main);

const title = `Moodify ${version} for ${{ mac: "macOS", windows: "Windows", android: "Android", ios: "iOS" }[platform]}`;
const { status } = spawnSync(
  "gh",
  ["release", "create", tag, ...files, "--repo", REPO, "--target", "no-cc", "--title", title, "--notes", ""],
  { cwd: ROOT, stdio: "inherit" },
);
if (status !== 0) process.exit(status ?? 1);

writeFileSync(RELEASES, `${JSON.stringify({ ...json("landing/public/releases.json"), [platform]: release }, null, 2)}\n`);
if (platform === "ios") writeAltStoreSource(path.join(ROOT, main), release);
console.log(`${path.relative(ROOT, RELEASES)}: ${platform} ${version}. Commit and push it to publish.`);
