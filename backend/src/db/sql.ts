/**
 * Tiny helpers over `pg`.
 *
 *  - `sql` tag: returns a plain string (for editor highlighting). Only interpolate
 *    module-level CONSTANT fragments. Values ALWAYS go in the params array.
 *  - `withTenant`: opens a transaction and sets app.tenant_id so RLS applies.
 *  - `withPlatform`: opens a transaction for platform.* tables.
 */
import type pg from 'pg';
import { getDedicatedPool, getPool, getVendorPool } from './pool';
import { AppError } from '../lib/errors';
import { residencyRoutingRepo } from './residency-routing.repo';

export function sql(strings: TemplateStringsArray, ...fragments: string[]): string {
  let out = strings[0] ?? '';
  for (let i = 0; i < fragments.length; i++) out += fragments[i] + (strings[i + 1] ?? '');
  return out;
}

export interface Db {
  /** Exactly one row, else NOT_FOUND. */
  one<T>(text: string, params?: unknown[]): Promise<T>;
  /** Zero or one row. */
  maybeOne<T>(text: string, params?: unknown[]): Promise<T | null>;
  many<T>(text: string, params?: unknown[]): Promise<T[]>;
  /** Returns affected row count. */
  exec(text: string, params?: unknown[]): Promise<number>;
  /** The tenant this transaction is bound to (null for platform transactions). */
  readonly tenantId: string | null;
  /** Pinned control transaction when tenant records live in a dedicated database. */
  readonly control?: Db;
  readonly readOnly?: boolean;
}

export function wrap(client: pg.Client | pg.PoolClient | pg.Pool, tenantId: string | null): Db {
  return {
    tenantId,
    async one<T>(text: string, params: unknown[] = []) {
      const r = await client.query(text, params);
      if (r.rowCount === 0 || r.rows.length === 0) throw new AppError('NOT_FOUND', 'Record not found');
      if (r.rows.length > 1) throw new Error(`Expected one row, got ${r.rows.length}`);
      return r.rows[0] as T;
    },
    async maybeOne<T>(text: string, params: unknown[] = []) {
      const r = await client.query(text, params);
      if (r.rows.length > 1) throw new Error(`Expected at most one row, got ${r.rows.length}`);
      return (r.rows[0] as T | undefined) ?? null;
    },
    async many<T>(text: string, params: unknown[] = []) {
      const r = await client.query(text, params);
      return r.rows as T[];
    },
    async exec(text: string, params: unknown[] = []) {
      const r = await client.query(text, params);
      return r.rowCount ?? 0;
    },
  };
}

async function inTransaction<T>(
  pool: pg.Pool,
  setup: ((c: pg.PoolClient) => Promise<void>) | null,
  tenantId: string | null,
  fn: (db: Db) => Promise<T>,
): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    if (setup) await setup(client);
    const result = await fn(wrap(client, tenantId));
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
}

/** Run tenant-scoped work. RLS policies read `app.tenant_id` (transaction-local). */
export async function withTenant<T>(
  scope: string | { tenantId: string; userId: string },
  fn: (db: Db) => Promise<T>,
): Promise<T> {
  const { tenantId, userId } = typeof scope === 'string' ? { tenantId: scope, userId: '' } : scope;
  const central = await getPool().connect();
  let dedicated: pg.PoolClient | undefined;
  let releaseError: Error | undefined;
  try {
    await residencyRoutingRepo.lockForRequest(central, tenantId);
    const route = await residencyRoutingRepo.read(central, tenantId);
    const begin = route.frozen ? 'BEGIN READ ONLY' : 'BEGIN';
    await central.query(begin);
    if (route.mode === 'DEDICATED') {
      if (!route.profile || !route.storeId)
        throw new AppError('CONFLICT', 'The dedicated database pointer needs repair');
      dedicated = await getDedicatedPool(route.profile, route.encryptedUrl).connect();
      await dedicated.query(begin);
      if (!(await residencyRoutingRepo.storeMatches(dedicated, tenantId, route.storeId))) {
        throw new AppError('CONFLICT', 'The dedicated database identity does not match the registry');
      }
    }
    const client = dedicated ?? central;
    await client.query(
      `SELECT set_config('app.tenant_id', $1, true), set_config('app.actor_id', $2, true),
      set_config('app.dedicated_store', $3, true)`,
      [tenantId, userId, dedicated ? 'true' : 'false'],
    );
    const db = wrap(client, tenantId);
    const scopeDb = { ...db, readOnly: route.frozen };
    const result = await fn(dedicated ? { ...scopeDb, control: wrap(central, tenantId) } : scopeDb);
    if (dedicated) await dedicated.query('COMMIT');
    await central.query('COMMIT');
    return result;
  } catch (err) {
    await central.query('ROLLBACK').catch(() => undefined);
    if (dedicated) await dedicated.query('ROLLBACK').catch(() => undefined);
    if ((err as { code?: string }).code === '25006')
      throw new AppError('CONFLICT', 'Gym data is read-only during a database move');
    throw err;
  } finally {
    dedicated?.release();
    await residencyRoutingRepo.unlockForRequest(central, tenantId).catch(() => {
      releaseError = new Error('Could not release tenant route lock');
    });
    central.release(releaseError);
  }
}

/** Run platform (control-plane) work. gym.* tables are NOT readable here – RLS fails closed. */
export function withPlatform<T>(fn: (db: Db) => Promise<T>): Promise<T> {
  return inTransaction(getPool(), null, null, fn);
}

/** Initial shared-store provisioning sets tenant context on the creating transaction. */
export async function initializeTenant<T>(
  db: Db,
  tenantId: string,
  actorId: string,
  fn: (db: Db) => Promise<T>,
): Promise<T> {
  await db.exec(sql`SELECT set_config('app.tenant_id', $1, true), set_config('app.actor_id', $2, true)`, [
    tenantId,
    actorId,
  ]);
  return fn({ ...db, tenantId });
}

/** Read-only, non-transactional platform query helper (for hot paths like tenant lookup). */
export function platformDb(): Db {
  return wrap(getPool(), null);
}

export function withVendor<T>(fn: (db: Db) => Promise<T>): Promise<T> {
  return inTransaction(getVendorPool(), null, null, fn);
}

export function vendorDb(): Db {
  return wrap(getVendorPool(), null);
}

/**
 * Builds positional parameters for dynamic WHERE clauses without string-concatenating values:
 *   const ps = new Params(tenantId);          // $1 = tenantId
 *   where.push(`m.status = ${ps.add(status)}`);
 */
export class Params {
  readonly values: unknown[];
  constructor(...initial: unknown[]) {
    this.values = [...initial];
  }
  add(value: unknown): string {
    this.values.push(value);
    return `$${this.values.length}`;
  }
}

/**
 * Run DB calls one after another. A transaction holds ONE connection, and pg does not allow
 * concurrent queries on a client – never use Promise.all with a transactional `db`.
 */
export async function inOrder<T extends readonly (() => unknown)[]>(
  ...tasks: T
): Promise<{ [K in keyof T]: Awaited<ReturnType<T[K]>> }> {
  const out: unknown[] = [];
  for (const t of tasks) out.push(await t());
  return out as { [K in keyof T]: Awaited<ReturnType<T[K]>> };
}

/** Postgres unique_violation helper. */
export function isUniqueViolation(err: unknown, constraint?: string): boolean {
  const e = err as { code?: string; constraint?: string };
  return e?.code === '23505' && (!constraint || e.constraint === constraint);
}
