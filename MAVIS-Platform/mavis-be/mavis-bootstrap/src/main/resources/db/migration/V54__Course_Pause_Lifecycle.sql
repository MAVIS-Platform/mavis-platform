-- A temporary course pause is different from an archive: students retain read-only
-- access to published learning material and need a clear expected return time.
ALTER TABLE workspaces
    ADD COLUMN IF NOT EXISTS course_pause_reason VARCHAR(500),
    ADD COLUMN IF NOT EXISTS course_resume_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS course_pause_note TEXT;

CREATE OR REPLACE FUNCTION mavis_course_lifecycle_notification() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  event_key TEXT;
  target TEXT := '/roadmap?workspace=' || NEW.id;
  resume_text TEXT;
  message TEXT;
BEGIN
  -- Only a real pause (ACTIVE -> INACTIVE) or reopening (INACTIVE -> ACTIVE)
  -- represents the learner-facing course lifecycle. Initial inactive classes,
  -- archive/restore transitions, and ordinary edits must stay quiet.
  IF NOT (
    (OLD.status = 'ACTIVE' AND NEW.status = 'INACTIVE')
    OR (OLD.status = 'INACTIVE' AND NEW.status = 'ACTIVE')
  ) THEN
    RETURN NEW;
  END IF;

  -- The historical generic workspace trigger runs first. Replace its vague
  -- message only for pause/reactivation transitions; archive notifications stay intact.
  DELETE FROM user_notifications
  WHERE event_key LIKE 'workspaces:' || NEW.id::text || ':%:UPDATE'
    AND category = 'WORKSPACE'
    AND title = 'Workspace status changed';

  event_key := 'course-lifecycle:' || NEW.id || ':' || NEW.status || ':' || txid_current();
  IF NEW.status = 'INACTIVE' THEN
    resume_text := to_char(NEW.course_resume_at AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI "UTC"');
    message := NEW.name || ' is temporarily paused while the lecturer updates it. Expected to resume: '
      || resume_text || '. Reason: ' || coalesce(NEW.course_pause_reason, 'Course update')
      || CASE WHEN coalesce(NEW.course_pause_note, '') <> '' THEN ' Note: ' || NEW.course_pause_note ELSE '' END;
    PERFORM mavis_notify(wm.user_id, event_key, 'WORKSPACE', 'Course temporarily paused', message, target)
    FROM workspace_members wm
    WHERE wm.workspace_id = NEW.id AND wm.member_role = 'STUDENT';
  ELSE
    message := NEW.name || ' is available again. Quiz, Studio Lab, and submissions remain subject to their prerequisites.';
    PERFORM mavis_notify(wm.user_id, event_key, 'WORKSPACE', 'Course is active again', message, target)
    FROM workspace_members wm
    WHERE wm.workspace_id = NEW.id AND wm.member_role = 'STUDENT';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_course_lifecycle_notification ON workspaces;
CREATE TRIGGER trg_course_lifecycle_notification
AFTER UPDATE OF status ON workspaces
FOR EACH ROW EXECUTE FUNCTION mavis_course_lifecycle_notification();
