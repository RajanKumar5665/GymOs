import pg from 'pg';
import { config } from '../config';
import { logger } from '../lib/logger';
import { AppError } from '../lib/errors';
import { decrypt } from '../lib/crypto';
import { manualResidencyUrl } from './manual-residency-url';

// Return `date` columns as 'YYYY-MM-DD' strings (never JS Date – avoids timezone bugs).
pg.types.setTypeParser(pg.types.builtins.DATE, (v) => v);
// bigint (int8) → number. Safe: paise values stay far below 2^53.
pg.types.setTypeParser(pg.types.builtins.INT8, (v) => Number(v));
// numeric → number
pg.types.setTypeParser(pg.types.builtins.NUMERIC, (v) => Number(v));

let pool: pg.Pool | null = null;
let vendorPool: pg.Pool | null = null;
const dedicatedPools = new Map<string, pg.Pool>();

/** Shared pool for the runtime role (gymos_app, no BYPASSRLS). */
export function getPool(): pg.Pool {
  if (!pool) {
    pool = new pg.Pool({
      connectionString: config.DATABASE_URL,
      max: config.DB_POOL_MAX,
      idleTimeoutMillis: 30_000,
      connectionTimeoutMillis: 5_000,
      application_name: 'gymos-api',
    });
    pool.on('error', (err) => logger.error({ err }, 'pg pool error'));
  }
  return pool;
}

export function getDedicatedPool(profile: string, encryptedUrl: string | null): pg.Pool {
  const existing = dedicatedPools.get(profile);
  if (existing) return existing;
  const servingUrl = encryptedUrl
    ? manualResidencyUrl(decrypt(encryptedUrl))
    : config.residencyProfiles.get(profile)?.servingUrl;
  if (!servingUrl) throw new AppError('CONFLICT', 'The assigned database profile is unavailable');
  const dedicated = new pg.Pool({
    connectionString: servingUrl,
    max: Math.min(4, config.DB_POOL_MAX),
    idleTimeoutMillis: 20_000,
    connectionTimeoutMillis: 5_000,
    application_name: 'gymos-tenant',
  });
  dedicated.on('error', () => logger.error('dedicated database pool error'));
  dedicatedPools.set(profile, dedicated);
  return dedicated;
}

export function getVendorPool(): pg.Pool {
  if (!config.VENDOR_DATABASE_URL) return getPool();
  if (!vendorPool) {
    vendorPool = new pg.Pool({
      connectionString: config.VENDOR_DATABASE_URL,
      max: Math.min(config.DB_POOL_MAX, 5),
      idleTimeoutMillis: 30_000,
      connectionTimeoutMillis: 5_000,
      application_name: 'gymos-vendor',
    });
    vendorPool.on('error', () => logger.error('vendor database pool error'));
  }
  return vendorPool;
}

export async function closePool(): Promise<void> {
  const dedicated = [...dedicatedPools.values()];
  dedicatedPools.clear();
  await Promise.all(dedicated.map((instance) => instance.end()));
  if (vendorPool) {
    const instance = vendorPool;
    vendorPool = null;
    await instance.end();
  }
  if (pool) {
    const p = pool;
    pool = null;
    await p.end();
  }
}
