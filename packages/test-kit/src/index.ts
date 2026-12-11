import { runMigrations, type Sql } from '@mera/db';
import { randomBytes, randomUUID } from 'node:crypto';
import postgres from 'postgres';

/**
 * Integration-test database: a fresh, migrated and seeded Postgres database per test file.
 * Needs TEST_DATABASE_URL pointing at a server where the user may CREATE DATABASE
 * (default: postgres://postgres@localhost:54329/postgres — see docs/DEVELOPMENT.md).
 */
export interface TestDb {
  sql: Sql;
  url: string;
  drop(): Promise<void>;
}

const adminUrl = () => process.env.TEST_DATABASE_URL ?? 'postgres://postgres@localhost:54329/postgres';

export async function createTestDb(): Promise<TestDb> {
  const name = `mera_t_${randomBytes(6).toString('hex')}`;
  const admin = postgres(adminUrl(), { max: 1, onnotice: () => {} });
  await admin.unsafe(`create database ${name}`);
  await admin.end();
  const u = new URL(adminUrl());
  u.pathname = `/${name}`;
  const url = u.toString();
  const sql = postgres(url, { max: 5, onnotice: () => {}, transform: { undefined: null } });
  await runMigrations(sql, { localShim: true, seed: true });
  return {
    sql,
    url,
    async drop() {
      await sql.end();
      const a = postgres(adminUrl(), { max: 1, onnotice: () => {} });
      await a.unsafe(`drop database if exists ${name} with (force)`);
      await a.end();
    },
  };
}

export const newUserId = (): string => randomUUID();
