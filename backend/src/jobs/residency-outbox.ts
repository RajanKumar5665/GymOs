import { platformDb, withTenant } from '../db/sql';
import { tenantOutboxRepo as repo } from '../db/tenant-outbox.repo';
import { logger } from '../lib/logger';
import { audit, type AuditActor, type AuditEntry } from '../modules/platform/audit.repo';
import { queueRepo, type EnqueueOptions } from './queue.repo';

export async function relayTenantOutbox(tenantId: string) {
  const acknowledged = await withTenant(tenantId, async (db) => {
    const control = db.control ?? db;
    const pending = await repo.pending(db, tenantId);
    for (const event of pending) {
      if (!(await repo.receipt(control, tenantId, event.id))) continue;
      if (event.kind === 'AUDIT') {
        const { actor, entry } = event.payload as { actor: AuditActor; entry: AuditEntry };
        await audit(control, actor, { ...entry, tenantId });
      } else if (event.kind === 'JOB') {
        const { name, payload, opts } = event.payload as {
          name: string;
          payload: Record<string, unknown>;
          opts: EnqueueOptions;
        };
        await queueRepo.enqueue(control, name, payload, { ...opts, tenantId });
      } else {
        await repo.updateIdentity(control, tenantId, event.payload);
      }
    }
    return pending.map((event) => event.id);
  });
  // Delete only after the durable control-plane receipt commits. Safe after a route change.
  if (acknowledged.length) await withTenant(tenantId, (db) => repo.acknowledge(db, tenantId, acknowledged));
}

export async function relayResidencyOutboxes() {
  for (const { tenantId } of await repo.tenants(platformDb())) {
    try {
      await relayTenantOutbox(tenantId);
    } catch {
      logger.warn({ tenantId }, 'Tenant outbox delivery deferred');
    }
  }
}
