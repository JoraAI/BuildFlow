/**
 * babel-preset-expo 54+ (hoisted in the monorepo) imports `env` from this path in dev.
 * Expo SDK 51 does not ship expo/virtual/env — shim for local web bundling.
 */
const env = typeof process !== 'undefined' && process.env ? process.env : {};

module.exports = { env };