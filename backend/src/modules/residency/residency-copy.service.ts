import { createHash } from 'node:crypto';
import pg from 'pg';
import { config } from '../../config';
import { migrate } from '../../db/migrate';
import { manualResidencyUrl } from '../../db/manual-residency-url';
import { vendorDb } from '../../db/sql';
import { decrypt } from '../../lib/crypto';
import { residencyCopyRepo as repo, type StoreMarker, type TenantSeed } from './residency-copy.repo';
import { residencyRepo } from './residency.repo';

const dbName = (url: string) => new URL(url).pathname;
const endpoint = (url: string) => {
  const address = new URL(url);
  return address.hostname + ':' + (address.port || '5432');
};

export class CopyVerificationError extends Error {
  constructor(readonly table: string) {
    super('Tenant row verification failed');
  }
}

async function connect(url: string): Promise<pg.Client> {
  const connection = new pg.Client({
    connectionString: url,
    connectionTimeoutMillis: 5_000,
    statement_timeout: 30_000,
    application_name: 'gymos-residency',
  });
  await connection.connect();
  return connection;
}

async function copyConnection(profile: string | null, tenantId: string) {
  const credential = profile ? await residencyRepo.credential(vendorDb(), tenantId, profile) : null;
  if (credential) return { url: manualResidencyUrl(decrypt(credential.encryptedUrl)), manual: true };
  const url = profile ? config.residencyProfiles.get(profile)?.provisioningUrl : config.MIGRATION_DATABASE_URL;
  if (!url) throw new Error('The provisioning login is unavailable');
  return { url, manual: false };
}

export async function inspectManual(url: string, shared: string, tenantId: string) {
  const runtime = await connect(url);
  try {
    const info = await repo.inspect(runtime);
    if (
      info.user !== 'gymos_app' ||
      info.unsafe ||
      info.bypass ||
      info.owner ||
      info.writable ||
      info.version < 180000 ||
      !info.marked
    ) {
      throw new Error('Use the restricted GymOS PostgreSQL 18 runtime login');
    }
    const marker = await repo.marker(runtime);
    if (marker.id === shared || marker.tenantId !== tenantId || !marker.manualCopy) {
      throw new Error('Prepare the database for this gym before registering it');
    }
    const central = await connect(config.DATABASE_URL);
    try {
      if (
        JSON.stringify(await repo.migrationManifest(runtime)) !== JSON.stringify(await repo.migrationManifest(central))
      ) {
        throw new Error('Apply the same migration files to both databases');
      }
    } finally {
      await central.end();
    }
    return marker;
  } finally {
    await runtime.end();
  }
}

export async function inspectProfile(profile: string, shared: string, tenantId: string, initialize: boolean) {
  const connection = await copyConnection(profile, tenantId);
  if (connection.manual) return inspectManual(connection.url, shared, tenantId);
  const provisioning = connection.url;
  const serving = config.residencyProfiles.get(profile)?.servingUrl;
  if (!serving || dbName(provisioning) !== dbName(serving) || dbName(serving) === dbName(config.DATABASE_URL)) {
    throw new Error('Use a dedicated database with matching application and migration database names');
  }
  const owner = await connect(provisioning);
  try {
    const ownerInfo = await repo.inspect(owner);
    if (
      !ownerInfo.owner ||
      ownerInfo.user !== 'gymos_owner' ||
      !ownerInfo.bypass ||
      ownerInfo.unsafe ||
      ownerInfo.version < 180000
    ) {
      throw new Error('The provisioning connection must use the GymOS PostgreSQL migration owner');
    }
    const runtime = await connect(serving);
    try {
      const info = await repo.inspect(runtime);
      if (
        info.user !== 'gymos_app' ||
        info.unsafe ||
        info.bypass ||
        info.owner ||
        info.writable ||
        info.version < 180000
      ) {
        throw new Error('The serving connection needs GymOS runtime with no owner, DDL or bypass privileges');
      }
      if (ownerInfo.marked !== info.marked) throw new Error('The profile connections must address the same database');
      if (ownerInfo.marked) {
        const a = await repo.marker(owner);
        const b = await repo.marker(runtime);
        if (a.id !== b.id || a.id === shared || (a.tenantId && a.tenantId !== tenantId))
          throw new Error('The database belongs to another route');
        if (!initialize) return a;
      } else if (endpoint(provisioning) !== endpoint(serving)) {
        throw new Error('Use the same database endpoint for initial provisioning and serving');
      }
      if (!initialize) return null;
      await migrate(provisioning, () => undefined);
      const a = await repo.marker(owner);
      const b = await repo.marker(runtime);
      if (a.id !== b.id || a.id === shared)
        throw new Error('The database identity does not match the selected profile');
      return a;
    } finally {
      await runtime.end();
    }
  } finally {
    await owner.end();
  }
}

export async function copyTenant(params: {
  tenant: TenantSeed;
  source: string | null;
  sourceId: string;
  destination: string | null;
  destinationId: string;
}) {
  const { tenant, source, sourceId, destination, destinationId } = params;
  if (sourceId === destinationId) throw new Error('Source and target are the same store');
  const sourceConnection = await copyConnection(source, tenant.id);
  const targetConnection = await copyConnection(destination, tenant.id);
  const from = await connect(sourceConnection.url);
  try {
    const to = await connect(targetConnection.url);
    try {
      await from.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
      await to.query('BEGIN');
      await repo.readSettings(from);
      await repo.copySettings(to);
      if (sourceConnection.manual) await repo.scope(from, tenant.id);
      if (targetConnection.manual) {
        await repo.scope(to, tenant.id);
        await repo.lockManualStore(to, destinationId);
      }
      assertMarker(await repo.marker(from), sourceId, source ? tenant.id : null);
      assertMarker(
        await repo.marker(to, !targetConnection.manual),
        destinationId,
        destination ? tenant.id : null,
        !!destination && !targetConnection.manual,
      );
      const shapes = await repo.shapes(from);
      if (JSON.stringify(shapes) !== JSON.stringify(await repo.shapes(to)))
        throw new Error('Source and target migrations differ');
      const versions = await repo.migrationManifest(from);
      if (JSON.stringify(versions) !== JSON.stringify(await repo.migrationManifest(to)))
        throw new Error('Source and target migration checksums differ');
      if (targetConnection.manual) {
        await repo.preparedAction(to, tenant.id, 'seed', JSON.stringify(tenant));
      } else if (destination) {
        if (await repo.hasOtherTenants(to, tenant.id, shapes))
          throw new Error('Dedicated database already contains another gym');
        await repo.bind(to, tenant.id);
        await repo.seedTenant(to, tenant);
      }
      for (const shape of [...shapes].reverse()) {
        if (targetConnection.manual && shape.name === 'master_values')
          await repo.preparedAction(to, tenant.id, 'clear-master-values');
        else await repo.clear(to, tenant.id, shape);
      }
      const verification: Record<string, { rows: number; totalsPaise: Record<string, string> }> = {};
      for (const shape of shapes) {
        const expected = await tableFingerprint(from, tenant.id, shape, to, targetConnection.manual);
        const actual = await tableFingerprint(to, tenant.id, shape);
        if (JSON.stringify(expected) !== JSON.stringify(actual)) throw new CopyVerificationError(shape.name);
        verification[shape.name] = { rows: actual.count, totalsPaise: actual.money };
      }
      const identityLinks = await repo.identityLinks(to, tenant.id);
      await to.query('COMMIT');
      await from.query('COMMIT');
      return { verification, identityLinks };
    } finally {
      await to.end();
    }
  } finally {
    await from.end();
  }
}

export async function verifyPointer(tenantId: string, fromProfile: string, toProfile: string, storeId: string) {
  const previous = await copyConnection(fromProfile, tenantId);
  const next = await copyConnection(toProfile, tenantId);
  const from = await connect(previous.url);
  try {
    const to = await connect(next.url);
    try {
      await from.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
      await to.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
      await repo.readSettings(from);
      await repo.readSettings(to);
      if (previous.manual) await repo.scope(from, tenantId);
      if (next.manual) await repo.scope(to, tenantId);
      assertMarker(await repo.marker(from), storeId, tenantId);
      assertMarker(await repo.marker(to), storeId, tenantId);
      const shapes = await repo.shapes(from);
      if (JSON.stringify(shapes) !== JSON.stringify(await repo.shapes(to)))
        throw new Error('The repair route has a different schema');
      const verification: Record<string, { rows: number; totalsPaise: Record<string, string> }> = {};
      for (const shape of shapes) {
        const expected = await tableFingerprint(from, tenantId, shape);
        const actual = await tableFingerprint(to, tenantId, shape);
        if (JSON.stringify(expected) !== JSON.stringify(actual)) throw new CopyVerificationError(shape.name);
        verification[shape.name] = { rows: actual.count, totalsPaise: actual.money };
      }
      return verification;
    } finally {
      await to.end();
    }
  } finally {
    await from.end();
  }
}

function assertMarker(marker: StoreMarker, expected: string, tenantId: string | null, allowUnassigned = false) {
  if (marker.id !== expected || (marker.tenantId !== tenantId && !(allowUnassigned && marker.tenantId === null))) {
    throw new Error('A database connection does not match the registry');
  }
}

async function tableFingerprint(
  connection: pg.Client,
  tenantId: string,
  shape: Awaited<ReturnType<typeof repo.shapes>>[number],
  destination?: pg.Client,
  manual = false,
) {
  const hash = createHash('sha256');
  let after: string | null = null;
  let count = 0;
  while (true) {
    const rows = await repo.page(connection, tenantId, shape, after);
    if (!rows.length) break;
    if (destination) {
      if (manual && shape.name === 'members') {
        await repo.preparedAction(destination, tenantId, 'insert-members', '[' + rows.join(',') + ']');
      } else {
        await repo.insert(destination, tenantId, shape, rows);
      }
    }
    for (const row of rows) hash.update(row + '\n');
    count += rows.length;
    after = rows.at(-1)!;
  }
  return { count, money: await repo.amounts(connection, tenantId, shape), hash: hash.digest('hex') };
}
