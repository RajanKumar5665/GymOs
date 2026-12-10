/**
 * Postgres job queue used as a transactional outbox.
 * `enqueue` is called INSIDE the business transaction → the job exists iff the data committed.
 */
import { sql, type Db } from '../db/sql';
import { tenantOutboxRepo } from '../db/tenant-outbox.repo';

export interface JobRow {
  id: number;
  name: string;
  payload: Record<string, unknown>;
  tenantId: string | null;
  attempts: number;
  maxAttempts: number;
}

export interface EnqueueOptions {
  tenantId?: string | null;
  /** Same key twice → second enqueue is ignored. */
  dedupeKey?: string;
  runAt?: Date;
  maxAttempts?: number;
}

export const queueRepo = {
  async enqueue(db: Db, name: string, payload: Record<string, unknown>, opts: EnqueueOptions = {}): Promise<void> {
    if (db.control && db.tenantId) {
      await tenantOutboxRepo.enqueue(db, db.tenantId, 'JOB', { name, payload, opts });
      return;
    }
    await db.exec(
      sql`INSERT INTO platform.jobs (name, payload, tenant_id, dedupe_key, run_at, max_attempts)
          VALUES ($1, $2, $3, $4, COALESCE($5, now()), $6)
          ON CONFLICT (dedupe_key) DO NOTHING`,
      [
        name,
        JSON.stringify(payload),
        opts.tenantId ?? null,
        opts.dedupeKey ?? null,
        opts.runAt ?? null,
        opts.maxAttempts ?? 5,
      ],
    );
  },

  /** Claim one ready job; SKIP LOCKED lets several workers run safely. */
  claim(db: Db): Promise<JobRow | null> {
    return db.maybeOne<JobRow>(
      sql`UPDATE platform.jobs j SET status = 'RUNNING', attempts = j.attempts + 1, locked_at = now()
          WHERE j.id = (SELECT id FROM platform.jobs WHERE status = 'QUEUED' AND run_at <= now()
                        ORDER BY run_at, id FOR UPDATE SKIP LOCKED LIMIT 1)
          RETURNING j.id, j.name, j.payload, j.tenant_id AS "tenantId", j.attempts, j.max_attempts AS "maxAttempts"`,
    );
  },

  async succeed(db: Db, id: number): Promise<void> {
    await db.exec(
      sql`UPDATE platform.jobs SET status = 'SUCCEEDED', finished_at = now(), last_error = NULL WHERE id = $1`,
      [id],
    );
  },

  async fail(db: Db, job: JobRow, error: string): Promise<void> {
    const dead = job.attempts >= job.maxAttempts;
    const backoffSeconds = Math.min(3600, 10 * 2 ** job.attempts);
    await db.exec(
      sql`UPDATE platform.jobs
          SET status = $2, last_error = $3, locked_at = NULL,
              run_at = now() + make_interval(secs => $4), finished_at = CASE WHEN $2 = 'DEAD' THEN now() END
          WHERE id = $1`,
      [job.id, dead ? 'DEAD' : 'QUEUED', error.slice(0, 2000), backoffSeconds],
    );
  },

  /** Jobs stuck in RUNNING (worker crashed) go back to the queue after 5 minutes. */
  async releaseStale(db: Db): Promise<number> {
    return db.exec(sql`UPDATE platform.jobs SET status = 'QUEUED', locked_at = NULL
                       WHERE status = 'RUNNING' AND locked_at < now() - interval '5 minutes'`);
  },

  activeTenants(db: Db) {
    return db.many<{ id: string; timezone: string }>(
      sql`SELECT id, timezone FROM platform.tenants WHERE status IN ('TRIAL','ACTIVE','PAST_DUE')`,
    );
  },
  attendanceRetentionTenants(db: Db) {
    return db.many<{ id: string; timezone: string }>(
      sql`SELECT id, timezone FROM platform.tenants WHERE status IN ('TRIAL','ACTIVE','PAST_DUE','SUSPENDED')`,
    );
  },
};
