package com.mavis.platform.workspace.service;

import com.mavis.common.entity.CourseDefinition;
import com.mavis.common.entity.CourseItem;
import com.mavis.common.entity.CourseModule;
import com.mavis.common.entity.User;
import com.mavis.common.entity.Workspace;
import com.mavis.common.exception.BusinessException;
import com.mavis.common.exception.ErrorCode;
import com.mavis.common.repository.CourseItemRepository;
import com.mavis.common.repository.WorkspaceRepository;
import com.mavis.common.security.AccessPolicyService;
import com.mavis.platform.workspace.dto.CourseEssayDtos.EssaySubmissionView;
import com.mavis.platform.workspace.dto.CourseEssayDtos.GradeEssayRequest;
import com.mavis.platform.workspace.dto.CourseEssayDtos.SubmitEssayRequest;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.RowMapper;

import java.math.BigDecimal;
import java.time.OffsetDateTime;
import java.util.List;
import java.util.Optional;
import java.util.UUID;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

class CourseEssayServiceTest {
    private final AccessPolicyService access = mock(AccessPolicyService.class);
    private final WorkspaceRepository workspaces = mock(WorkspaceRepository.class);
    private final CourseItemRepository courseItems = mock(CourseItemRepository.class);
    private final JdbcTemplate jdbc = mock(JdbcTemplate.class);
    private final CourseEssayService service = new CourseEssayService(access, workspaces, courseItems, jdbc);

    @Test
    @SuppressWarnings("unchecked")
    void submitsEssayForValidCourseEssayItem() {
        UUID workspaceId = UUID.randomUUID();
        UUID itemId = UUID.randomUUID();
        UUID studentId = UUID.randomUUID();

        Workspace ws = Workspace.builder().id(workspaceId).status("ACTIVE").build();
        CourseDefinition course = CourseDefinition.builder().id(UUID.randomUUID()).workspace(ws).build();
        CourseModule module = CourseModule.builder().id(UUID.randomUUID()).course(course).build();
        CourseItem essayItem = CourseItem.builder()
                .id(itemId).module(module).itemType("ESSAY").title("Essay 1").build();

        when(access.requireCurrentActiveUser()).thenReturn(User.builder().id(studentId).fullName("Triet").email("sv@mavis.edu.vn").build());
        when(workspaces.findById(workspaceId)).thenReturn(Optional.of(ws));
        when(courseItems.findById(itemId)).thenReturn(Optional.of(essayItem));

        EssaySubmissionView savedView = new EssaySubmissionView(
                UUID.randomUUID(), workspaceId, itemId, "Essay 1",
                studentId, "Triet", "sv@mavis.edu.vn", "My essay answer",
                "SUBMITTED", null, null, null, OffsetDateTime.now(), null);
        when(jdbc.query(contains("FROM course_item_submissions s"), any(RowMapper.class),
                eq(workspaceId), eq(itemId), eq(studentId))).thenReturn(List.of(savedView));

        var result = service.submitEssay(workspaceId, itemId, new SubmitEssayRequest("My essay answer"));
        assertEquals("SUBMITTED", result.status());
        assertEquals("My essay answer", result.answerMarkdown());
        verify(jdbc).update(contains("INSERT INTO course_item_submissions"), any(), eq(workspaceId),
                eq(itemId), eq(studentId), eq("My essay answer"), any());
    }

    @Test
    @SuppressWarnings("unchecked")
    void gradesEssaySubmissionWithScoreAndFeedback() {
        UUID workspaceId = UUID.randomUUID();
        UUID submissionId = UUID.randomUUID();
        UUID lecturerId = UUID.randomUUID();

        when(access.requireCurrentActiveUser()).thenReturn(User.builder().id(lecturerId).build());
        when(jdbc.update(contains("UPDATE course_item_submissions"), any(), any(), eq("GRADED"),
                eq(lecturerId), any(), eq(submissionId), eq(workspaceId))).thenReturn(1);

        EssaySubmissionView gradedView = new EssaySubmissionView(
                submissionId, workspaceId, UUID.randomUUID(), "Essay 1",
                UUID.randomUUID(), "Triet", "sv@mavis.edu.vn", "My essay answer",
                "GRADED", new BigDecimal("92.5"), "Well structured", lecturerId,
                OffsetDateTime.now(), OffsetDateTime.now());
        when(jdbc.query(contains("FROM course_item_submissions s"), any(RowMapper.class),
                eq(submissionId), eq(workspaceId))).thenReturn(List.of(gradedView));

        var result = service.gradeEssay(workspaceId, submissionId,
                new GradeEssayRequest(new BigDecimal("92.5"), "Well structured", "GRADED"));
        assertEquals("GRADED", result.status());
        assertEquals(new BigDecimal("92.5"), result.score());
        verify(jdbc).update(contains("INSERT INTO audit_logs"), eq(lecturerId), eq("COURSE_ESSAY_GRADED"),
                eq("COURSE_ITEM_SUBMISSION"), eq(submissionId));
    }

    @Test
    void rejectsSubmissionForNonEssayItem() {
        UUID workspaceId = UUID.randomUUID();
        UUID itemId = UUID.randomUUID();
        Workspace ws = Workspace.builder().id(workspaceId).status("ACTIVE").build();
        CourseDefinition course = CourseDefinition.builder().id(UUID.randomUUID()).workspace(ws).build();
        CourseModule module = CourseModule.builder().id(UUID.randomUUID()).course(course).build();
        CourseItem theoryItem = CourseItem.builder()
                .id(itemId).module(module).itemType("THEORY").title("Lesson 1").build();

        when(access.requireCurrentActiveUser()).thenReturn(User.builder().id(UUID.randomUUID()).build());
        when(workspaces.findById(workspaceId)).thenReturn(Optional.of(ws));
        when(courseItems.findById(itemId)).thenReturn(Optional.of(theoryItem));

        assertEquals(ErrorCode.BAD_REQUEST, assertThrows(BusinessException.class,
                () -> service.submitEssay(workspaceId, itemId, new SubmitEssayRequest("text"))).getErrorCode());
    }

    @Test
    void rejectsSubmissionWhenWorkspaceIsArchivedOrPausedOrBlank() {
        UUID workspaceId = UUID.randomUUID();
        UUID itemId = UUID.randomUUID();
        Workspace archived = Workspace.builder().id(workspaceId).status("ARCHIVED").build();
        when(access.requireCurrentActiveUser()).thenReturn(User.builder().id(UUID.randomUUID()).build());
        when(workspaces.findById(workspaceId)).thenReturn(Optional.of(archived));

        var archivedEx = assertThrows(BusinessException.class,
                () -> service.submitEssay(workspaceId, itemId, new SubmitEssayRequest("text")));
        assertEquals(ErrorCode.CONFLICT, archivedEx.getErrorCode());
        assertEquals("WORKSPACE_ARCHIVED", archivedEx.getStableCode());

        Workspace paused = Workspace.builder().id(workspaceId).status("PAUSED").build();
        when(workspaces.findById(workspaceId)).thenReturn(Optional.of(paused));

        var pausedEx = assertThrows(BusinessException.class,
                () -> service.submitEssay(workspaceId, itemId, new SubmitEssayRequest("text")));
        assertEquals(ErrorCode.CONFLICT, pausedEx.getErrorCode());
        assertEquals("WORKSPACE_INACTIVE", pausedEx.getStableCode());

        Workspace active = Workspace.builder().id(workspaceId).status("ACTIVE").build();
        CourseDefinition course = CourseDefinition.builder().id(UUID.randomUUID()).workspace(active).build();
        CourseModule module = CourseModule.builder().id(UUID.randomUUID()).course(course).build();
        CourseItem essayItem = CourseItem.builder()
                .id(itemId).module(module).itemType("ESSAY").title("Essay 1").build();
        when(workspaces.findById(workspaceId)).thenReturn(Optional.of(active));
        when(courseItems.findById(itemId)).thenReturn(Optional.of(essayItem));

        var blankEx = assertThrows(BusinessException.class,
                () -> service.submitEssay(workspaceId, itemId, new SubmitEssayRequest("   ")));
        assertEquals(ErrorCode.BAD_REQUEST, blankEx.getErrorCode());
        assertEquals("ESSAY_ANSWER_REQUIRED", blankEx.getStableCode());
    }

    @Test
    @SuppressWarnings("unchecked")
    void protectsGradedEssayAndEnforcesScoreBoundsAndSelfGradingGuard() {
        UUID workspaceId = UUID.randomUUID();
        UUID itemId = UUID.randomUUID();
        UUID studentId = UUID.randomUUID();
        Workspace ws = Workspace.builder().id(workspaceId).status("ACTIVE").build();
        CourseDefinition course = CourseDefinition.builder().id(UUID.randomUUID()).workspace(ws).build();
        CourseModule module = CourseModule.builder().id(UUID.randomUUID()).course(course).build();
        CourseItem essayItem = CourseItem.builder()
                .id(itemId).module(module).itemType("ESSAY").title("Essay 1").build();

        when(access.requireCurrentActiveUser()).thenReturn(User.builder().id(studentId).build());
        when(workspaces.findById(workspaceId)).thenReturn(Optional.of(ws));
        when(courseItems.findById(itemId)).thenReturn(Optional.of(essayItem));
        when(jdbc.query(contains("SELECT status FROM course_item_submissions"), any(RowMapper.class),
                eq(workspaceId), eq(itemId), eq(studentId))).thenReturn(List.of("GRADED"));

        var gradedEx = assertThrows(BusinessException.class,
                () -> service.submitEssay(workspaceId, itemId, new SubmitEssayRequest("Overwrite attempt")));
        assertEquals(ErrorCode.CONFLICT, gradedEx.getErrorCode());
        assertEquals("ESSAY_ALREADY_GRADED", gradedEx.getStableCode());

        UUID subId = UUID.randomUUID();
        assertEquals(ErrorCode.BAD_REQUEST, assertThrows(BusinessException.class,
                () -> service.gradeEssay(workspaceId, subId, new GradeEssayRequest(new BigDecimal("105"), "Bad", "GRADED"))).getErrorCode());

        when(jdbc.query(contains("SELECT student_id FROM course_item_submissions"), any(RowMapper.class),
                eq(subId), eq(workspaceId))).thenReturn(List.of(studentId));
        var selfEx = assertThrows(BusinessException.class,
                () -> service.gradeEssay(workspaceId, subId, new GradeEssayRequest(new BigDecimal("85"), "Self", "GRADED")));
        assertEquals(ErrorCode.FORBIDDEN, selfEx.getErrorCode());
        assertEquals("REVIEW_SELF_GRADING_FORBIDDEN", selfEx.getStableCode());

        UUID otherStudentId = UUID.randomUUID();
        when(jdbc.query(contains("SELECT student_id FROM course_item_submissions"), any(RowMapper.class),
                eq(subId), eq(workspaceId))).thenReturn(List.of(otherStudentId));
        var returnedEx = assertThrows(BusinessException.class,
                () -> service.gradeEssay(workspaceId, subId, new GradeEssayRequest(new BigDecimal("50"), "   ", "RETURNED")));
        assertEquals(ErrorCode.BAD_REQUEST, returnedEx.getErrorCode());
        assertEquals("ESSAY_FEEDBACK_REQUIRED", returnedEx.getStableCode());
        assertTrue(returnedEx.getFieldErrors().containsKey("feedback"));
    }

    @Test
    @SuppressWarnings("unchecked")
    void returnsEssayWithoutScoreBlocksOverwriteOfGradedAndRejectsArchivedWorkspace() {
        UUID workspaceId = UUID.randomUUID();
        UUID submissionId = UUID.randomUUID();
        UUID lecturerId = UUID.randomUUID();
        when(access.requireCurrentActiveUser()).thenReturn(User.builder().id(lecturerId).build());
        when(jdbc.query(contains("SELECT student_id FROM course_item_submissions"), any(RowMapper.class),
                eq(submissionId), eq(workspaceId))).thenReturn(List.of(UUID.randomUUID()));
        when(jdbc.query(contains("SELECT status FROM course_item_submissions WHERE id"), any(RowMapper.class),
                eq(submissionId), eq(workspaceId))).thenReturn(List.of("SUBMITTED"));
        when(jdbc.update(contains("UPDATE course_item_submissions"), isNull(), eq("Please add Saga details"),
                eq("RETURNED"), eq(lecturerId), any(), eq(submissionId), eq(workspaceId))).thenReturn(1);
        EssaySubmissionView returnedView = new EssaySubmissionView(
                submissionId, workspaceId, UUID.randomUUID(), "Essay 1",
                UUID.randomUUID(), "Triet", "sv@mavis.edu.vn", "Answer",
                "RETURNED", null, "Please add Saga details", lecturerId,
                OffsetDateTime.now(), OffsetDateTime.now());
        when(jdbc.query(contains("FROM course_item_submissions s"), any(RowMapper.class),
                eq(submissionId), eq(workspaceId))).thenReturn(List.of(returnedView));

        var result = service.gradeEssay(workspaceId, submissionId,
                new GradeEssayRequest(null, "Please add Saga details", "RETURNED"));
        assertEquals("RETURNED", result.status());
        assertNull(result.score());

        when(jdbc.query(contains("SELECT status FROM course_item_submissions WHERE id"), any(RowMapper.class),
                eq(submissionId), eq(workspaceId))).thenReturn(List.of("GRADED"));
        var lockedEx = assertThrows(BusinessException.class,
                () -> service.gradeEssay(workspaceId, submissionId, new GradeEssayRequest(new BigDecimal("90"), "Late", "GRADED")));
        assertEquals(ErrorCode.CONFLICT, lockedEx.getErrorCode());
        assertEquals("ESSAY_ALREADY_GRADED", lockedEx.getStableCode());

        when(workspaces.findById(workspaceId)).thenReturn(Optional.of(Workspace.builder().id(workspaceId).status("ARCHIVED").build()));
        var archivedEx = assertThrows(BusinessException.class,
                () -> service.gradeEssay(workspaceId, submissionId, new GradeEssayRequest(new BigDecimal("90"), "Note", "GRADED")));
        assertEquals(ErrorCode.CONFLICT, archivedEx.getErrorCode());
        assertEquals("WORKSPACE_ARCHIVED", archivedEx.getStableCode());
    }
}
