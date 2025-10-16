const path = require('path');
const fs = require('fs');
const { getDefaultConfig } = require('expo/metro-config');

const projectRoot = __dirname;
const config = getDefaultConfig(projectRoot);

const modulePath = path.join(projectRoot, 'node_modules', 'expo-in-app-purchases');
if (!fs.existsSync(modulePath)) {
  config.resolver = config.resolver || {};
  config.resolver.extraNodeModules = config.resolver.extraNodeModules || {};
  config.resolver.extraNodeModules['expo-in-app-purchases'] = path.resolve(projectRoot, 'shims/expo-in-app-purchases.js');
}

module.exports = config;
