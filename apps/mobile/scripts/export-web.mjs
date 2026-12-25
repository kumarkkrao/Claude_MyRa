/**
 * Builds the browser version of the app into the website (apps/web/public/app), so that the
 * website serves it at /app, on the same address as the public pages.
 *
 *   node scripts/export-web.mjs              local: API at http://localhost:8787, dev sign-in allowed
 *   MERA_API_URL=https://api.example node scripts/export-web.mjs --production
 */
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const production = process.argv.includes('--production');
const out = join(here, '..', '..', 'web', 'public', 'app');
rmSync(out, { recursive: true, force: true });
const env = {
  ...process.env,
  EXPO_PUBLIC_API_URL: process.env.MERA_API_URL ?? 'http://localhost:8787',
  EXPO_PUBLIC_ALLOW_DEV_TOKEN: production ? 'false' : 'true',
  NODE_ENV: 'production',
  MERA_WEB_BASE_URL: '/app',
};
// Run Expo's own command file with this Node, not through npx: on Windows npx can pick the
// wrong folder in a pnpm workspace ("Cannot find module ...\\apps\\expo\\bin\\cli").
const expoCli = createRequire(join(here, '..', 'package.json')).resolve('expo/bin/cli');
const r = spawnSync(process.execPath, [expoCli, 'export', '--platform', 'web', '--output-dir', out], {
  cwd: join(here, '..'),
  env,
  stdio: 'inherit',
});
process.exit(r.status ?? 1);
