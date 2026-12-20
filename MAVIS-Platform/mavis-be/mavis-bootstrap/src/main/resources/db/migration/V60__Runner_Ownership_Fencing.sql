-- GÓI 1B: Runner ownership/fencing fields for single-owner Studio action execution.
ALTER TABLE runtime_sessions ADD COLUMN IF NOT EXISTS runner_owner_id VARCHAR(128);
ALTER TABLE runtime_sessions ADD COLUMN IF NOT EXISTS runner_lease_token VARCHAR(128);
ALTER TABLE runtime_sessions ADD COLUMN IF NOT EXISTS runner_fence_token BIGINT NOT NULL DEFAULT 0;
ALTER TABLE runtime_sessions ADD COLUMN IF NOT EXISTS runner_lease_expires_at TIMESTAMPTZ;