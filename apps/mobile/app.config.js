/**
 * app.json holds the app's settings. One is added here only when the browser version is built for
 * the website (scripts/export-web.mjs): it lives under /app on the site's address. Phone builds and
 * Expo Go never get it, so app links and in-app addresses on phones stay as they are.
 */
module.exports = ({ config }) =>
  process.env.MERA_WEB_BASE_URL
    ? { ...config, experiments: { ...config.experiments, baseUrl: process.env.MERA_WEB_BASE_URL } }
    : config;
