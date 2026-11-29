package com.mavis.bootstrap;
import com.mavis.platform.project.service.ProjectResourceDeletionService;
import com.mavis.common.entity.*;
import com.mavis.common.repository.*;
import com.mavis.common.security.AccessPolicyService;
import com.mavis.common.exception.BusinessException;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.*;
import org.springframework.transaction.support.TransactionTemplate;
import java.sql.*;
import java.nio.file.Path;
import java.util.*;
import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

@EnabledIfEnvironmentVariable(named="MAVIS_MIGRATION_TEST_JDBC_URL",matches="jdbc:postgresql://127\\.0\\.0\\.1:15438/[a-zA-Z0-9_]+")
class ResourceDeletionPostgresTest {
 @Test void cascadeLineageLatestAndRollbackUseRealPostgres()throws Exception{
  String adminUrl=System.getenv("MAVIS_MIGRATION_TEST_JDBC_URL"),user=System.getenv("MAVIS_MIGRATION_TEST_JDBC_USER"),password=System.getenv("MAVIS_MIGRATION_TEST_JDBC_PASSWORD"),db="mavis_delete_"+UUID.randomUUID().toString().replace("-","");
  try(var admin=DriverManager.getConnection(adminUrl,user,password);var command=admin.createStatement()){
   command.execute("CREATE DATABASE "+db);String url=adminUrl.substring(0,adminUrl.lastIndexOf('/')+1)+db;
   try{
    Flyway.configure().dataSource(url,user,password).locations("filesystem:"+Path.of("src/main/resources/db/migration").toAbsolutePath()).configuration(Map.of("flyway.postgresql.transactional.lock","false")).load().migrate();
    var data=new DriverManagerDataSource(url,user,password);var sql=new JdbcTemplate(data);var tx=new TransactionTemplate(new DataSourceTransactionManager(data));
    UUID uid=UUID.randomUUID(),pid=UUID.randomUUID(),s1=UUID.randomUUID(),s2=UUID.randomUUID(),m1=UUID.randomUUID(),m2=UUID.randomUUID(),m3=UUID.randomUUID();
    sql.update("INSERT INTO users(id,role_id,email,password_hash,full_name) SELECT ?,id,'delete-test@example.invalid','fixture','Delete test' FROM roles WHERE code='STUDENT'",uid);
    sql.update("INSERT INTO projects(id,owner_id,name,project_type) VALUES (?,?,'Deletion fixture','PERSONAL')",pid,uid);
    for(var sid:List.of(s1,s2))sql.update("INSERT INTO source_snapshots(id,project_id,artifact_hash) VALUES (?,?,'retained-content-hash')",sid,pid);
    sql.update("INSERT INTO model_versions(id,project_id,source_snapshot_id,revision,is_latest_valid) VALUES (?,?,?,1,false)",m1,pid,s1);
    sql.update("INSERT INTO model_versions(id,project_id,source_snapshot_id,revision,origin,is_latest_valid) VALUES (?,?,?,2,'USER_CONFIRMED',false)",m2,pid,s2);
    sql.update("INSERT INTO model_versions(id,project_id,source_snapshot_id,revision,base_model_version_id,is_latest_valid) VALUES (?,?,?,3,?,true)",m3,pid,s1,m1);
    // Exercise the exact native source-decision query against real PostgreSQL.
    String decisions=ModelElementRepository.CONTEXT_SOURCE_DECISIONS_SQL.replace(":projectId","?").replace(":revision","?");
    String addReview="INSERT INTO model_elements(id,model_version_id,element_type,name,properties) VALUES (?,?,'SERVICE_CONTAINER','Source review',?::jsonb)";
    UUID review1=UUID.randomUUID(),review2=UUID.randomUUID(),review3=UUID.randomUUID();
    sql.update(addReview,review1,m1,"{\"contextReview\":{\"entries\":[{\"sourceRoleKey\":\"source-a\",\"state\":\"REJECTED\"}]}}");
    sql.update(addReview,review2,m2,"{\"contextReview\":{\"entries\":[{\"sourceRoleKey\":\"source-a\",\"state\":\"CONFIRMED\"}]}}");
    sql.update(addReview,review3,m3,"{\"contextReview\":{\"entries\":[{\"sourceRoleKey\":\"source-b\",\"state\":\"REJECTED\"}]}}");
    assertEquals("REJECTED",sql.queryForList(decisions,pid,1).get(0).get("state"));
    var latest=sql.queryForList(decisions,pid,3);assertEquals(2,latest.size());assertEquals("CONFIRMED",latest.get(0).get("state"));assertEquals("REJECTED",latest.get(1).get("state"));assertTrue(sql.queryForList(decisions,UUID.randomUUID(),3).isEmpty());
    sql.update("DELETE FROM model_elements WHERE id IN (?,?,?)",review1,review2,review3);
    var projects=mock(ProjectRepository.class);var snapshots=mock(SourceSnapshotRepository.class);var project=Project.builder().id(pid).name("Deletion fixture").owner(User.builder().id(uid).build()).status("ACTIVE").build();
    when(projects.findLockedById(pid)).thenReturn(Optional.of(project));when(snapshots.findById(s1)).thenReturn(Optional.of(SourceSnapshot.builder().id(s1).project(project).build()));
    org.springframework.security.core.context.SecurityContextHolder.getContext().setAuthentication(new org.springframework.security.authentication.UsernamePasswordAuthenticationToken(uid.toString(),null,List.of()));
    when(projects.save(any())).thenAnswer(call->{Project value=call.getArgument(0);sql.update("UPDATE projects SET status=? WHERE id=?",value.getStatus(),value.getId());return value;});
    var service=new ProjectResourceDeletionService(projects,snapshots,mock(AccessPolicyService.class),sql);
    tx.executeWithoutResult(status->service.deleteSnapshot(pid,s1));
    assertEquals(1,sql.queryForObject("SELECT count(*) FROM audit_logs WHERE action='SNAPSHOT_DELETED' AND target_id=?",Integer.class,s1));
    assertEquals(0,sql.queryForObject("SELECT count(*) FROM source_snapshots WHERE id=?",Integer.class,s1));assertEquals(0,sql.queryForObject("SELECT count(*) FROM model_versions WHERE source_snapshot_id=?",Integer.class,s1));assertEquals(true,sql.queryForObject("SELECT is_latest_valid FROM model_versions WHERE id=?",Boolean.class,m2));
    // Another snapshot owns a child revision: deleting the base must roll back everything.
    sql.update("INSERT INTO source_snapshots(id,project_id,artifact_hash) VALUES (?,?,'retained-content-hash')",s1,pid);
    sql.update("INSERT INTO model_versions(id,project_id,source_snapshot_id,revision,is_latest_valid) VALUES (?,?,?,4,false)",m1,pid,s1);
    sql.update("UPDATE model_versions SET base_model_version_id=? WHERE id=?",m1,m2);
    assertThrows(BusinessException.class,()->tx.executeWithoutResult(status->service.deleteSnapshot(pid,s1)));
    assertEquals(1,sql.queryForObject("SELECT count(*) FROM source_snapshots WHERE id=?",Integer.class,s1));assertEquals(1,sql.queryForObject("SELECT count(*) FROM model_versions WHERE id=?",Integer.class,m1));assertEquals(true,sql.queryForObject("SELECT is_latest_valid FROM model_versions WHERE id=?",Boolean.class,m2));

    assertEquals(1,sql.queryForObject("SELECT count(*) FROM audit_logs",Integer.class));
    // If the audit insert cannot commit, deleting the data cannot commit either.
    sql.update("UPDATE model_versions SET base_model_version_id=NULL WHERE id=?",m2);
    sql.execute("CREATE FUNCTION reject_fixture_audit() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'fixture audit rejection' USING ERRCODE='23514'; END $$");
    sql.execute("CREATE TRIGGER reject_audit BEFORE INSERT ON audit_logs FOR EACH ROW EXECUTE FUNCTION reject_fixture_audit()");
    assertThrows(org.springframework.dao.DataIntegrityViolationException.class,()->tx.executeWithoutResult(status->service.deleteSnapshot(pid,s1)));
    assertEquals(1,sql.queryForObject("SELECT count(*) FROM source_snapshots WHERE id=?",Integer.class,s1));assertEquals(1,sql.queryForObject("SELECT count(*) FROM audit_logs",Integer.class));
    sql.execute("DROP TRIGGER reject_audit ON audit_logs");
    sql.update("INSERT INTO jobs(project_id,source_snapshot_id,job_type,status) VALUES (?,?,'STATIC_ANALYSIS','COMPLETED')",pid,s2);
    sql.update("INSERT INTO jobs(project_id,source_snapshot_id,job_type,status) VALUES (?,?,'EVALUATION','COMPLETED')",pid,s2);
    tx.executeWithoutResult(status->service.deleteProject(pid));
    assertEquals(2,sql.queryForObject("SELECT count(*) FROM audit_logs",Integer.class));
    var policy=mock(AccessPolicyService.class);when(policy.requireCurrentActiveUser()).thenReturn(User.builder().id(uid).build());
    var activity=new com.mavis.bootstrap.activity.ResourceActivityController(policy,sql,new com.fasterxml.jackson.databind.ObjectMapper());
    var dataPage=(Map<?,?>)activity.feed(0,10).getData();assertEquals(3L,dataPage.get("total"));
    var feed=(List<com.mavis.bootstrap.activity.ResourceActivityController.Item>)dataPage.get("items");assertTrue(feed.stream().allMatch(row->row.projectDeleted()));assertTrue(feed.stream().anyMatch(row->row.kind().equals("PROJECT_DELETED")&&row.projectName().equals("Deletion fixture")));assertTrue(feed.stream().anyMatch(row->row.kind().equals("SNAPSHOT_DELETED")));
    when(policy.requireCurrentActiveUser()).thenReturn(User.builder().id(UUID.randomUUID()).build());
    assertEquals(0L,((Map<?,?>)activity.feed(0,10).getData()).get("total"));

    // Verify WorkspaceServiceImpl.deleteWorkspace against real PostgreSQL with full FK graph + DELETE_BUSY guard.
    UUID wsId=UUID.randomUUID(),wsProj=UUID.randomUUID(),wsSnap=UUID.randomUUID(),wsModel1=UUID.randomUUID(),wsModel2=UUID.randomUUID();
    UUID wsDiag=UUID.randomUUID(),wsEval=UUID.randomUUID(),wsRun=UUID.randomUUID(),wsAssign=UUID.randomUUID(),wsSub=UUID.randomUUID();
    UUID wsCourse=UUID.randomUUID(),wsMod1=UUID.randomUUID(),wsMod2=UUID.randomUUID(),wsItem=UUID.randomUUID();
    sql.update("INSERT INTO workspaces(id,code,name,created_by,status,course_mode) VALUES (?,'WDEL1','Workspace Hard Delete Fixture',?,'ACTIVE',true)",wsId,uid);
    sql.update("INSERT INTO projects(id,workspace_id,owner_id,name,project_type) VALUES (?,?,?,'Ref Repo','TEACHER_REFERENCE')",wsProj,wsId,uid);
    sql.update("INSERT INTO source_snapshots(id,project_id,artifact_hash) VALUES (?,?,'hash-wdel')",wsSnap,wsProj);
    sql.update("INSERT INTO model_versions(id,project_id,source_snapshot_id,revision,is_latest_valid) VALUES (?,?,?,1,false)",wsModel1,wsProj,wsSnap);
    sql.update("INSERT INTO model_versions(id,project_id,source_snapshot_id,revision,base_model_version_id,is_latest_valid) VALUES (?,?,?,2,?,true)",wsModel2,wsProj,wsSnap,wsModel1);
    sql.update("INSERT INTO diagram_versions(id,model_version_id,notation,level,layout_json) VALUES (?,?,'C4','CONTAINER','{}'::jsonb)",wsDiag,wsModel2);
    sql.update("INSERT INTO runtime_scenarios(id,project_id,name,steps,revision) VALUES (?,?,'Smoke','[]'::jsonb,1)",UUID.randomUUID(),wsProj);
    sql.update("INSERT INTO runtime_configurations(project_id,source_snapshot_id,model_version_id,profile_id,profile,revision) VALUES (?,?,?,'SPRING_BOOT_DOTNET_COMPOSE_V1','{}'::jsonb,1)",wsProj,wsSnap,wsModel2);
    sql.update("INSERT INTO assignments(id,workspace_id,title,created_by,reference_model_id,lab_order,require_runtime_trace) VALUES (?,?, 'Lab 1', ?, ?, 1, true)",wsAssign,wsId,uid,wsModel2);
    sql.update("INSERT INTO runtime_sessions(id,project_id,source_snapshot_id,model_version_id,assignment_id,triggered_by,execution_status,scenario_status,trace_status) VALUES (?,?,?,?,?,?,'RUNNING','RUNNING','NONE')",wsRun,wsProj,wsSnap,wsModel2,wsAssign,uid);
    sql.update("INSERT INTO evaluation_runs(id,model_version_id,runtime_session_id,rule_set_version,summary_metrics) VALUES (?,?,?,'v1','{}'::jsonb)",wsEval,wsModel2,wsRun);
    sql.update("INSERT INTO submission_snapshots(id,assignment_id,project_id,submitted_by,source_snapshot_id,model_version_id,diagram_version_id,evaluation_run_id,runtime_session_id,evidence_package_digest) VALUES (?,?,?,?,?,?,?,?,?,?)",wsSub,wsAssign,wsProj,uid,wsSnap,wsModel2,wsDiag,wsEval,wsRun,"sha256:"+"0".repeat(64));
    sql.update("INSERT INTO course_definitions(id,workspace_id,title,status,draft_revision,published_version) VALUES (?,?,'Course','PUBLISHED',1,1)",wsCourse,wsId);
    sql.update("INSERT INTO course_modules(id,course_id,title,position) VALUES (?,?,'M1',1)",wsMod1,wsCourse);
    sql.update("INSERT INTO course_modules(id,course_id,title,position,prerequisite_module_id) VALUES (?,?,'M2',2,?)",wsMod2,wsCourse,wsMod1);
    sql.update("INSERT INTO course_items(id,module_id,item_type,title,position,assignment_id,content,required) VALUES (?,?,'RUNTIME_LAB','Lab 1',1,?,'{}'::jsonb,true)",wsItem,wsMod1,wsAssign);
    sql.update("INSERT INTO user_notifications(recipient_id,event_key,category,title,body,target_path,workspace_id) VALUES (?,'wdel-evt','WORKSPACE','T','B','/workspaces',?)",uid,wsId);

    var wsRepo=mock(WorkspaceRepository.class);
    when(wsRepo.findWithCreatorById(wsId)).thenReturn(Optional.of(Workspace.builder().id(wsId).code("WDEL1").createdBy(User.builder().id(uid).build()).build()));
    var wsService=new com.mavis.platform.workspace.service.impl.WorkspaceServiceImpl(wsRepo,mock(WorkspaceMemberRepository.class),mock(AssignmentRepository.class),mock(UserRepository.class),mock(AccessPolicyService.class),mock(com.mavis.platform.workspace.service.CourseAccessService.class),mock(com.mavis.platform.workspace.service.CourseLifecycleService.class));
    org.springframework.test.util.ReflectionTestUtils.setField(wsService,"jdbc",sql);
    var busyEx=assertThrows(BusinessException.class,()->tx.executeWithoutResult(status->wsService.deleteWorkspace(wsId)));
    assertEquals("DELETE_BUSY",busyEx.getStableCode());
    assertEquals(1,sql.queryForObject("SELECT count(*) FROM workspaces WHERE id=?",Integer.class,wsId));

    sql.update("UPDATE runtime_sessions SET execution_status='COMPLETED' WHERE id=?",wsRun);
    tx.executeWithoutResult(status->wsService.deleteWorkspace(wsId));
    assertEquals(0,sql.queryForObject("SELECT count(*) FROM workspaces WHERE id=?",Integer.class,wsId));
    assertEquals(0,sql.queryForObject("SELECT count(*) FROM diagram_versions WHERE id=?",Integer.class,wsDiag));
    assertEquals(0,sql.queryForObject("SELECT count(*) FROM evaluation_runs WHERE id=?",Integer.class,wsEval));
    assertEquals(0,sql.queryForObject("SELECT count(*) FROM user_notifications WHERE workspace_id=?",Integer.class,wsId));
   }finally{org.springframework.security.core.context.SecurityContextHolder.clearContext();command.execute("DROP DATABASE "+db+" WITH (FORCE)");}
  }
 }
}
