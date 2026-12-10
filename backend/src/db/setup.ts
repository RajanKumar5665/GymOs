/**
 * One-time local setup (`npm run db:setup`):
 *   1. creates roles gymos_owner (BYPASSRLS, migrations only) and gymos_app (runtime, NO BYPASSRLS)
 *   2. creates databases `gymos` and `gymos_test` owned by gymos_owner
 *   3. runs migrations on both
 * Uses DATABASE_ADMIN_URL (a superuser). Safe to run repeatedly.
 */
import pg from 'pg';
import { databaseConnections } from '../config/database';
import { migrate } from './migrate';

function parse(url: string | undefined, name: string) {
  if (!url) throw new Error(`${name} is not set`);
  const u = new URL(url);
  return {
    user: decodeURIComponent(u.username),
    password: decodeURIComponent(u.password),
    db: u.pathname.slice(1),
    url: u,
  };
}

async function main() {
  const adminUrl = databaseConnections(process.env).admin;
  if (!adminUrl) throw new Error('DATABASE_ADMIN_URL is not set');
  const owner = parse(databaseConnections(process.env).migration, 'MIGRATION_DATABASE_URL');
  const app = parse(process.env.DATABASE_URL, 'DATABASE_URL');
  const vendorUrl = databaseConnections(process.env).vendor;
  const vendor = vendorUrl ? parse(vendorUrl, 'vendor database') : null;
  if (vendor && (vendor.user !== 'gymos_vendor' || vendor.db !== owner.db)) {
    throw new Error('VENDOR_DATABASE_URL must use gymos_vendor in the shared control database');
  }
  const testDb = process.env.TEST_DATABASE_NAME ?? 'gymos_test';

  const admin = new pg.Client({ connectionString: adminUrl });
  await admin.connect();
  const ident = (s: string) => admin.escapeIdentifier(s);
  const lit = (s: string) => admin.escapeLiteral(s);

  try {
    for (const [role, pw, bypass] of [
      [owner.user, owner.password, true],
      [app.user, app.password, false],
      ...(vendor ? [[vendor.user, vendor.password, false] as const] : []),
    ] as const) {
      const exists = (await admin.query('SELECT 1 FROM pg_roles WHERE rolname = $1', [role])).rowCount;
      const attrs = `LOGIN PASSWORD ${lit(pw)} ${bypass ? 'BYPASSRLS' : 'NOBYPASSRLS'} NOSUPERUSER NOCREATEDB NOCREATEROLE`;
      await admin.query(`${exists ? 'ALTER' : 'CREATE'} ROLE ${ident(role)} WITH ${attrs}`);
      console.log(`✔ role ${role} ${exists ? 'updated' : 'created'}`);
    }

    for (const db of [owner.db, testDb]) {
      const exists = (await admin.query('SELECT 1 FROM pg_database WHERE datname = $1', [db])).rowCount;
      if (!exists) {
        await admin.query(`CREATE DATABASE ${ident(db)} OWNER ${ident(owner.user)} ENCODING 'UTF8'`);
        console.log(`✔ database ${db} created`);
      } else console.log(`• database ${db} exists`);
      await admin.query(`REVOKE ALL ON DATABASE ${ident(db)} FROM PUBLIC`);
      await admin.query(`GRANT CONNECT ON DATABASE ${ident(db)} TO ${ident(app.user)}`);
      if (vendor) await admin.query(`GRANT CONNECT ON DATABASE ${ident(db)} TO ${ident(vendor.user)}`);
      // Statement timeout for the runtime role
      await admin.query(`ALTER ROLE ${ident(app.user)} IN DATABASE ${ident(db)} SET statement_timeout = '5s'`);
      if (vendor)
        await admin.query(`ALTER ROLE ${ident(vendor.user)} IN DATABASE ${ident(db)} SET statement_timeout = '5s'`);
    }
  } finally {
    await admin.end();
  }

  for (const db of [owner.db, testDb]) {
    const u = new URL(owner.url);
    u.pathname = `/${db}`;
    console.log(`\nMigrating ${db}…`);
    await migrate(u.toString());
    if (vendor) {
      const ownerConnection = new pg.Client({ connectionString: u.toString() });
      await ownerConnection.connect();
      try {
        await ownerConnection.query('SELECT platform.grant_vendor_runtime()');
        await ownerConnection.query('SELECT platform.grant_residency_runtime()');
      } finally {
        await ownerConnection.end();
      }
    }
  }
  console.log('\n✔ Setup complete. Next: npm run db:seed (creates a vendor admin + demo gym).');
}

main().catch((err) => {
  console.error(`✖ ${(err as Error).message}`);
  process.exit(1);
});
