const path = require("path");
const { getDefaultConfig } = require("expo/metro-config");

const projectRoot = __dirname;
const repositoryRoot = path.resolve(projectRoot, "..");
const config = getDefaultConfig(projectRoot);

config.projectRoot = projectRoot;
config.watchFolders = [...new Set([...config.watchFolders, repositoryRoot])];

module.exports = config;
