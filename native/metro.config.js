const path = require("path");
const { getDefaultConfig } = require("expo/metro-config");

const projectRoot = __dirname;
const repositoryRoot = path.resolve(projectRoot, "..");
const config = getDefaultConfig(projectRoot);

config.projectRoot = projectRoot;
config.watchFolders = [...new Set([...config.watchFolders, repositoryRoot])];

if (process.env.EAS_BUILD_PROFILE === "production") {
  const resolveRequest = config.resolver.resolveRequest;
  config.resolver.resolveRequest = (context, moduleName, platform) => {
    if (context.originModulePath === path.join(projectRoot, "backend.ts") &&
        moduleName === "./controlledTestMode") {
      return { filePath: path.join(projectRoot, "controlledTestMode.production.ts"), type: "sourceFile" };
    }
    return resolveRequest
      ? resolveRequest(context, moduleName, platform)
      : context.resolveRequest(context, moduleName, platform);
  };
}

module.exports = config;
