package com.mavis.common.security;

import com.mavis.common.entity.Assignment;
import com.mavis.common.entity.User;
import com.mavis.common.entity.Workspace;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.jdbc.core.JdbcTemplate;

import java.util.UUID;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.*;

class CourseLabPolicyTest {

    @Test
    void canOpenReturnsFalseWhenLabUnpublishedOrWorkspaceArchivedWithoutQuerying() {
        JdbcTemplate jdbc = mock(JdbcTemplate.class);
        CourseLabPolicy policy = new CourseLabPolicy(jdbc);

        User student = User.builder().id(UUID.randomUUID()).build();
        Workspace active = Workspace.builder().id(UUID.randomUUID()).status("ACTIVE").build();
        Workspace archived = Workspace.builder().id(UUID.randomUUID()).status("ARCHIVED").build();

        Assignment draft = Assignment.builder().id(UUID.randomUUID()).workspace(active).labOrder(null).build();
        Assignment archivedLab = Assignment.builder().id(UUID.randomUUID()).workspace(archived).labOrder(1).build();

        assertFalse(policy.canOpen(draft, student));
        assertFalse(policy.canOpen(archivedLab, student));
        verifyNoInteractions(jdbc);
    }

    @Test
    void requireOpenRejectsStudentActionsWhenTheCourseIsTemporarilyInactive() {
        JdbcTemplate jdbc = mock(JdbcTemplate.class);
        CourseLabPolicy policy = new CourseLabPolicy(jdbc);
        Workspace paused = Workspace.builder().id(UUID.randomUUID()).status("INACTIVE").build();
        Assignment lab = Assignment.builder().id(UUID.randomUUID()).workspace(paused).labOrder(1).build();
        User student = User.builder().id(UUID.randomUUID()).build();

        var error = assertThrows(com.mavis.common.exception.BusinessException.class,
                () -> policy.requireOpen(lab, student));

        assertEquals("WORKSPACE_INACTIVE", error.getStableCode());
        verifyNoInteractions(jdbc);
    }

    @Test
    void canOpenChecksExplicitLabPrerequisitesBeforeFallbackLabOrder() {
        JdbcTemplate jdbc = mock(JdbcTemplate.class);
        CourseLabPolicy policy = new CourseLabPolicy(jdbc);

        UUID workspaceId = UUID.randomUUID();
        UUID studentId = UUID.randomUUID();
        UUID assignmentId = UUID.randomUUID();
        Workspace ws = Workspace.builder().id(workspaceId).status("ACTIVE").build();
        Assignment lab = Assignment.builder().id(assignmentId).workspace(ws).labOrder(3).build();
        User student = User.builder().id(studentId).build();

        ArgumentCaptor<String> sqlCaptor = ArgumentCaptor.forClass(String.class);
        when(jdbc.queryForObject(
                sqlCaptor.capture(),
                eq(Boolean.class),
                eq(workspaceId), eq(studentId),
                eq(assignmentId), eq(workspaceId),
                eq(assignmentId), eq(workspaceId), eq(studentId),
                eq(workspaceId), eq(3), eq(studentId)))
                .thenReturn(true);

        assertTrue(policy.canOpen(lab, student));
        assertTrue(sqlCaptor.getValue().contains("lab_prerequisites"));
        assertTrue(sqlCaptor.getValue().contains("prereq.workspace_id = ?"));
        assertTrue(sqlCaptor.getValue().contains("preceding.lab_order < ?"));
    }

    @Test
    void quizGateUnlocksWhenNoPerLabQuizPublishedButEnforcesPassWhenPublished() {
        JdbcTemplate jdbc = mock(JdbcTemplate.class);
        CourseLabPolicy policy = new CourseLabPolicy(jdbc);

        UUID labId = UUID.randomUUID();
        UUID modelId = UUID.randomUUID();
        UUID studentId = UUID.randomUUID();
        Assignment lab = Assignment.builder()
                .id(labId)
                .requireRuntimeTrace(true)
                .referenceModel(com.mavis.common.entity.ModelVersion.builder().id(modelId).build())
                .build();

        when(jdbc.query(anyString(), any(org.springframework.jdbc.core.RowMapper.class), eq(labId), eq(studentId), eq(modelId)))
                .thenReturn(java.util.List.of());
        when(jdbc.queryForObject(anyString(), eq(Boolean.class), eq(labId), eq(modelId)))
                .thenReturn(false);

        assertTrue(policy.isQuizNotRequired(lab));
        assertTrue(policy.hasPassedCurrentQuiz(lab, studentId));

        when(jdbc.queryForObject(anyString(), eq(Boolean.class), eq(labId), eq(modelId)))
                .thenReturn(true);

        assertFalse(policy.isQuizNotRequired(lab));
        assertFalse(policy.hasPassedCurrentQuiz(lab, studentId));
    }

    @Test
    void requireReadableAllowsPassedLabInArchivedWorkspaceAndIncludesPrerequisiteTitleWhenLocked() {
        JdbcTemplate jdbc = mock(JdbcTemplate.class);
        CourseLabPolicy policy = new CourseLabPolicy(jdbc);

        UUID workspaceId = UUID.randomUUID();
        UUID studentId = UUID.randomUUID();
        UUID labId = UUID.randomUUID();
        Workspace archived = Workspace.builder().id(workspaceId).status("ARCHIVED").build();
        Assignment passedLab = Assignment.builder().id(labId).workspace(archived).labOrder(1).build();
        User student = User.builder().id(studentId).build();

        when(jdbc.queryForObject(anyString(), eq(Boolean.class), eq(workspaceId), eq(studentId), eq(labId)))
                .thenReturn(true);
        assertDoesNotThrow(() -> policy.requireReadable(passedLab, student));

        Workspace active = Workspace.builder().id(workspaceId).status("ACTIVE").build();
        Assignment lockedLab = Assignment.builder().id(UUID.randomUUID()).workspace(active).labOrder(2).build();
        when(jdbc.queryForList(anyString(), eq(String.class), any(), any(), any()))
                .thenReturn(java.util.List.of("Lab 01: Service Discovery"));

        var lockedEx = assertThrows(com.mavis.common.exception.BusinessException.class,
                () -> policy.requireOpen(lockedLab, student));
        assertEquals("PREREQUISITE_LOCKED", lockedEx.getStableCode());
        assertEquals("Lab 01: Service Discovery", lockedEx.getDetails().get("prerequisiteLabTitle"));
    }
}
