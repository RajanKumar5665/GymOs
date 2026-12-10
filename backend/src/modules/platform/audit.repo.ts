/** Append-only audit log. Always written inside the caller's transaction. */
import { sql, type Db } from '../../db/sql';
import { tenantOutboxRepo } from '../../db/tenant-outbox.repo';

export interface AuditActor {
  type: 'VENDOR' | 'USER' | 'SYSTEM';
  id: string | null;
  impersonatorId?: string | null;
  ip?: string | null;
  requestId?: string | null;
}

export interface AuditEntry {
  tenantId: string | null;
  action: string; // 'tenant.suspend', 'membership.assign'
  entityType?: string;
  entityId?: string;
  before?: unknown;
  after?: unknown;
}

export const SYSTEM_ACTOR: AuditActor = { type: 'SYSTEM', id: null };

export async function audit(db: Db, actor: AuditActor, entry: AuditEntry): Promise<void> {
  if (db.control && db.tenantId) {
    await tenantOutboxRepo.enqueue(db, db.tenantId, 'AUDIT', { actor, entry });
    return;
  }
  await db.exec(
    sql`INSERT INTO platform.audit_logs
          (tenant_id, actor_type, actor_id, impersonator_id, action, entity_type, entity_id, before, after, ip, request_id)
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
    [
      entry.tenantId,
      actor.type,
      actor.id,
      actor.impersonatorId ?? null,
      entry.action,
      entry.entityType ?? null,
      entry.entityId ?? null,
      entry.before === undefined ? null : JSON.stringify(entry.before),
      entry.after === undefined ? null : JSON.stringify(entry.after),
      actor.ip ?? null,
      actor.requestId ?? null,
    ],
  );
}
