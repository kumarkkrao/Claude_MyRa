import { serve } from '@hono/node-server';
import { createDb } from '@mera/db';
import { createApp } from './app.js';
import { loadEnv } from './env.js';

const env = loadEnv();
const sql = createDb({ url: env.DATABASE_URL, max: 20 });
const app = createApp({ sql, env });

const server = serve({ fetch: app.fetch, port: env.PORT }, (info) => {
  console.log(
    JSON.stringify({ level: 'info', msg: `MERA API listening on :${info.port}`, env: env.APP_ENV }),
  );
});

const shutdown = async () => {
  server.close();
  await sql.end({ timeout: 5 });
  process.exit(0);
};
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
