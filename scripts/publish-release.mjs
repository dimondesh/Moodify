/**
 * Puts a built app on GitHub Releases and into landing/public/releases.json,
 * which the site's download buttons and the apps' update checks read.
 *   node scripts/publish-release.mjs mac       after `npm run build` in desktop/
 *   node scripts/publish-release.mjs android   after `npm run release:android` in mobile/
 * People get the version once releases.json is deployed: commit it and push.
 */
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";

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
  android() {
    const { version } = json("mobile/app.json").expo;
    return { version, files: [`mobile/releases/Moodify-${version}.apk`] };
  },
};
if (!targets[platform]) throw new Error("Usage: node scripts/publish-release.mjs mac|android");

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
if (archive) {
  const sha512 = createHash("sha512").update(readFileSync(path.join(ROOT, archive))).digest("base64");
  release.zip = { ...describe(archive), sha512 };
}

const title = `Moodify ${version} for ${platform === "mac" ? "macOS" : "Android"}`;
const { status } = spawnSync(
  "gh",
  ["release", "create", tag, ...files, "--repo", REPO, "--target", "no-cc", "--title", title, "--notes", ""],
  { cwd: ROOT, stdio: "inherit" },
);
if (status !== 0) process.exit(status ?? 1);

writeFileSync(RELEASES, `${JSON.stringify({ ...json("landing/public/releases.json"), [platform]: release }, null, 2)}\n`);
console.log(`${path.relative(ROOT, RELEASES)}: ${platform} ${version}. Commit and push it to publish.`);
