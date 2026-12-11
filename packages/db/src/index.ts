import postgres from 'postgres';

export type Sql = postgres.Sql;
export type TxSql = postgres.TransactionSql;
export type { JSONValue } from 'postgres';

export interface DbOptions {
  url?: string;
  max?: number;
}

/** Create a pooled connection. Only packages/domain and server entrypoints may call this. */
export function createDb(opts: DbOptions = {}): Sql {
  const url = opts.url ?? process.env.DATABASE_URL;
  if (!url) throw new Error('DATABASE_URL is not set');
  return postgres(url, {
    max: opts.max ?? 10,
    onnotice: () => {},
    transform: { undefined: null },
    connection: { application_name: 'mera' },
  });
}

export { runMigrations } from './migrate.js';
