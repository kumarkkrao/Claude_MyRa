import { createDb } from '../src/index.js';
import { runMigrations } from '../src/migrate.js';

const args = new Set(process.argv.slice(2));
const sql = createDb({ max: 1 });
const localShim = process.env.DB_LOCAL_SHIM === '1';
try {
  if (args.has('--reset')) {
    if (process.env.ALLOW_DB_RESET !== '1')
      throw new Error('Set ALLOW_DB_RESET=1 to drop and recreate the public schema');
    await sql.unsafe('drop schema if exists public cascade; create schema public;');
  }
  if (args.has('--seed-only')) {
    await runMigrations(sql, { localShim, seed: true, log: console.log });
  } else {
    await runMigrations(sql, {
      localShim,
      seed: args.has('--seed') || args.has('--reset'),
      log: console.log,
    });
  }
} finally {
  await sql.end();
}
