-- V59: Drop no-op runtime_sessions notification trigger (avoids 2x multi-MB JSONB TOAST detoasting every 10s)
-- and add missing B-tree / partial indexes for hot LMS, queue, notification and admin queries.
DROP TRIGGER IF EXISTS mavis_notifications_runtime_sessions ON runtime_sessions;

CREATE INDEX IF NOT EXISTS idx_runtime_sessions_active_status
    ON runtime_sessions (execution_status, created_at ASC)
    WHERE execution_status IN ('QUEUED', 'READY_FOR_DISPATCH', 'ALLOCATED', 'RUNNING', 'CANCELLING');

CREATE INDEX IF NOT EXISTS idx_runtime_sessions_triggered_by_created
    ON runtime_sessions (triggered_by, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_runtime_sessions_active_by_user
    ON runtime_sessions (triggered_by)
    WHERE execution_status IN ('QUEUED', 'READY_FOR_DISPATCH', 'ALLOCATED', 'RUNNING', 'CANCELLING')
      AND cancel_requested_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_runtime_sessions_completed_at
    ON runtime_sessions (completed_at DESC)
    WHERE completed_at IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_user_notifications_entity_action
    ON user_notifications (entity_id)
    WHERE action_required = TRUE;

CREATE INDEX IF NOT EXISTS idx_workspaces_catalog
    ON workspaces (course_mode, status, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_workspaces_created_by
    ON workspaces (created_by);

CREATE INDEX IF NOT EXISTS idx_audit_logs_created_at
    ON audit_logs (created_at DESC);

CREATE INDEX IF NOT EXISTS idx_model_versions_runtime_session
    ON model_versions (runtime_session_id, revision DESC)
    WHERE runtime_session_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_submission_snapshots_asg_user_latest
    ON submission_snapshots (assignment_id, submitted_by, submitted_at DESC, id DESC);

CREATE INDEX IF NOT EXISTS idx_users_created_at
    ON users (created_at DESC);

CREATE INDEX IF NOT EXISTS idx_users_status_role
    ON users (status, role_id);

CREATE INDEX IF NOT EXISTS idx_jobs_source_snapshot
    ON jobs (source_snapshot_id);

CREATE INDEX IF NOT EXISTS idx_jobs_status_started
    ON jobs (status, started_at);

CREATE INDEX IF NOT EXISTS idx_course_quiz_attempts_gradebook
    ON course_quiz_attempts (assignment_id, quiz_version, student_id);

CREATE INDEX IF NOT EXISTS idx_course_lab_results_student_passed
    ON course_lab_results (student_id, assignment_id)
    WHERE passed = TRUE;

CREATE INDEX IF NOT EXISTS idx_projects_owner_created
    ON projects (owner_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_projects_workspace_status
    ON projects (workspace_id, status, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_announcements_updated_at
    ON announcements (updated_at DESC, id DESC);
