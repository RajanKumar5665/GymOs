import type { VendorCtx } from '../../lib/context';
import pg from 'pg';
import { randomBytes } from 'node:crypto';
import { AppError } from '../../lib/errors';
import { config } from '../../config';
import { manualResidencyUrl } from '../../db/manual-residency-url';
import { isUniqueViolation, vendorDb, withVendor, wrap } from '../../db/sql';
import { queueRepo } from '../../jobs/queue.repo';
import { encrypt } from '../../lib/crypto';
import { audit } from '../platform/audit.repo';
import {
  CopyVerificationError,
  copyTenant,
  inspectManual,
  inspectProfile,
  verifyPointer,
} from './residency-copy.service';
import { residencyRepo as repo, type Move } from './residency.repo';

export interface MoveInput {
  mode: 'SHARED' | 'DEDICATED';
  profile?: string;
  confirmHostname: string;
  reason: string;
  repair: boolean;
}

export const residencyService = {
  async get(tenantId: string) {
    const db = vendorDb();
    const [tenant, moves, manualConnections] = await Promise.all([
      repo.registry(db, tenantId),
      repo.moves(db, tenantId),
      repo.connections(db, tenantId),
    ]);
    return {
      hostname: tenant.hostname,
      mode: tenant.mode,
      profile: tenant.profile,
      readOnly: moves.some((move) => move.state === 'COPYING'),
      profiles: [...config.residencyProfiles.keys()].sort(),
      manualConnections,
      moves,
    };
  },
  async register(tenantId: string, input: { label: string; databaseUrl: string }, ctx: VendorCtx) {
    const url = manualResidencyUrl(input.databaseUrl);
    const db = vendorDb();
    const [tenant, shared] = await Promise.all([repo.registry(db, tenantId), repo.centralStore(db)]);
    if (tenant.status === 'ARCHIVED') throw new AppError('CONFLICT', 'This gym is closed');
    try {
      await inspectManual(url, shared.id, tenantId);
    } catch {
      throw new AppError(
        'CONFLICT',
        'Connection could not be verified. Prepare the dedicated database for this gym, check the runtime login and confirm the migration versions match.',
      );
    }
    return withVendor(async (tx) => {
      await repo.routeLock(tx, tenantId);
      if ((await repo.registry(tx, tenantId)).status === 'ARCHIVED')
        throw new AppError('CONFLICT', 'This gym is closed');
      const profile = 'direct-' + randomBytes(16).toString('hex');
      const connection = await repo.addConnection(tx, tenantId, profile, input.label, encrypt(url));
      await audit(tx, ctx.actor, { tenantId, action: 'residency.connection.register', after: { profile } });
      return connection;
    });
  },
  move: (tenantId: string, moveId: string) => repo.byId(vendorDb(), tenantId, moveId),
  async test(tenantId: string, profile: string, ctx: VendorCtx) {
    const db = vendorDb();
    const [, shared] = await Promise.all([repo.registry(db, tenantId), repo.centralStore(db)]);
    let marker;
    try {
      marker = await inspectProfile(profile, shared.id, tenantId, false);
    } catch {
      await withVendor((tx) =>
        audit(tx, ctx.actor, { tenantId, action: 'residency.connection.test', after: { profile, passed: false } }),
      );
      throw new AppError('CONFLICT', 'Connection test failed. Check the profile, login grants and database identity.');
    }
    await withVendor((tx) =>
      audit(tx, ctx.actor, { tenantId, action: 'residency.connection.test', after: { profile, passed: true } }),
    );
    return { reachable: true, initialized: !!marker, assigned: marker?.tenantId === tenantId };
  },
  async request(tenantId: string, input: MoveInput, ctx: VendorCtx) {
    return withVendor(async (db) => {
      await repo.routeLock(db, tenantId);
      const tenant = await repo.registry(db, tenantId);
      if (tenant.status === 'ARCHIVED') throw new AppError('CONFLICT', 'This gym is closed');
      if (tenant.hostname !== input.confirmHostname)
        throw new AppError('VALIDATION_FAILED', 'Type the gym hostname exactly as shown');
      if (
        input.mode === 'DEDICATED' &&
        (!input.profile ||
          (!config.residencyProfiles.has(input.profile) && !(await repo.credential(db, tenantId, input.profile))))
      ) {
        throw new AppError('VALIDATION_FAILED', 'Choose a configured dedicated database profile');
      }
      if (input.repair && (tenant.mode !== 'DEDICATED' || input.mode !== 'DEDICATED' || !tenant.storeId)) {
        throw new AppError('CONFLICT', 'Pointer repair requires a recorded dedicated database identity');
      }
      if (!input.repair && tenant.mode === input.mode)
        throw new AppError('CONFLICT', 'Choose a different residency mode');
      const move = await repo.request(db, tenant, ctx.vendorId, {
        ...input,
        profile: input.mode === 'DEDICATED' ? input.profile! : null,
      });
      await queueRepo.enqueue(
        db,
        'residency.move',
        { tenantId, moveId: move.id },
        { tenantId, dedupeKey: `residency:${move.id}` },
      );
      await audit(db, ctx.actor, {
        tenantId,
        action: 'residency.request',
        entityId: move.id,
        after: { mode: move.toMode, profile: move.toRef, repair: move.repair, reason: move.reason },
      });
      return move;
    }).catch((error: unknown) => {
      if (isUniqueViolation(error, 'tenant_database_moves_active'))
        throw new AppError('CONFLICT', 'A move is already in progress');
      throw error;
    });
  },
};

export async function runResidencyMove(tenantId: string, moveId: string) {
  const lock = new pg.Client({
    connectionString: config.VENDOR_DATABASE_URL ?? config.DATABASE_URL,
    connectionTimeoutMillis: 5_000,
    application_name: 'gymos-residency-worker',
  });
  await lock.connect();
  try {
    if (!(await repo.workerLock(wrap(lock, null), moveId)).acquired)
      throw new Error('Residency move is already being processed');
    const move = await withVendor(async (db) => {
      await repo.routeLock(db, tenantId);
      const move = await repo.byId(db, tenantId, moveId);
      if (!(await repo.copying(db, tenantId, moveId))) return null;
      return move;
    });
    if (!move) return;
    try {
      await executeMove(move);
    } catch (error) {
      const failure =
        error instanceof CopyVerificationError
          ? `Copy verification failed for ${error.table}. The previous route remains active.`
          : 'The target could not be verified and activated. The previous route remains active.';
      await withVendor(async (db) => {
        await repo.routeLock(db, tenantId);
        await repo.fail(db, tenantId, moveId, failure);
        await audit(
          db,
          { type: 'VENDOR', id: move.actorId },
          { tenantId, action: 'residency.failed', entityId: moveId },
        );
      });
    }
  } finally {
    await lock.end();
  }
}

async function executeMove(move: Move) {
  const db = vendorDb();
  const [tenant, shared] = await Promise.all([repo.registry(db, move.tenantId), repo.centralStore(db)]);
  if (tenant.mode !== move.fromMode || tenant.profile !== move.fromRef || tenant.storeId !== move.fromStoreId)
    throw new Error('The source route changed');
  const target = move.toRef ? await inspectProfile(move.toRef, shared.id, move.tenantId, !move.repair) : null;
  if (move.toRef && !target) throw new Error('The target database is uninitialized');
  if (move.repair && (!target || target.id !== move.fromStoreId || target.tenantId !== move.tenantId))
    throw new Error('The repair target does not match');
  const sourceId = move.fromMode === 'SHARED' ? shared.id : move.fromStoreId;
  if (!sourceId) throw new Error('The source database identity is unavailable');
  const result = move.repair
    ? null
    : await copyTenant({
        tenant,
        source: move.fromRef,
        sourceId,
        destination: move.toRef,
        destinationId: target?.id ?? shared.id,
      });
  const verification =
    result?.verification ?? (await verifyPointer(move.tenantId, move.fromRef!, move.toRef!, sourceId));
  await withVendor(async (tx) => {
    // Every old route holds a shared lock until it has committed. New requests resolve after this commits.
    await repo.routeLock(tx, move.tenantId);
    if (result) {
      if (
        move.fromMode === 'DEDICATED' &&
        (await repo.unpublishedIdentities(tx, move.tenantId, result.identityLinks)).n
      ) {
        throw new Error('A tenant account has a pending control-plane registration');
      }
      await repo.replaceIdentityLinks(tx, move.tenantId, move.toMode === 'DEDICATED' ? result.identityLinks : []);
    }
    await repo.repoint(tx, move, target?.id ?? null);
    await repo.finish(tx, move, verification);
    await audit(
      tx,
      { type: 'VENDOR', id: move.actorId },
      {
        tenantId: move.tenantId,
        action: move.repair ? 'residency.repaired' : 'residency.completed',
        entityId: move.id,
        after: { mode: move.toMode, profile: move.toRef, reason: move.reason },
      },
    );
  });
}
