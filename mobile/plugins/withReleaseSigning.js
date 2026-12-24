const { withAppBuildGradle } = require('expo/config-plugins');

/**
 * Signs Android release builds with the app's own key instead of the template's
 * public debug key. The key and its passwords stay out of the repo, in
 * ~/.moodify-signing/keystore.properties (storeFile, storePassword, keyAlias,
 * keyPassword). Without that file release builds keep the debug key.
 */
const LOAD = `def releaseSigning = new Properties()
def releaseSigningFile = new File(System.getProperty('user.home'), '.moodify-signing/keystore.properties')
if (releaseSigningFile.exists()) {
    releaseSigningFile.withInputStream { releaseSigning.load(it) }
} else {
    logger.warn("No \${releaseSigningFile}: release builds are signed with the debug key")
}

`;

const CONFIG = `        if (releaseSigningFile.exists()) {
            release {
                storeFile file(releaseSigning['storeFile'])
                storePassword releaseSigning['storePassword']
                keyAlias releaseSigning['keyAlias']
                keyPassword releaseSigning['keyPassword']
            }
        }
`;

function replaceOnce(source, pattern, replacement) {
  if (!pattern.test(source)) throw new Error(`withReleaseSigning: ${pattern} not found in app/build.gradle`);
  return source.replace(pattern, replacement);
}

function addReleaseSigning(gradle) {
  if (gradle.includes('releaseSigningFile')) return gradle;
  let out = replaceOnce(gradle, /^android \{/m, (m) => LOAD + m);
  out = replaceOnce(out, /^ {4}signingConfigs \{\n/m, (m) => m + CONFIG);
  return replaceOnce(
    out,
    /(^ {8}release \{\n(?: {12}\/\/.*\n)*) {12}signingConfig signingConfigs\.debug/m,
    (_, head) =>
      `${head}            signingConfig releaseSigningFile.exists() ? signingConfigs.release : signingConfigs.debug`,
  );
}

module.exports = (config) =>
  withAppBuildGradle(config, (mod) => {
    mod.modResults.contents = addReleaseSigning(mod.modResults.contents);
    return mod;
  });
module.exports.addReleaseSigning = addReleaseSigning;
