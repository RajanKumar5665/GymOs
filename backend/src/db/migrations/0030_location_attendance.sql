ALTER TABLE gym.branches ADD COLUMN attendance_radius_m integer;
ALTER TABLE gym.branches ADD CONSTRAINT branches_attendance_location_check CHECK (
  attendance_radius_m IS NULL OR (
    attendance_radius_m BETWEEN 30 AND 500 AND latitude IS NOT NULL AND longitude IS NOT NULL
  )
);

ALTER TABLE gym.attendance DROP CONSTRAINT attendance_method_check;
ALTER TABLE gym.attendance ADD CONSTRAINT attendance_method_check
  CHECK (method IN ('KIOSK_QR','MEMBER_QR','MANUAL','BIOMETRIC','GPS_SELFIE'));
ALTER TABLE gym.attendance
  ADD COLUMN geofence_latitude numeric(9,6),
  ADD COLUMN geofence_longitude numeric(9,6),
  ADD COLUMN geofence_radius_m integer,
  ADD COLUMN checkin_selfie bytea,
  ADD COLUMN checkout_selfie bytea,
  ADD COLUMN checkin_distance_m integer,
  ADD COLUMN checkout_distance_m integer,
  ADD COLUMN checkout_recorded_by uuid,
  ADD CONSTRAINT attendance_checkout_staff_fk FOREIGN KEY (tenant_id, checkout_recorded_by)
    REFERENCES gym.users (tenant_id, id);
CREATE UNIQUE INDEX attendance_one_open_location_visit_idx ON gym.attendance (tenant_id, member_id)
  WHERE method = 'GPS_SELFIE' AND outcome IN ('ALLOWED','ALLOWED_WITH_WARNING') AND checked_out_at IS NULL;
CREATE INDEX attendance_checkin_selfie_expiry_idx ON gym.attendance (tenant_id, checked_in_at)
  WHERE checkin_selfie IS NOT NULL;
CREATE INDEX attendance_checkout_selfie_expiry_idx ON gym.attendance (tenant_id, checked_out_at)
  WHERE checkout_selfie IS NOT NULL;
