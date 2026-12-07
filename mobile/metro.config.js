// Learn more https://docs.expo.dev/guides/customizing-metro/
const path = require('path');
const { getDefaultConfig } = require('expo/metro-config');

const projectRoot = __dirname;
const sharedRoot = path.resolve(projectRoot, '../packages/shared');
const sharedSrc = path.join(sharedRoot, 'src');
const SHARED_PREFIX = '@moodify/shared/';

const config = getDefaultConfig(projectRoot);

// packages/shared is plain TS source outside the project (no workspaces, see
// packages/shared/README.md): watch it, but not its own dev-only node_modules.
config.watchFolders = [...(config.watchFolders ?? []), sharedRoot];
const sharedNodeModules = new RegExp(
  `^${path.join(sharedRoot, 'node_modules').replace(/[/\\^$.*+?()[\]{}|-]/g, '\\$&')}[/\\\\].*`,
);
config.resolver.blockList = [
  ...[config.resolver.blockList ?? []].flat(),
  sharedNodeModules,
];

const upstreamResolve = config.resolver.resolveRequest;
config.resolver.resolveRequest = (context, moduleName, platform) => {
  const resolve = upstreamResolve ?? context.resolveRequest;
  if (moduleName.startsWith(SHARED_PREFIX)) {
    return resolve(context, path.join(sharedSrc, moduleName.slice(SHARED_PREFIX.length)), platform);
  }
  // Bare imports inside shared (axios) resolve from mobile/node_modules, so the
  // app has one copy of each dependency.
  const isBare = !moduleName.startsWith('.') && !path.isAbsolute(moduleName);
  if (isBare && context.originModulePath.startsWith(sharedRoot + path.sep)) {
    return resolve(
      { ...context, originModulePath: path.join(projectRoot, 'package.json') },
      moduleName,
      platform,
    );
  }
  return resolve(context, moduleName, platform);
};

module.exports = config;
