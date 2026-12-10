/**
 * Job worker + scheduler.
 *  - Polls platform.jobs and dispatches to handlers registered in ./registry.
 *  - Every minute, enqueues per-tenant daily jobs (status refresh, automations) with dedupe keys,
 *    so running several workers never duplicates them.
 */
import { withPlatform } from '../db/sql';
import { todayInTenant } from '../lib/dates';
import { logger } from '../lib/logger';
import { queueRepo } from './queue.repo';
import { handlers } from './registry';
import { relayResidencyOutboxes } from './residency-outbox';

const POLL_MS = 1_000;
const SCHEDULE_MS = 60_000;

let running = false;
let timers: NodeJS.Timeout[] = [];

/** Process ready jobs until the queue is empty. Returns how many ran. Exported for tests. */
export async function drainJobs(max = 100): Promise<number> {
  let n = 0;
  while (n < max) {
    const job = await withPlatform((db) => queueRepo.claim(db));
    if (!job) break;
    n++;
    const handler = handlers[job.name];
    try {
      if (!handler) throw new Error(`No handler for job "${job.name}"`);
      await handler(job.payload, job);
      await withPlatform((db) => queueRepo.succeed(db, job.id));
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      logger.error({ jobId: job.id, name: job.name, attempt: job.attempts, err }, 'job failed');
      await withPlatform((db) => queueRepo.fail(db, job, message));
    }
  }
  return n;
}

/** Enqueue daily per-tenant jobs. Idempotent thanks to dedupe keys. */
export async function scheduleDailyJobs(now = new Date()): Promise<void> {
  await withPlatform(async (db) => {
    await queueRepo.releaseStale(db);
    for (const t of await queueRepo.attendanceRetentionTenants(db)) {
      await queueRepo.enqueue(
        db,
        'attendance.expire-selfies',
        { tenantId: t.id },
        { tenantId: t.id, dedupeKey: `attendance-expiry:${t.id}:${todayInTenant(t.timezone, now)}` },
      );
    }
    for (const t of await queueRepo.activeTenants(db)) {
      const today = todayInTenant(t.timezone, now);
      await queueRepo.enqueue(
        db,
        'memberships.refresh-status',
        { tenantId: t.id, today },
        { tenantId: t.id, dedupeKey: `status:${t.id}:${today}` },
      );
      const hour = Number(
        new Intl.DateTimeFormat('en-GB', { timeZone: t.timezone, hour: '2-digit', hour12: false }).format(now),
      );
      if (hour >= 9) {
        await queueRepo.enqueue(
          db,
          'automations.daily',
          { tenantId: t.id, today },
          { tenantId: t.id, dedupeKey: `automations:${t.id}:${today}` },
        );
      }
    }
  });
}

export function startWorker(): void {
  if (running) return;
  running = true;
  logger.info('⚙️  job worker started');
  let busy = false;
  const tick = async () => {
    if (busy) return;
    busy = true;
    try {
      await drainJobs();
    } catch (err) {
      logger.error({ err }, 'worker tick failed');
    } finally {
      busy = false;
    }
  };
  timers.push(setInterval(tick, POLL_MS));
  const schedule = async () => {
    try {
      await scheduleDailyJobs();
      await relayResidencyOutboxes();
    } catch (err) {
      logger.error({ err }, 'scheduler failed');
    }
  };
  void schedule();
  timers.push(setInterval(schedule, SCHEDULE_MS));
}

export function stopWorker(): void {
  timers.forEach(clearInterval);
  timers = [];
  running = false;
}
