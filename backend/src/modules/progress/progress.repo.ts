import type { Measurement } from '@gymos/shared';
import { sql, type Db } from '../../db/sql';

const COLS = sql`id, measured_on AS "measuredOn",
  round(weight_g / 1000.0, 1)::float8 AS "weightKg", round(height_mm / 10.0, 1)::float8 AS "heightCm",
  round(body_fat_bp / 100.0, 1)::float8 AS "bodyFatPercent",
  CASE WHEN weight_g IS NOT NULL AND height_mm IS NOT NULL
       THEN round(((weight_g / 1000.0) / ((height_mm / 1000.0) ^ 2))::numeric, 1)::float8 END AS bmi`;

export const progressRepo = {
  list(db: Db, tenantId: string, memberId: string) {
    return db.many<Measurement>(
      sql`SELECT ${COLS} FROM gym.body_measurements WHERE tenant_id = $1 AND member_id = $2 ORDER BY measured_on DESC, created_at DESC LIMIT 100`,
      [tenantId, memberId],
    );
  },
  insert(
    db: Db,
    tenantId: string,
    m: {
      memberId: string;
      measuredOn: string;
      weightG: number | null;
      heightMm: number | null;
      bodyFatBp: number | null;
      recordedBy: string | null;
    },
  ) {
    return db.one<Measurement>(
      sql`INSERT INTO gym.body_measurements (tenant_id, member_id, measured_on, weight_g, height_mm, body_fat_bp, recorded_by)
          VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING ${COLS}`,
      [tenantId, m.memberId, m.measuredOn, m.weightG, m.heightMm, m.bodyFatBp, m.recordedBy],
    );
  },
};
