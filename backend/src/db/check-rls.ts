/**
 * CI gate: every gym.* table must have tenant_id, RLS enabled AND forced, and a policy.
 * Also verifies the runtime role cannot bypass RLS.
 */
import pg from 'pg';
import { databaseConnections } from '../config/database';
import { pathToFileURL } from 'node:url';

export async function checkRls(connectionString: string): Promise<string[]> {
  const client = new pg.Client({ connectionString });
  await client.connect();
  try {
    const problems: string[] = [];
    const { rows } = await client.query<{
      table: string;
      rls: boolean;
      forced: boolean;
      has_tenant: boolean;
      policies: number;
    }>(`
      SELECT c.relname AS table, c.relrowsecurity AS rls, c.relforcerowsecurity AS forced,
             EXISTS (SELECT 1 FROM information_schema.columns col
                     WHERE col.table_schema = 'gym' AND col.table_name = c.relname AND col.column_name = 'tenant_id') AS has_tenant,
             (SELECT count(*)::int FROM pg_policies p WHERE p.schemaname = 'gym' AND p.tablename = c.relname) AS policies
      FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'gym' AND c.relkind IN ('r', 'p')
      ORDER BY c.relname`);
    for (const r of rows) {
      if (!r.has_tenant) problems.push(`gym.${r.table}: missing tenant_id column`);
      if (!r.rls) problems.push(`gym.${r.table}: RLS not enabled`);
      if (!r.forced) problems.push(`gym.${r.table}: RLS not forced`);
      if (r.policies === 0) problems.push(`gym.${r.table}: no RLS policy`);
    }
    const bypass = await client.query<{ rolbypassrls: boolean; rolsuper: boolean }>(
      `SELECT rolbypassrls, rolsuper FROM pg_roles WHERE rolname = 'gymos_app'`,
    );
    if (bypass.rows[0]?.rolbypassrls || bypass.rows[0]?.rolsuper) problems.push('role gymos_app can bypass RLS');
    return problems;
  } finally {
    await client.end();
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const url = databaseConnections(process.env).migration ?? process.env.DATABASE_URL;
  if (!url) throw new Error('Set MIGRATION_DATABASE_URL');
  checkRls(url)
    .then((problems) => {
      if (problems.length) {
        console.error('✖ RLS check failed:\n  ' + problems.join('\n  '));
        process.exit(1);
      }
      console.log('✔ RLS check passed: every gym.* table is tenant-isolated');
    })
    .catch((err) => {
      console.error(err);
      process.exit(1);
    });
}
