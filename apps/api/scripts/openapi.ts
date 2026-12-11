/** Write the OpenAPI document to docs/openapi.json (used for typed clients and partner docs). */
import { writeFile } from 'node:fs/promises';
import { createApp } from '../src/app.js';
import { loadEnv } from '../src/env.js';

const env = loadEnv({ ...process.env, DATABASE_URL: 'postgres://unused', SUPABASE_JWT_SECRET: 'unused' });
const app = createApp({ sql: undefined as never, env }, async () => {
  throw new Error('no auth');
});
const res = await app.request('/v1/openapi.json');
const doc = await res.json();
await writeFile(new URL('../../../docs/openapi.json', import.meta.url), JSON.stringify(doc, null, 2) + '\n');
console.log('wrote docs/openapi.json');
