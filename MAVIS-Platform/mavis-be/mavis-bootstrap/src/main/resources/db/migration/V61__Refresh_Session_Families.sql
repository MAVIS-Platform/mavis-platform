-- Isolate refresh token rotation chains per device/login family and distinguish explicit logout
-- from refresh token reuse so one device logging out or replaying a stale token never revokes
-- other active devices sharing an account.
ALTER TABLE refresh_sessions ADD COLUMN IF NOT EXISTS family_id UUID;
ALTER TABLE refresh_sessions ADD COLUMN IF NOT EXISTS revoked_reason VARCHAR(24);
UPDATE refresh_sessions SET family_id = id WHERE family_id IS NULL;
ALTER TABLE refresh_sessions ALTER COLUMN family_id SET NOT NULL;
CREATE INDEX IF NOT EXISTS ix_refresh_sessions_family_active
    ON refresh_sessions(family_id) WHERE revoked_at IS NULL;
