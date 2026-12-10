import { databaseConnections } from '../src/config/database';
/** Fresh schema for every test run: drop + migrate the TEST database (never the dev one). */
import { existsSync } from 'node:fs';
import pg from 'pg';
import { migrate } from '../src/db/migrate';

export default async function setup() {
  if (existsSync('.env')) process.loadEnvFile('.env');
  const raw = databaseConnections(process.env).migration;
  if (!raw) throw new Error('MIGRATION_DATABASE_URL is not set');
  const u = new URL(raw);
  u.pathname = `/${process.env.TEST_DATABASE_NAME ?? 'gymos_test'}`;
  if (!u.pathname.includes('test')) throw new Error(`Refusing to reset a non-test database: ${u.pathname}`);

  const c = new pg.Client({ connectionString: u.toString() });
  await c.connect();
  await c.query(
    'DROP SCHEMA IF EXISTS gym CASCADE; DROP SCHEMA IF EXISTS platform CASCADE; DROP TABLE IF EXISTS public.schema_migrations;',
  );
  await c.end();
  await migrate(u.toString(), () => undefined);
}
