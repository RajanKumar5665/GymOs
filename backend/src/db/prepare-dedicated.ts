import { stdin } from 'node:process';
import pg from 'pg';
import { z } from 'zod';
import { config } from '../config';
import { migrate } from './migrate';

async function prepare() {
  const tenantId = z.uuid().parse(process.argv[2]);
  if (stdin.isTTY) throw new Error('Pass the migration owner URL through standard input using a masked prompt');
  let input = '';
  for await (const chunk of stdin) {
    input += String(chunk);
    if (input.length > 4096) throw new Error('The migration URL is too long');
  }
  const url = URL.parse(input.trim());
  if (!url || !['postgres:', 'postgresql:'].includes(url.protocol) || url.username !== 'gymos_owner') {
    throw new Error('Use the gymos_owner URL for the dedicated database');
  }
  const shared = new pg.Client({ connectionString: config.DATABASE_URL, connectionTimeoutMillis: 5000 });
  const target = new pg.Client({ connectionString: url.href, connectionTimeoutMillis: 5000 });
  try {
    await shared.connect();
    await target.connect();
    const central = await shared.query<{ id: string }>(
      'SELECT store_id AS id FROM platform.residency_store WHERE singleton AND dedicated_tenant_id IS NULL',
    );
    if (!central.rows[0]) throw new Error('Migrate and verify the shared database first');
    const role = await target.query<{
      owner: boolean;
      bypass: boolean;
      unsafe: boolean;
      version: number;
      marked: boolean;
    }>(`
      SELECT pg_has_role(d.datdba, 'MEMBER') AS owner, r.rolbypassrls AS bypass,
        (r.rolsuper OR r.rolcreatedb OR r.rolcreaterole) AS unsafe,
        current_setting('server_version_num')::int AS version, to_regclass('platform.residency_store') IS NOT NULL AS marked
      FROM pg_database d JOIN pg_roles r ON r.rolname = current_user WHERE d.datname = current_database()`);
    const targetRole = role.rows[0];
    if (!targetRole?.owner || !targetRole.bypass || targetRole.unsafe || targetRole.version < 180000) {
      throw new Error('Use the GymOS migration owner on PostgreSQL 18 or newer');
    }
    if (targetRole.marked) {
      const identity = await target.query<{ id: string }>(
        'SELECT store_id AS id FROM platform.residency_store WHERE singleton',
      );
      if (identity.rows[0]?.id === central.rows[0].id) throw new Error('The target is the shared database');
    }
    await migrate(url.href);
    await target.query('SELECT platform.prepare_dedicated_gym($1)', [tenantId]);
    console.log('Dedicated database prepared for the selected gym. Register its gymos_app URL in Vendor Console.');
  } finally {
    await Promise.allSettled([shared.end(), target.end()]);
  }
}

prepare().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : 'Dedicated database preparation failed');
  process.exitCode = 1;
});
