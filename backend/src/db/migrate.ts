/**
 * Forward-only SQL migration runner.
 *  - Files: src/db/migrations/NNNN_name.sql, applied in order, each in its own transaction.
 *  - A file starting with `-- no-transaction` runs outside a transaction (CREATE INDEX CONCURRENTLY).
 *  - Checksums are stored; editing an applied migration aborts the run.
 *  - Runs as the owner role (MIGRATION_DATABASE_URL), never as the app role.
 */
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import pg from 'pg';
import { databaseConnections } from '../config/database';

const moduleDir = path.dirname(fileURLToPath(import.meta.url));
const sourceMigrations = path.join(moduleDir, 'migrations');
const MIGRATIONS_DIR = existsSync(sourceMigrations)
  ? sourceMigrations
  : path.resolve(moduleDir, '../src/db/migrations');
const LOCK_ID = 727_001;

export async function migrate(connectionString: string, log: (m: string) => void = console.log): Promise<number> {
  const client = new pg.Client({ connectionString, application_name: 'gymos-migrate' });
  await client.connect();
  try {
    await client.query('SELECT pg_advisory_lock($1)', [LOCK_ID]);
    await client.query(`CREATE TABLE IF NOT EXISTS public.schema_migrations (
      version text PRIMARY KEY, checksum text NOT NULL, applied_at timestamptz NOT NULL DEFAULT now())`);

    const applied = new Map(
      (
        await client.query<{ version: string; checksum: string }>(
          'SELECT version, checksum FROM public.schema_migrations',
        )
      ).rows.map((r) => [r.version, r.checksum]),
    );

    const files = (await readdir(MIGRATIONS_DIR)).filter((f) => /^\d{4}_[\w-]+\.sql$/.test(f)).sort();
    let count = 0;
    for (const file of files) {
      const sqlText = await readFile(path.join(MIGRATIONS_DIR, file), 'utf8');
      const checksum = createHash('sha256').update(sqlText.replace(/\r\n/g, '\n')).digest('hex');
      const prev = applied.get(file);
      if (prev) {
        if (prev !== checksum)
          throw new Error(`Migration ${file} was modified after being applied. Create a new migration instead.`);
        continue;
      }
      const noTx = sqlText.trimStart().startsWith('-- no-transaction');
      log(`→ applying ${file}`);
      try {
        if (!noTx) await client.query('BEGIN');
        await client.query(sqlText);
        await client.query('INSERT INTO public.schema_migrations (version, checksum) VALUES ($1, $2)', [
          file,
          checksum,
        ]);
        if (!noTx) await client.query('COMMIT');
      } catch (err) {
        if (!noTx) await client.query('ROLLBACK').catch(() => undefined);
        throw new Error(`Migration ${file} failed: ${(err as Error).message}`);
      }
      count++;
    }
    log(count ? `✔ applied ${count} migration(s)` : '✔ database is up to date');
    return count;
  } finally {
    await client.query('SELECT pg_advisory_unlock($1)', [LOCK_ID]).catch(() => undefined);
    await client.end();
  }
}

// CLI
const entry = process.argv[1];
if (entry && path.basename(entry) === 'migrate.ts' && import.meta.url === pathToFileURL(entry).href) {
  const url = databaseConnections(process.env).migration;
  if (!url) {
    console.error('MIGRATION_DATABASE_URL is not set');
    process.exit(1);
  }
  migrate(url).catch((err) => {
    console.error(`✖ ${(err as Error).message}`);
    process.exit(1);
  });
}
