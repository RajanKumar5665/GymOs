ALTER TABLE gym.coaching_plans ADD COLUMN template_id uuid;
CREATE UNIQUE INDEX coaching_template_assignment_idx
  ON gym.coaching_plans (tenant_id, member_id, template_id, starts_on, ends_on)
  WHERE template_id IS NOT NULL AND archived_at IS NULL;
