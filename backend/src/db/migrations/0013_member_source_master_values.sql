ALTER TABLE gym.members ADD COLUMN source_list_code text GENERATED ALWAYS AS ('MEMBER_SOURCE') STORED;
ALTER TABLE gym.members ADD CONSTRAINT members_source_master_value
  FOREIGN KEY (tenant_id, source_list_code, source) REFERENCES gym.master_values (tenant_id, list_code, code) NOT VALID;

CREATE FUNCTION gym.enforce_active_member_source() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF NEW.source IS NULL OR (TG_OP = 'UPDATE' AND NEW.source IS NOT DISTINCT FROM OLD.source) THEN RETURN NEW; END IF;
  IF NOT EXISTS (
    SELECT 1 FROM gym.master_values
    WHERE tenant_id = NEW.tenant_id AND list_code = 'MEMBER_SOURCE' AND code = NEW.source AND is_active
    FOR SHARE
  ) THEN RAISE EXCEPTION 'Choose an active member source' USING ERRCODE = '23514', CONSTRAINT = 'members_source_active';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER enforce_active_member_source BEFORE INSERT OR UPDATE OF source ON gym.members
FOR EACH ROW EXECUTE FUNCTION gym.enforce_active_member_source();
