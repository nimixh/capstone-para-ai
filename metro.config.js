const { getDefaultConfig } = require('expo/metro-config')

const config = getDefaultConfig(__dirname)

// Route maps are HTML documents loaded by WebView, rather than JavaScript source modules.
config.resolver.assetExts.push('html')

module.exports = config
