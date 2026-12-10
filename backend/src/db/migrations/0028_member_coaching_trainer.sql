ALTER TABLE gym.members ADD COLUMN coaching_trainer_id uuid;
ALTER TABLE gym.members ADD CONSTRAINT members_coaching_trainer_fk
  FOREIGN KEY (tenant_id, coaching_trainer_id) REFERENCES gym.users (tenant_id, id);
CREATE INDEX members_coaching_trainer_idx ON gym.members (tenant_id, coaching_trainer_id)
  WHERE coaching_trainer_id IS NOT NULL;
