import { sql, type Db } from '../../db/sql';

export const memberAppRepo = {
  notifications: (db: Db, tenantId: string, memberId: string) =>
    db.many<{ id: string; templateKey: string; createdAt: Date }>(
      sql`
    SELECT id, template_key AS "templateKey", created_at AS "createdAt"
    FROM gym.message_log WHERE tenant_id = $1 AND member_id = $2 AND status IN ('SENT','DELIVERED','READ')
    ORDER BY created_at DESC, id DESC LIMIT 50`,
      [tenantId, memberId],
    ),
};
