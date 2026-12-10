/**
 * DEV ONLY: drop everything and re-run migrations (`npm run db:reset`). Refuses in production.
 */
import pg from 'pg';
import { databaseConnections } from '../config/database';
import { migrate } from './migrate';

async function main() {
  if (process.env.NODE_ENV === 'production') throw new Error('Refusing to reset a production database');
  const url = databaseConnections(process.env).migration;
  if (!url) throw new Error('MIGRATION_DATABASE_URL is not set');
  const c = new pg.Client({ connectionString: url });
  await c.connect();
  await c.query(
    'DROP SCHEMA IF EXISTS gym CASCADE; DROP SCHEMA IF EXISTS platform CASCADE; DROP TABLE IF EXISTS public.schema_migrations;',
  );
  await c.end();
  console.log('✔ dropped schemas');
  await migrate(url);
}

main().catch((err) => {
  console.error(`✖ ${(err as Error).message}`);
  process.exit(1);
});
