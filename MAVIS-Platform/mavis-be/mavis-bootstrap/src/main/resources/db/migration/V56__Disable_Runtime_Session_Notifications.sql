-- Runtime execution remains available, but its status changes are operational detail
-- rather than learner-facing inbox activity.
CREATE OR REPLACE FUNCTION mavis_business_notifications() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE n JSONB; o JSONB; eid UUID; pid UUID; wid UUID; recipient UUID; actor UUID; label TEXT; key TEXT; link TEXT; status TEXT;
BEGIN
 n:=CASE WHEN TG_OP='DELETE' THEN to_jsonb(OLD) ELSE to_jsonb(NEW) END;
 o:=CASE WHEN TG_OP='UPDATE' THEN to_jsonb(OLD) ELSE '{}'::jsonb END;
 eid:=(n->>'id')::uuid; key:=TG_TABLE_NAME||':'||eid||':'||txid_current()||':'||TG_OP;
 IF TG_TABLE_NAME='assignments' THEN
   IF TG_OP='UPDATE'
      AND n->>'title' IS NOT DISTINCT FROM o->>'title'
      AND n->>'instructions' IS NOT DISTINCT FROM o->>'instructions'
      AND n->>'due_at' IS NOT DISTINCT FROM o->>'due_at' THEN RETURN NEW; END IF;
   wid:=(n->>'workspace_id')::uuid; actor:=(n->>'created_by')::uuid;
   key:=TG_TABLE_NAME||':'||eid||':'||TG_OP||':'||md5(coalesce(n->>'title','')||'|'||coalesce(n->>'due_at',''));
   PERFORM mavis_notify_workspace(wid,key,'ASSIGNMENT',CASE WHEN TG_OP='INSERT' THEN 'New assignment' WHEN TG_OP='DELETE' THEN 'Assignment removed' ELSE 'Assignment updated' END,
    coalesce(n->>'title','Assignment')||CASE WHEN TG_OP='DELETE' THEN ' was removed.' ELSE '. Review the instructions and deadline.' END,
    '/assignments?workspace='||wid,false,actor);
 ELSIF TG_TABLE_NAME='workspace_members' THEN
   IF TG_OP='UPDATE' AND n->>'member_role'=o->>'member_role' THEN RETURN NEW; END IF;
   wid:=(n->>'workspace_id')::uuid;recipient:=(n->>'user_id')::uuid;
   SELECT name INTO label FROM workspaces WHERE id=wid;
   PERFORM mavis_notify(recipient,key,'WORKSPACE',CASE WHEN TG_OP='DELETE' THEN 'Workspace access removed' WHEN TG_OP='INSERT' THEN 'Added to workspace' ELSE 'Workspace role changed' END,coalesce(label,'Workspace')||'. Review your workspace access.','/workspaces');
   IF TG_OP='INSERT' THEN PERFORM mavis_notify_workspace(wid,key||':staff','WORKSPACE','Workspace member joined','A member has joined '||coalesce(label,'your workspace')||'.','/members?workspace='||wid,true,recipient);END IF;
 ELSIF TG_TABLE_NAME='workspaces' AND TG_OP='UPDATE' THEN
   IF n->>'status' IS DISTINCT FROM o->>'status' THEN
    PERFORM mavis_notify_workspace(eid,key,'WORKSPACE','Workspace status changed',coalesce(n->>'name','Workspace')||' is now '||(n->>'status')||'.','/workspaces',false,(n->>'created_by')::uuid);
   END IF;
 ELSIF TG_TABLE_NAME='submission_snapshots' AND TG_OP='INSERT' THEN
   SELECT a.workspace_id INTO wid FROM assignments a WHERE a.id=(n->>'assignment_id')::uuid;
   PERFORM mavis_notify_workspace(wid,key,'SUBMISSION','New submission received','A student has submitted an assignment for review.','/submissions/'||eid,true,(n->>'submitted_by')::uuid);
   PERFORM mavis_notify((n->>'submitted_by')::uuid,key||':receipt','SUBMISSION','Submission received','Your assignment submission has been saved.','/submissions/'||eid);
 ELSIF TG_TABLE_NAME IN ('feedback_comments','submission_reviews') THEN
   IF TG_TABLE_NAME='submission_reviews' AND n->>'status' NOT IN ('RETURNED','GRADED') THEN
    IF TG_OP='UPDATE' AND o->>'status' IN ('RETURNED','GRADED') THEN
     SELECT submitted_by INTO recipient FROM submission_snapshots WHERE id=(n->>'submission_id')::uuid;
     PERFORM mavis_notify(recipient,key,'SUBMISSION','Published review withdrawn','Your lecturer has withdrawn a published review.','/submissions/'||(n->>'submission_id'));
    END IF;
    RETURN NEW;
   END IF;
   IF TG_OP='UPDATE' AND n=o THEN RETURN NEW; END IF;
   IF TG_TABLE_NAME='feedback_comments' AND TG_OP='UPDATE' AND n->>'comment_text' IS NOT DISTINCT FROM o->>'comment_text' THEN RETURN NEW; END IF;
   SELECT submitted_by INTO recipient FROM submission_snapshots WHERE id=(n->>'submission_id')::uuid;
   PERFORM mavis_notify(recipient,key,'SUBMISSION',CASE WHEN TG_OP='DELETE' THEN 'Lecturer feedback removed' WHEN TG_TABLE_NAME='submission_reviews' THEN 'Submission review published' ELSE 'New lecturer feedback' END,'Your lecturer has updated your feedback. Open the submission to review the latest state.','/submissions/'||(n->>'submission_id'));
 ELSIF TG_TABLE_NAME='users' AND TG_OP='UPDATE' THEN
   IF n->>'status' IS DISTINCT FROM o->>'status' OR n->>'role_id' IS DISTINCT FROM o->>'role_id' THEN
    PERFORM mavis_notify(eid,key,'ACCOUNT','Account access updated','Your account role or access status has changed. Sign in again to refresh your permissions.','/profile');
    PERFORM mavis_notify_admins(key,'Account access changed','An account role or status was changed. Review the administrative audit log.','/administration/audit',eid);
   END IF;
   IF n->>'password_hash' IS DISTINCT FROM o->>'password_hash' THEN
    PERFORM mavis_notify(eid,key||':password','ACCOUNT','Password changed','The password for your account has changed. Contact your administrator if this was not you.','/profile');
   END IF;
 ELSIF TG_TABLE_NAME='audit_logs' AND TG_OP='INSERT' THEN
   IF n->>'action' IN ('CONFIGURE_INTEGRATION','CONFIGURE_RUNNER_PROFILE') THEN
    PERFORM mavis_notify_admins(key,'Platform configuration changed','An integration or runtime profile was changed. Review the audit trail.','/administration/audit',(n->>'actor_id')::uuid);
   END IF;
 ELSIF TG_TABLE_NAME='runtime_sessions' THEN
   -- Deliberately no inbox notification: runtime status is shown in the Studio/Runtime UI.
   NULL;
 ELSIF TG_TABLE_NAME IN ('jobs','source_snapshots','model_versions','evaluation_runs','projects') THEN
   pid:=CASE WHEN TG_TABLE_NAME='projects' THEN eid ELSE (n->>'project_id')::uuid END;
   IF TG_TABLE_NAME='evaluation_runs' THEN SELECT project_id INTO pid FROM model_versions WHERE id=(n->>'model_version_id')::uuid; END IF;
   SELECT owner_id,name,workspace_id INTO recipient,label,wid FROM projects WHERE id=pid;
   IF recipient IS NULL THEN RETURN NEW; END IF;
   IF TG_TABLE_NAME='jobs' AND TG_OP='UPDATE' AND n->>'status' IS DISTINCT FROM o->>'status' AND n->>'status' IN ('COMPLETED','FAILED','CANCELLED','TIMED_OUT') THEN
    status:=n->>'status';link:='/analysis-history?project='||pid;
    key:='jobs:'||eid||':'||status;
    PERFORM mavis_notify(recipient,key,'ANALYSIS',CASE WHEN status='FAILED' THEN 'Analysis failed' WHEN status='CANCELLED' THEN 'Analysis cancelled' ELSE 'Analysis finished' END,coalesce(label,'Project')||'. Open the result to review the outcome.',link);
    IF status IN ('FAILED','TIMED_OUT') THEN PERFORM mavis_notify_admins(key||':ops','Analysis job needs attention','A source analysis job failed or timed out.','/administration/jobs',recipient); END IF;
   ELSIF TG_TABLE_NAME='source_snapshots' AND TG_OP='UPDATE' AND n->>'is_published'='true' AND o->>'is_published' IS DISTINCT FROM 'true' THEN
    PERFORM mavis_notify_workspace(wid,key,'ASSIGNMENT','Reference source published','A reference source snapshot is available in your workspace.','/references?workspace='||wid,false,recipient);
   ELSIF TG_TABLE_NAME='model_versions' AND TG_OP='INSERT' THEN
    key:='model_versions:'||eid||':INSERT';
    PERFORM mavis_notify(recipient,key,'ANALYSIS','Architecture model available',coalesce(label,'Project')||'. A new model revision is available for review.','/architecture?project='||pid||'&model='||eid);
   ELSIF TG_TABLE_NAME='evaluation_runs' AND TG_OP='INSERT' THEN
    key:='evaluation_runs:'||eid||':INSERT';
    PERFORM mavis_notify(recipient,key,'ANALYSIS','Evaluation available','Architecture checks are available. Review findings and supporting evidence.','/project-overview?project='||pid);
   ELSIF TG_TABLE_NAME='projects' AND TG_OP='UPDATE' AND n->>'status' IS DISTINCT FROM o->>'status' THEN
    PERFORM mavis_notify(recipient,key,'ACCOUNT','Project status changed',coalesce(label,'Project')||' is now '||(n->>'status')||'.','/');
   END IF;
 END IF;
 IF TG_OP='DELETE' THEN RETURN OLD; END IF; RETURN NEW;
END;
$$;
