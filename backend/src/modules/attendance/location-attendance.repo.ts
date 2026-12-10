import type { AttendanceLocation, AttendanceLocationSettings, LocationVisit } from '@gymos/shared';
import { sql, type Db } from '../../db/sql';

const locationFields = sql`id, name, latitude::float8, longitude::float8, attendance_radius_m AS "radiusM"`;
const visitFields = sql`a.id, a.branch_id AS "branchId", b.name AS "branchName",
  a.checked_in_at AS "checkedInAt", a.checked_out_at AS "checkedOutAt",
  a.geofence_latitude::float8 AS latitude, a.geofence_longitude::float8 AS longitude,
  a.geofence_radius_m AS "radiusM"`;

export interface VisitLocation extends LocationVisit {
  latitude: number;
  longitude: number;
  radiusM: number;
}

export const locationAttendanceRepo = {
  async removeExpiredProof(db: Db, tenant: string) {
    await db.exec(
      sql`UPDATE gym.attendance SET checkin_selfie = NULL, checkin_distance_m = NULL
      WHERE tenant_id = $1 AND checkin_selfie IS NOT NULL AND checked_in_at <= now() - interval '30 days'`,
      [tenant],
    );
    await db.exec(
      sql`UPDATE gym.attendance SET checkout_selfie = NULL, checkout_distance_m = NULL
      WHERE tenant_id = $1 AND checkout_selfie IS NOT NULL AND checked_out_at <= now() - interval '30 days'`,
      [tenant],
    );
  },
  locations(db: Db, tenant: string, scope: string[] | null) {
    return db.many<AttendanceLocation>(
      sql`SELECT ${locationFields} FROM gym.branches
          WHERE tenant_id = $1 AND is_active AND ($2::uuid[] IS NULL OR id = ANY($2)) ORDER BY name, id`,
      [tenant, scope],
    );
  },
  location(db: Db, tenant: string, branch: string) {
    return db.maybeOne<AttendanceLocation>(
      sql`SELECT ${locationFields} FROM gym.branches WHERE tenant_id = $1 AND id = $2 AND is_active`,
      [tenant, branch],
    );
  },
  locationEnabled(db: Db, tenant: string, branch: string) {
    return db.maybeOne<{ enabled: boolean }>(
      sql`SELECT attendance_radius_m IS NOT NULL AS enabled FROM gym.branches WHERE tenant_id = $1 AND id = $2`,
      [tenant, branch],
    );
  },
  updateLocation(db: Db, tenant: string, branch: string, input: AttendanceLocationSettings) {
    return db.maybeOne<AttendanceLocation>(
      sql`UPDATE gym.branches SET latitude = COALESCE($3, latitude), longitude = COALESCE($4, longitude),
            attendance_radius_m = $5 WHERE tenant_id = $1 AND id = $2 AND is_active RETURNING ${locationFields}`,
      [
        tenant,
        branch,
        input.enabled ? input.latitude : null,
        input.enabled ? input.longitude : null,
        input.enabled ? input.radiusM : null,
      ],
    );
  },
  lockMember(db: Db, tenant: string, member: string) {
    return db.maybeOne<{ id: string }>(sql`SELECT id FROM gym.members WHERE tenant_id = $1 AND id = $2 FOR UPDATE`, [
      tenant,
      member,
    ]);
  },
  visit(db: Db, tenant: string, member: string, id: string | null = null) {
    return db.maybeOne<VisitLocation>(
      sql`SELECT ${visitFields} FROM gym.attendance a
          JOIN gym.branches b ON b.tenant_id = a.tenant_id AND b.id = a.branch_id
          WHERE a.tenant_id = $1 AND a.member_id = $2 AND a.method = 'GPS_SELFIE'
            AND a.outcome IN ('ALLOWED','ALLOWED_WITH_WARNING')
            AND (($3::uuid IS NULL AND a.checked_out_at IS NULL) OR a.id = $3)`,
      [tenant, member, id],
    );
  },
  saveCheckInProof(
    db: Db,
    tenant: string,
    id: string,
    location: AttendanceLocation,
    selfie: Buffer,
    distanceM: number,
  ) {
    return db.exec(
      sql`UPDATE gym.attendance SET geofence_latitude = $3, geofence_longitude = $4, geofence_radius_m = $5,
            checkin_selfie = $6, checkin_distance_m = $7 WHERE tenant_id = $1 AND id = $2`,
      [tenant, id, location.latitude, location.longitude, location.radiusM, selfie, distanceM],
    );
  },
  close(db: Db, tenant: string, id: string, selfie: Buffer | null, distanceM: number | null, staff: string | null) {
    return db.maybeOne<{ checkedOutAt: string }>(
      sql`UPDATE gym.attendance SET checked_out_at = now(), checkout_selfie = $3, checkout_distance_m = $4,
            checkout_recorded_by = $5 WHERE tenant_id = $1 AND id = $2 AND checked_out_at IS NULL
            RETURNING checked_out_at AS "checkedOutAt"`,
      [tenant, id, selfie, distanceM, staff],
    );
  },
  evidence(db: Db, tenant: string, id: string, scope: string[] | null) {
    return db.maybeOne<{
      checkIn: Buffer | null;
      checkOut: Buffer | null;
      checkInDistanceM: number | null;
      checkOutDistanceM: number | null;
      closedByStaff: boolean;
    }>(
      sql`SELECT CASE WHEN checked_in_at > now() - interval '30 days' THEN checkin_selfie END AS "checkIn",
            CASE WHEN checked_out_at > now() - interval '30 days' THEN checkout_selfie END AS "checkOut",
            checkin_distance_m AS "checkInDistanceM", checkout_distance_m AS "checkOutDistanceM",
            checkout_recorded_by IS NOT NULL AS "closedByStaff"
          FROM gym.attendance WHERE tenant_id = $1 AND id = $2 AND method = 'GPS_SELFIE'
            AND ($3::uuid[] IS NULL OR branch_id = ANY($3))`,
      [tenant, id, scope],
    );
  },
  staffVisit(db: Db, tenant: string, id: string, scope: string[] | null) {
    return db.maybeOne<{ memberId: string }>(
      sql`SELECT member_id AS "memberId" FROM gym.attendance WHERE tenant_id = $1 AND id = $2
          AND method = 'GPS_SELFIE' AND outcome IN ('ALLOWED','ALLOWED_WITH_WARNING')
          AND ($3::uuid[] IS NULL OR branch_id = ANY($3))`,
      [tenant, id, scope],
    );
  },
};
