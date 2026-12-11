import { readdir, readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type postgres from 'postgres';

const here = fileURLToPath(new URL('.', import.meta.url));
export const repoRoot = resolve(here, '../../..');
export const migrationsDir = join(repoRoot, 'supabase/migrations');
export const seedFile = join(repoRoot, 'supabase/seed.sql');
const shimFile = join(here, '../sql/local-shim.sql');

export interface MigrateOptions {
  /** Apply the Supabase stand-ins first (plain Postgres only). */
  localShim?: boolean;
  seed?: boolean;
  log?: (msg: string) => void;
}

/** Apply pending SQL migrations in filename order. Records applied files in public.schema_migrations. */
export async function runMigrations(sql: postgres.Sql, opts: MigrateOptions = {}): Promise<string[]> {
  const log = opts.log ?? (() => {});
  if (opts.localShim) await sql.unsafe(await readFile(shimFile, 'utf8'));
  await sql`create table if not exists public.schema_migrations (name text primary key, applied_at timestamptz not null default now())`;
  const applied = new Set(
    (await sql<{ name: string }[]>`select name from public.schema_migrations`).map((r) => r.name),
  );
  const files = (await readdir(migrationsDir)).filter((f) => f.endsWith('.sql')).sort();
  const done: string[] = [];
  for (const file of files) {
    if (applied.has(file)) continue;
    const text = await readFile(join(migrationsDir, file), 'utf8');
    await sql.begin(async (tx) => {
      await tx.unsafe(text);
      await tx`insert into public.schema_migrations (name) values (${file})`;
    });
    log(`applied ${file}`);
    done.push(file);
  }
  if (opts.seed) {
    await sql.begin(async (tx) => {
      await tx.unsafe(await readFile(seedFile, 'utf8'));
    });
    log('seeded');
  }
  return done;
}
