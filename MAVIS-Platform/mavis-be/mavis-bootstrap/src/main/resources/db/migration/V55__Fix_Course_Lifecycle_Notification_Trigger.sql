-- Fix PL/pgSQL variable/column ambiguity on user_notifications.event_key introduced in V54
-- (SQLSTATE 42702 broke INACTIVE <-> ACTIVE class transitions with HTTP 500).
CREATE OR REPLACE FUNCTION mavis_course_lifecycle_notification() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  v_event_key TEXT;
  v_target TEXT := '/roadmap?workspace=' || NEW.id;
  v_resume_text TEXT;
  v_message TEXT;
BEGIN
  IF NOT (
    (OLD.status = 'ACTIVE' AND NEW.status = 'INACTIVE')
    OR (OLD.status = 'INACTIVE' AND NEW.status = 'ACTIVE')
  ) THEN
    RETURN NEW;
  END IF;

  DELETE FROM user_notifications AS un
  WHERE un.event_key LIKE 'workspaces:' || NEW.id::text || ':%:UPDATE'
    AND un.category = 'WORKSPACE'
    AND un.title = 'Workspace status changed';

  v_event_key := 'course-lifecycle:' || NEW.id || ':' || NEW.status || ':' || txid_current();
  IF NEW.status = 'INACTIVE' THEN
    v_resume_text := coalesce(to_char(NEW.course_resume_at AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI "UTC"'), 'TBD');
    v_message := NEW.name || ' is temporarily paused while the lecturer updates it. Expected to resume: '
      || v_resume_text || '. Reason: ' || coalesce(NEW.course_pause_reason, 'Course update')
      || CASE WHEN coalesce(NEW.course_pause_note, '') <> '' THEN ' Note: ' || NEW.course_pause_note ELSE '' END;
    PERFORM mavis_notify(wm.user_id, v_event_key, 'WORKSPACE', 'Course temporarily paused', v_message, v_target)
    FROM workspace_members wm
    WHERE wm.workspace_id = NEW.id AND wm.member_role = 'STUDENT';
  ELSE
    v_message := NEW.name || ' is available again. Quiz, Studio Lab, and submissions remain subject to their prerequisites.';
    PERFORM mavis_notify(wm.user_id, v_event_key, 'WORKSPACE', 'Course is active again', v_message, v_target)
    FROM workspace_members wm
    WHERE wm.workspace_id = NEW.id AND wm.member_role = 'STUDENT';
  END IF;
  RETURN NEW;
END;
$$;
