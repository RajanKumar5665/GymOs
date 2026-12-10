ALTER TABLE platform.vendor_admins
  ADD COLUMN phone text UNIQUE CHECK (phone ~ '^\+[1-9][0-9]{7,14}$');

ALTER TABLE platform.sessions ADD COLUMN portal text;

UPDATE platform.sessions AS s
SET portal = CASE
  WHEN s.subject_type = 'VENDOR' THEN 'VENDOR'
  WHEN EXISTS (
    SELECT 1 FROM gym.users AS u
    WHERE u.tenant_id = s.tenant_id AND u.identity_id = s.subject_id AND u.kind = 'STAFF'
  ) THEN 'STAFF'
  ELSE 'MEMBER'
END;

-- Legacy identity sessions did not record their authentication method.
UPDATE platform.sessions SET revoked_at = now()
WHERE portal = 'STAFF' AND revoked_at IS NULL;

ALTER TABLE platform.sessions ALTER COLUMN portal SET NOT NULL;
ALTER TABLE platform.sessions ADD CONSTRAINT sessions_portal_consistent CHECK (
  (portal = 'VENDOR' AND subject_type = 'VENDOR' AND tenant_id IS NULL)
  OR (portal = 'STAFF' AND subject_type = 'IDENTITY' AND tenant_id IS NOT NULL)
  OR (portal = 'MEMBER' AND subject_type = 'IDENTITY')
);
