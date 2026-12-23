package com.mavis.bootstrap;

import com.mavis.common.entity.Assignment;
import com.mavis.common.entity.ModelVersion;
import com.mavis.common.entity.Project;
import com.mavis.common.entity.Role;
import com.mavis.common.entity.RuntimeSession;
import com.mavis.common.entity.SourceSnapshot;
import com.mavis.common.entity.User;
import com.mavis.common.entity.Workspace;
import com.mavis.common.repository.AssignmentRepository;
import com.mavis.common.repository.ModelVersionRepository;
import com.mavis.common.repository.ProjectRepository;
import com.mavis.common.repository.RoleRepository;
import com.mavis.common.repository.RuntimeSessionRepository;
import com.mavis.common.repository.SourceSnapshotRepository;
import com.mavis.common.repository.UserRepository;
import com.mavis.common.repository.WorkspaceRepository;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.test.web.servlet.MockMvc;

import java.util.ArrayList;
import java.util.List;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/**
 * API-level STUDIO_QUEUE_FULL proof (task-9): with the REAL RuntimeQueueCoordinator wired at
 * maxActive=1 / maxQueued=1 (Spring properties below, same keys the coordinator and
 * CourseLabStudentService bind), a fresh user POSTing a new studio session gets HTTP 409
 * with errorCode STUDIO_QUEUE_FULL and structured capacity details once both the single
 * active slot and the single queue slot are taken by OTHER users' persisted sessions.
 * The fillers are real RuntimeSession rows, so the production count queries
 * (countActiveNonSimulated / countByExecutionStatusIn) see exactly the same state as in
 * production; per-user limits cannot mask the queue gate because the caller owns nothing.
 * The acting user is a lecturer (Studio playtest actor): the queue gate is
 * actor-independent, and the lecturer path skips the orthogonal student quiz gates.
 *
 * <p>Deliberately NOT {@code @Transactional}: {@code CourseLabStudentService.startLabStudioSession}
 * runs its precheck/provision phases through its own TransactionTemplate transaction, which
 * does not join the test-managed transaction, so uncommitted fixtures would be invisible to
 * it (verified locally: Phase 1 then fails 401 user-not-found). Fixtures are therefore
 * committed and removed again in {@link #cleanupFixtures()} ({@code @AfterEach}).
 */
@SpringBootTest(properties = {
        "mavis.runtime.max-active-studio-sessions=1",
        "mavis.runtime.max-queued-studio-sessions=1"
})
@AutoConfigureMockMvc
class StudioQueueFullApiIntegrationTest extends ApiIntegrationContext {
    @Autowired MockMvc mvc;
    @Autowired UserRepository users;
    @Autowired RoleRepository roles;
    @Autowired WorkspaceRepository workspaces;
    @Autowired AssignmentRepository assignments;
    @Autowired ProjectRepository projects;
    @Autowired SourceSnapshotRepository snapshots;
    @Autowired ModelVersionRepository models;
    @Autowired RuntimeSessionRepository sessions;

    private final List<UUID> fixtureSessionIds = new ArrayList<>();
    private User lecturer;
    private User activeOwner;
    private User queuedOwner;
    private Workspace workspace;
    private Project refProject;
    private SourceSnapshot refSnapshot;
    private ModelVersion refModel;
    private Assignment lab;
    private Role createdLecturerRole;
    private Role createdStudentRole;

    @AfterEach
    void cleanupFixtures() {
        // FK-safe order: sessions -> lab/model -> snapshot/project -> workspace -> users -> created roles.
        if (!fixtureSessionIds.isEmpty()) sessions.deleteAllById(fixtureSessionIds);
        if (lab != null) assignments.deleteById(lab.getId());
        if (refModel != null) models.deleteById(refModel.getId());
        if (refSnapshot != null) snapshots.deleteById(refSnapshot.getId());
        if (refProject != null) projects.deleteById(refProject.getId());
        if (workspace != null) workspaces.deleteById(workspace.getId());
        List<UUID> userIds = new ArrayList<>();
        if (lecturer != null) userIds.add(lecturer.getId());
        if (activeOwner != null) userIds.add(activeOwner.getId());
        if (queuedOwner != null) userIds.add(queuedOwner.getId());
        if (!userIds.isEmpty()) users.deleteAllById(userIds);
        if (createdLecturerRole != null) roles.deleteById(createdLecturerRole.getId());
        if (createdStudentRole != null) roles.deleteById(createdStudentRole.getId());
    }

    @Test void freshUserGets409StudioQueueFullWhenActiveAndQueueSlotsAreTakenByOtherUsers() throws Exception {
        var lecturerRole = roles.findByCode("LECTURER").orElseGet(() -> {
            createdLecturerRole = roles.save(Role.builder().code("LECTURER").name("Lecturer").build());
            return createdLecturerRole;
        });
        var studentRole = roles.findByCode("STUDENT").orElseGet(() -> {
            createdStudentRole = roles.save(Role.builder().code("STUDENT").name("Student").build());
            return createdStudentRole;
        });
        lecturer = users.saveAndFlush(User.builder().email("lecturer-queuefull-" + UUID.randomUUID() + "@mavis.edu.vn")
            .passwordHash("test-only-hash").fullName("Lecturer Queue Full").role(lecturerRole).build());
        activeOwner = users.saveAndFlush(User.builder().email("active-owner-" + UUID.randomUUID() + "@mavis.edu.vn")
            .passwordHash("test-only-hash").fullName("Active Owner").role(studentRole).build());
        queuedOwner = users.saveAndFlush(User.builder().email("queued-owner-" + UUID.randomUUID() + "@mavis.edu.vn")
            .passwordHash("test-only-hash").fullName("Queued Owner").role(studentRole).build());

        workspace = workspaces.saveAndFlush(Workspace.builder()
            .name("Queue Full Cohort").code("QF_" + UUID.randomUUID().toString().substring(0, 8))
            .status("ACTIVE").createdBy(lecturer).build());
        refProject = projects.saveAndFlush(Project.builder()
            .workspace(workspace).owner(lecturer).name("Queue Full Reference")
            .projectType("TEACHER_REFERENCE").isReferenceTemplate(true).build());
        refSnapshot = snapshots.saveAndFlush(SourceSnapshot.builder()
            .project(refProject).sourceType("ZIP_UPLOAD").artifactHash("a".repeat(64))
            .storagePath("queue-full-test-compose.yml").isPublished(true).build());
        refModel = models.saveAndFlush(ModelVersion.builder()
            .project(refProject).sourceSnapshot(refSnapshot).revision(1).origin("GENERATED")
            .isLatestValid(true).createdBy(lecturer).build());
        lab = assignments.saveAndFlush(Assignment.builder()
            .workspace(workspace).createdBy(lecturer).referenceModel(refModel)
            .title("Lab Queue Full").requireRuntimeTrace(true).build());

        // Fill the single active slot and the single queue slot with OTHER users' sessions.
        var activeFiller = sessions.saveAndFlush(RuntimeSession.builder()
            .project(refProject).sourceSnapshot(refSnapshot).assignment(lab).triggeredBy(activeOwner)
            .executionStatus("RUNNING").scenarioStatus("RUNNING")
            .resourceProject("mavisrun-" + UUID.randomUUID().toString().replace("-", ""))
            .startedAt(java.time.OffsetDateTime.now()).build());
        fixtureSessionIds.add(activeFiller.getId());
        var queuedFiller = sessions.saveAndFlush(RuntimeSession.builder()
            .project(refProject).sourceSnapshot(refSnapshot).assignment(lab).triggeredBy(queuedOwner)
            .executionStatus("QUEUED")
            .resourceProject("mavisrun-" + UUID.randomUUID().toString().replace("-", ""))
            .build());
        fixtureSessionIds.add(queuedFiller.getId());

        long sessionsBefore = sessions.count();
        long projectsBefore = projects.count();
        assertThat(sessions.findByAssignmentIdAndTriggeredBy_IdOrderByCreatedAtDesc(lab.getId(), lecturer.getId())).isEmpty();

        mvc.perform(post("/api/v1/workspaces/" + workspace.getId() + "/course-labs/" + lab.getId() + "/studio-sessions")
                .header("Authorization", testAuthorization(lecturer.getEmail())))
            .andExpect(status().isConflict())
            .andExpect(jsonPath("$.code").value(409))
            .andExpect(jsonPath("$.errorCode").value("STUDIO_QUEUE_FULL"))
            .andExpect(jsonPath("$.details.activeSessions").value(1))
            .andExpect(jsonPath("$.details.maxActiveSessions").value(1))
            .andExpect(jsonPath("$.details.availableSlots").value(0))
            .andExpect(jsonPath("$.details.queuedSessions").value(1))
            .andExpect(jsonPath("$.details.maxQueuedSessions").value(1))
            .andExpect(jsonPath("$.details.allocationMode").value("CAPPED"))
            .andExpect(jsonPath("$.details.atCapacity").value(true))
            .andExpect(jsonPath("$.details.queueFull").value(true))
            .andExpect(jsonPath("$.details.oldestWaitSeconds").isNumber());

        // Rejection happens before provisioning: no new session (or working project) persisted.
        assertThat(sessions.count()).isEqualTo(sessionsBefore);
        assertThat(projects.count()).isEqualTo(projectsBefore);
        assertThat(sessions.findByAssignmentIdAndTriggeredBy_IdOrderByCreatedAtDesc(lab.getId(), lecturer.getId())).isEmpty();
    }
}
