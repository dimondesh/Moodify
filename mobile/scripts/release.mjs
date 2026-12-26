/**
 * Release builds against the production API.
 *   npm run release:android   releases/Moodify-<version>.apk
 *   npm run release:ios       builds and installs on the connected iPhone
 *   npm run release:ipa       releases/Moodify-<version>.ipa, unsigned: AltStore signs it
 * The version is `expo.version` in app.json. The build number comes from it
 * (1.2.3 is 10203), and both are written into the generated native projects.
 */
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';

const ROOT = join(import.meta.dirname, '..');
const API_URL = 'https://moodify-music.com/api';
const { version, name } = JSON.parse(readFileSync(join(ROOT, 'app.json'), 'utf8')).expo;

const parts = /^(\d+)\.(\d{1,2})\.(\d{1,2})$/.exec(version);
if (!parts) throw new Error(`app.json: version ${version} is not like 1.2.3`);
const buildNumber = Number(parts[1]) * 10000 + Number(parts[2]) * 100 + Number(parts[3]);

// Wins over .env.local, which points to a dev server.
const env = { ...process.env, EXPO_PUBLIC_API_URL: API_URL, NODE_ENV: 'production' };

function run(command, args, cwd = ROOT) {
  const { status, error } = spawnSync(command, args, { cwd, env, stdio: 'inherit' });
  if (error) throw error;
  if (status !== 0) process.exit(status ?? 1);
}

function android() {
  const gradleFile = join(ROOT, 'android/app/build.gradle');
  const source = readFileSync(gradleFile, 'utf8');
  const updated = source
    .replace(/versionCode \d+/, `versionCode ${buildNumber}`)
    .replace(/versionName "[^"]*"/, `versionName "${version}"`);
  if (!updated.includes(`versionCode ${buildNumber}`) || !updated.includes(`versionName "${version}"`)) {
    throw new Error('No versionCode / versionName in android/app/build.gradle');
  }
  if (updated !== source) writeFileSync(gradleFile, updated);

  env.ANDROID_HOME ??= join(homedir(), 'Library/Android/sdk');
  const studioJava = '/Applications/Android Studio.app/Contents/jbr/Contents/Home';
  if (!env.JAVA_HOME && existsSync(studioJava)) env.JAVA_HOME = studioJava;
  run(
    './gradlew',
    [
      // Gradle doesn't see the EXPO_PUBLIC_* values: it would keep a bundle with other ones.
      ':app:createBundleReleaseJsAndAssets',
      '--rerun',
      ':app:assembleRelease',
      '-PreactNativeArchitectures=arm64-v8a',
      '--console=plain',
    ],
    join(ROOT, 'android'),
  );

  mkdirSync(join(ROOT, 'releases'), { recursive: true });
  const apk = join(ROOT, 'releases', `${name}-${version}.apk`);
  copyFileSync(join(ROOT, 'android/app/build/outputs/apk/release/app-release.apk'), apk);
  console.log(`\n${apk}`);
}

function connectedIphone() {
  const file = join(tmpdir(), `moodify-devices-${process.pid}.json`);
  spawnSync('xcrun', ['devicectl', 'list', 'devices', '--json-output', file], { stdio: 'ignore' });
  const { devices } = JSON.parse(readFileSync(file, 'utf8')).result;
  return devices.find(
    (d) =>
      d.hardwareProperties?.platform === 'iOS' &&
      d.hardwareProperties?.reality === 'physical' &&
      d.connectionProperties?.pairingState === 'paired',
  );
}

const XCODE = [
  '-workspace', 'Moodify.xcworkspace',
  '-scheme', 'Moodify',
  '-configuration', 'Release',
  '-destination', 'generic/platform=iOS',
];

function setIosVersion() {
  const plist = join(ROOT, 'ios/Moodify/Info.plist');
  run('plutil', ['-replace', 'CFBundleShortVersionString', '-string', version, plist]);
  run('plutil', ['-replace', 'CFBundleVersion', '-string', String(buildNumber), plist]);
}

/** For the site: no signature of ours, AltStore puts on the one of whoever installs it. */
function ipa() {
  setIosVersion();
  const derived = join(ROOT, 'ios/build/ipa');
  run(
    'xcodebuild',
    [...XCODE, '-derivedDataPath', derived, 'CODE_SIGNING_ALLOWED=NO', '-quiet', 'build'],
    join(ROOT, 'ios'),
  );

  const staging = mkdtempSync(join(tmpdir(), 'moodify-ipa-'));
  const payload = join(staging, 'Payload');
  run('ditto', [join(derived, `Build/Products/Release-iphoneos/${name}.app`), join(payload, `${name}.app`)]);
  mkdirSync(join(ROOT, 'releases'), { recursive: true });
  const file = join(ROOT, 'releases', `${name}-${version}.ipa`);
  rmSync(file, { force: true });
  run('ditto', ['-c', '-k', '--norsrc', '--noextattr', '--keepParent', payload, file]);
  rmSync(staging, { recursive: true });
  console.log(`\n${file}`);
}

function ios() {
  setIosVersion();
  const settings = XCODE;
  run('xcodebuild', [...settings, '-allowProvisioningUpdates', '-quiet', 'build'], join(ROOT, 'ios'));

  const { stdout } = spawnSync('xcodebuild', [...settings, '-showBuildSettings'], {
    cwd: join(ROOT, 'ios'),
    env,
    encoding: 'utf8',
    maxBuffer: 1e8,
  });
  const dir = /^\s*TARGET_BUILD_DIR = (.+)$/m.exec(stdout)[1];
  const app = join(dir, `${name}.app`);
  console.log(`\n${app}`);

  const device = connectedIphone();
  if (!device) return console.log('No paired iPhone: not installed');
  run('xcrun', ['devicectl', 'device', 'install', 'app', '--device', device.identifier, app]);
}

const targets = { android, ios, ipa };
const target = targets[process.argv[2]];
if (!target) throw new Error('Usage: node scripts/release.mjs android|ios|ipa');
console.log(`${name} ${version} (${buildNumber})`);
target();
