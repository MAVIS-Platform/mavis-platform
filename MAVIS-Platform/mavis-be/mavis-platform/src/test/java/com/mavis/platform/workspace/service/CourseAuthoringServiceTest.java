package com.mavis.platform.workspace.service;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.JsonNodeFactory;
import org.springframework.jdbc.core.JdbcTemplate;
import com.mavis.common.entity.CourseDefinition;
import com.mavis.common.entity.CourseModule;
import com.mavis.common.entity.CourseItem;
import com.mavis.common.entity.CourseVersion;
import com.mavis.common.entity.User;
import com.mavis.common.entity.Workspace;
import com.mavis.common.exception.BusinessException;
import com.mavis.common.repository.AssignmentRepository;
import com.mavis.common.repository.CourseDefinitionRepository;
import com.mavis.common.repository.CourseItemRepository;
import com.mavis.common.repository.CourseModuleRepository;
import com.mavis.common.repository.CourseVersionRepository;
import com.mavis.common.repository.UserRepository;
import com.mavis.common.repository.WorkspaceRepository;
import com.mavis.common.security.AccessPolicyService;
import com.mavis.common.utils.SecurityUtils;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.MockedStatic;

import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

class CourseAuthoringServiceTest {
    private final UUID workspaceId = UUID.randomUUID();
    private final UUID lecturerId = UUID.randomUUID();
    private final UUID moduleId = UUID.randomUUID();
    private final AccessPolicyService access = mock(AccessPolicyService.class);
    private final WorkspaceRepository workspaces = mock(WorkspaceRepository.class);
    private final CourseDefinitionRepository courses = mock(CourseDefinitionRepository.class);
    private final CourseModuleRepository modules = mock(CourseModuleRepository.class);
    private final CourseItemRepository items = mock(CourseItemRepository.class);
    private final CourseVersionRepository versions = mock(CourseVersionRepository.class);
    private final UserRepository users = mock(UserRepository.class);
    private final AssignmentRepository assignments = mock(AssignmentRepository.class);
    private final JdbcTemplate jdbc = mock(JdbcTemplate.class);
    private final ObjectMapper mapper = new ObjectMapper();
    private final CourseAuthoringService service = new CourseAuthoringService(
            access, workspaces, courses, modules, items, versions, users, mapper, assignments, jdbc);
    private Workspace workspace;
    private CourseDefinition course;
    private CourseModule module;

    @BeforeEach
    void setup() {
        workspace = Workspace.builder().id(workspaceId).name("Architecture").courseMode(false).build();
        course = CourseDefinition.builder().id(UUID.randomUUID()).workspace(workspace).title("Microservices")
                .status("DRAFT").draftRevision(2).publishedVersion(0).build();
        module = CourseModule.builder().id(moduleId).course(course).title("Fundamentals").position(1).build();
        when(workspaces.findLockedById(workspaceId)).thenReturn(Optional.of(workspace));
        when(courses.findByWorkspaceId(workspaceId)).thenReturn(Optional.of(course));
        when(courses.findLockedByWorkspaceId(workspaceId)).thenReturn(Optional.of(course));
        when(modules.findByCourseIdOrderByPositionAsc(course.getId())).thenReturn(List.of(module));
        when(modules.findById(moduleId)).thenReturn(Optional.of(module));
        when(items.findByModuleIdOrderByPositionAsc(moduleId)).thenReturn(List.of(
                CourseItem.builder().id(UUID.randomUUID()).module(module).itemType("THEORY").title("Boundaries")
                        .position(1).content(JsonNodeFactory.instance.objectNode().put("body", "text")).required(true).build()));
        when(assignments.existsByIdAndWorkspaceId(any(), eq(workspaceId))).thenReturn(true);
        when(users.findById(lecturerId)).thenReturn(Optional.of(User.builder().id(lecturerId).build()));
        when(access.requireCurrentActiveUser()).thenReturn(User.builder().id(lecturerId).build());
    }

    @Test
    void savingDraftCreatesCourseAndEnablesCourseMode() {
        when(courses.findByWorkspaceId(workspaceId)).thenReturn(Optional.empty());
        when(courses.save(any(CourseDefinition.class))).thenAnswer(invocation -> {
            CourseDefinition saved = invocation.getArgument(0);
            saved.setId(UUID.randomUUID());
            return saved;
        });
        var result = service.saveDraft(workspaceId, new CourseAuthoringService.CourseRequest("  Java Course ", "Description"));
        assertEquals("Java Course", result.title());
        assertTrue(workspace.isCourseMode());
        assertEquals(1, result.draftRevision());
    }

    @Test
    void startingDraftReopensLegacyArchivedCourse() {
        course.setStatus("ARCHIVED");

        var result = service.startDraft(workspaceId);

        assertEquals("DRAFT", result.status());
        assertEquals(3, result.draftRevision());
        verify(courses).save(course);
    }

    @Test
    void addModuleDerivesPrerequisiteFromThePreviousModule() {
        when(modules.save(any(CourseModule.class))).thenAnswer(invocation -> {
            CourseModule saved = invocation.getArgument(0);
            if (saved.getId() == null) saved.setId(UUID.randomUUID());
            return saved;
        });

        service.addModule(workspaceId,
                new CourseAuthoringService.ModuleRequest("Advanced", null, UUID.randomUUID()));

        verify(modules).saveAndFlush(argThat(saved ->
                "Advanced".equals(saved.getTitle()) && moduleId.equals(saved.getPrerequisiteModuleId())));
    }

    @Test
    void itemMustReferenceLabInSameWorkspace() {
        UUID foreignAssignment = UUID.randomUUID();
        when(assignments.existsByIdAndWorkspaceId(foreignAssignment, workspaceId)).thenReturn(false);
        var request = new CourseAuthoringService.ItemRequest("RUNTIME_LAB", "Runtime", null,
                foreignAssignment, JsonNodeFactory.instance.objectNode(), true);
        assertThrows(BusinessException.class, () -> service.addItem(workspaceId, moduleId, request));
        verify(items, never()).save(any());
    }

    @Test
    void standaloneQuizCanBePublishedWithoutLabAssignment() {
        var question = JsonNodeFactory.instance.objectNode();
        question.put("prompt", "Which boundary owns the data?");
        question.set("options", JsonNodeFactory.instance.arrayNode().add("Service A").add("Service B"));
        question.put("correctOption", 0);
        var questions = JsonNodeFactory.instance.arrayNode().add(question);
        CourseItem quiz = CourseItem.builder().id(UUID.randomUUID()).module(module).itemType("QUIZ")
                .title("Boundary Quiz").position(1)
                .content(JsonNodeFactory.instance.objectNode().set("questions", questions)).required(true).build();
        when(items.findByModuleIdOrderByPositionAsc(moduleId)).thenReturn(List.of(quiz));
        when(versions.save(any())).thenAnswer(invocation -> invocation.getArgument(0));

        try (MockedStatic<SecurityUtils> security = mockStatic(SecurityUtils.class)) {
            security.when(SecurityUtils::getCurrentUserId).thenReturn(lecturerId);
            var published = service.publish(workspaceId);
            assertEquals(1, published.version());
        }
    }

    @Test
    void publishWritesImmutableVersionWithSha256Digest() {
        when(items.findByModuleIdOrderByPositionAsc(moduleId)).thenReturn(List.of(
                CourseItem.builder().id(UUID.randomUUID()).module(module).itemType("THEORY").title("Boundaries")
                        .position(1).content(JsonNodeFactory.instance.objectNode().put("body", "text")).required(true).build()));
        when(versions.save(any())).thenAnswer(invocation -> invocation.getArgument(0));
        try (MockedStatic<SecurityUtils> security = mockStatic(SecurityUtils.class)) {
            security.when(SecurityUtils::getCurrentUserId).thenReturn(lecturerId);
            var published = service.publish(workspaceId);
            assertEquals(1, published.version());
            assertTrue(published.snapshotDigest().matches("sha256:[a-f0-9]{64}"));
            assertEquals("PUBLISHED", course.getStatus());
            assertEquals(1, course.getPublishedVersion());
            verify(versions).save(argThat(version -> version.getSnapshot().has("modules")
                    && version.getSnapshotDigest().equals(published.snapshotDigest())));
        }
    }

    @Test
    void essayNeedsPromptAndRubricBeforePublication() {
        CourseItem essay = CourseItem.builder().id(UUID.randomUUID()).module(module).itemType("ESSAY").title("Explain tradeoffs")
                .position(1).content(JsonNodeFactory.instance.objectNode().put("prompt", "Explain the design")).required(true).build();
        when(items.findByModuleIdOrderByPositionAsc(moduleId)).thenReturn(List.of(essay));
        try (MockedStatic<SecurityUtils> security = mockStatic(SecurityUtils.class)) {
            security.when(SecurityUtils::getCurrentUserId).thenReturn(lecturerId);
            assertThrows(BusinessException.class, () -> service.publish(workspaceId));
        }
        verify(versions, never()).save(any());
    }

    @Test
    void runtimeItemRequiresRuntimeTraceLab() {
        UUID assignmentId = UUID.randomUUID();
        when(assignments.existsByIdAndWorkspaceId(assignmentId, workspaceId)).thenReturn(true);
        when(assignments.findWithDetailsById(assignmentId)).thenReturn(Optional.empty());
        when(items.findByModuleIdOrderByPositionAsc(moduleId)).thenReturn(List.of(
                CourseItem.builder().id(UUID.randomUUID()).module(module).itemType("RUNTIME_LAB").title("Runtime")
                        .position(1).assignmentId(assignmentId).content(JsonNodeFactory.instance.objectNode()).required(true).build()));
        try (MockedStatic<SecurityUtils> security = mockStatic(SecurityUtils.class)) {
            security.when(SecurityUtils::getCurrentUserId).thenReturn(lecturerId);
            assertThrows(BusinessException.class, () -> service.publish(workspaceId));
        }
        verify(versions, never()).save(any());
    }

    @Test
    void publishingExactSameContentTwiceIsRejected() {
        when(versions.existsByCourseIdAndSnapshotDigest(eq(course.getId()), anyString())).thenReturn(true);
        try (MockedStatic<SecurityUtils> security = mockStatic(SecurityUtils.class)) {
            security.when(SecurityUtils::getCurrentUserId).thenReturn(lecturerId);
            assertThrows(BusinessException.class, () -> service.publish(workspaceId));
        }
        verify(versions, never()).save(any());
    }

    @Test
    void addingModuleToPublishedCourseAutomaticallyOpensTheNextDraftRevision() {
        course.setStatus("PUBLISHED");
        service.addModule(workspaceId, new CourseAuthoringService.ModuleRequest("New", null, null));
        assertEquals("DRAFT", course.getStatus());
        verify(courses).save(course);
    }

    @Test
    void updateModuleWritesEditableFieldsAndBumpsDraft() {
        var result = service.updateModule(workspaceId, moduleId,
                new CourseAuthoringService.ModuleRequest("  Advanced  ", "Deep dive", null));

        assertEquals("Advanced", module.getTitle());
        assertEquals("Deep dive", module.getDescription());
        assertEquals(3, course.getDraftRevision());
        assertTrue(result.modules().stream().anyMatch(view -> view.id().equals(moduleId)
                && view.title().equals("Advanced")));
        verify(modules).save(module);
    }

    @Test
    void updateItemReplacesTheoryBodyAndKeepsModuleScope() {
        CourseItem item = CourseItem.builder().id(UUID.randomUUID()).module(module).itemType("THEORY")
                .title("Old").position(1).content(JsonNodeFactory.instance.objectNode().put("body", "old"))
                .required(true).build();
        when(items.findById(item.getId())).thenReturn(Optional.of(item));

        service.updateItem(workspaceId, moduleId, item.getId(), new CourseAuthoringService.ItemRequest(
                "THEORY", " New title ", "Description", null,
                JsonNodeFactory.instance.objectNode().put("body", "new body"), false));

        assertEquals("New title", item.getTitle());
        assertEquals("new body", item.getContent().path("body").asText());
        assertFalse(item.isRequired());
        verify(items).save(item);
    }

    @Test
    void moveItemSwapsPositionsThroughTemporarySlots() {
        CourseItem first = CourseItem.builder().id(UUID.randomUUID()).module(module).itemType("THEORY")
                .title("First").position(1).content(JsonNodeFactory.instance.objectNode()).required(true).build();
        CourseItem second = CourseItem.builder().id(UUID.randomUUID()).module(module).itemType("THEORY")
                .title("Second").position(2).content(JsonNodeFactory.instance.objectNode()).required(true).build();
        when(items.findByModuleIdOrderByPositionAsc(moduleId)).thenReturn(new java.util.ArrayList<>(List.of(first, second)));
        when(items.saveAndFlush(any(CourseItem.class))).thenAnswer(invocation -> {
            CourseItem saved = invocation.getArgument(0);
            assertTrue(saved.getPosition() > 0, "Course item position must stay strictly positive");
            return saved;
        });

        service.moveItem(workspaceId, moduleId, first.getId(), "DOWN");

        assertEquals(2, first.getPosition());
        assertEquals(1, second.getPosition());
        verify(items, times(2)).saveAndFlush(first);
        verify(items).saveAndFlush(second);
    }

    @Test
    void moveModuleUsesStrictlyPositiveTemporaryPositions() {
        CourseModule second = CourseModule.builder().id(UUID.randomUUID()).course(course).title("Second")
                .position(2).build();
        when(modules.findByCourseIdOrderByPositionAsc(course.getId()))
                .thenReturn(new java.util.ArrayList<>(List.of(module, second)))
                .thenReturn(new java.util.ArrayList<>(List.of(second, module)));
        when(modules.saveAndFlush(any(CourseModule.class))).thenAnswer(invocation -> {
            CourseModule saved = invocation.getArgument(0);
            assertTrue(saved.getPosition() > 0, "Course module position must stay strictly positive");
            return saved;
        });

        service.moveModule(workspaceId, moduleId, "DOWN");

        assertEquals(2, module.getPosition());
        assertEquals(1, second.getPosition());
    }

    @Test
    void deleteItemFlushesAndRenumbersRemainingItems() {
        CourseItem first = CourseItem.builder().id(UUID.randomUUID()).module(module).itemType("THEORY")
                .title("First").position(1).content(JsonNodeFactory.instance.objectNode()).required(true).build();
        CourseItem second = CourseItem.builder().id(UUID.randomUUID()).module(module).itemType("THEORY")
                .title("Second").position(2).content(JsonNodeFactory.instance.objectNode()).required(true).build();
        CourseItem third = CourseItem.builder().id(UUID.randomUUID()).module(module).itemType("THEORY")
                .title("Third").position(3).content(JsonNodeFactory.instance.objectNode()).required(true).build();
        when(items.findById(second.getId())).thenReturn(Optional.of(second));
        when(items.findByModuleIdOrderByPositionAsc(moduleId))
                .thenReturn(new java.util.ArrayList<>(List.of(first, third)));

        service.deleteItem(workspaceId, moduleId, second.getId());

        verify(items).delete(second);
        verify(items).flush();
        assertEquals(1, first.getPosition());
        assertEquals(2, third.getPosition());
        verify(items).saveAndFlush(third);
    }

    @Test
    void moveModuleRebuildsPrerequisitesForTheNewOrder() {
        CourseModule second = CourseModule.builder().id(UUID.randomUUID()).course(course).title("Advanced")
                .position(2).prerequisiteModuleId(moduleId).build();
        when(modules.findByCourseIdOrderByPositionAsc(course.getId()))
                .thenReturn(new java.util.ArrayList<>(List.of(module, second)))
                .thenReturn(new java.util.ArrayList<>(List.of(second, module)));
        when(modules.saveAndFlush(any(CourseModule.class))).thenAnswer(invocation -> invocation.getArgument(0));

        service.moveModule(workspaceId, second.getId(), "UP");

        assertNull(second.getPrerequisiteModuleId());
        assertEquals(second.getId(), module.getPrerequisiteModuleId());
    }

    @Test
    void updatingPublishedCourseItemAutomaticallyOpensTheNextDraftRevision() {
        course.setStatus("PUBLISHED");
        CourseItem item = CourseItem.builder().id(UUID.randomUUID()).module(module).itemType("THEORY")
                .title("Old").position(1).content(JsonNodeFactory.instance.objectNode()).required(true).build();
        when(items.findById(item.getId())).thenReturn(Optional.of(item));

        service.updateItem(workspaceId, moduleId, item.getId(),
                new CourseAuthoringService.ItemRequest("THEORY", "New", null, null,
                        JsonNodeFactory.instance.objectNode().put("body", "new"), true));
        assertEquals("DRAFT", course.getStatus());
        verify(items).save(item);
    }

    @Test
    void deleteModuleClearsPrerequisitesDeletesItemsAndResequencesPositions() {
        CourseModule second = CourseModule.builder().id(UUID.randomUUID()).course(course).title("Second")
                .position(2).prerequisiteModuleId(moduleId).build();
        CourseItem item = CourseItem.builder().id(UUID.randomUUID()).module(module).itemType("THEORY")
                .title("Item").position(1).content(JsonNodeFactory.instance.objectNode()).required(true).build();
        when(modules.findByCourseIdOrderByPositionAsc(course.getId()))
                .thenReturn(new java.util.ArrayList<>(List.of(module, second)))
                .thenReturn(new java.util.ArrayList<>(List.of(second)));
        when(items.findByModuleIdOrderByPositionAsc(moduleId)).thenReturn(List.of(item));
        when(modules.saveAndFlush(any(CourseModule.class))).thenAnswer(invocation -> {
            CourseModule saved = invocation.getArgument(0);
            assertTrue(saved.getPosition() > 0, "Course module position must stay strictly positive");
            org.junit.jupiter.api.Assertions.assertNotEquals(
                    moduleId,
                    saved.getPrerequisiteModuleId(),
                    "Deleted module prerequisite must be cleared before flushing"
            );
            return saved;
        });

        service.deleteModule(workspaceId, moduleId);

        assertNull(second.getPrerequisiteModuleId());
        org.mockito.InOrder inOrder = org.mockito.Mockito.inOrder(modules);
        inOrder.verify(modules).saveAndFlush(second);
        inOrder.verify(modules).delete(module);
        verify(items).deleteAll(List.of(item));
        assertEquals(1, second.getPosition());
    }

    @Test
    void publishedForLearnerPreservesInlineQuizQuestionsWhileStrippingLinkedQuizContent() {
        course.setPublishedVersion(1);
        var inlineQuestion = JsonNodeFactory.instance.objectNode()
                .put("prompt", "Which service runs .NET 8?")
                .put("correctOption", 0);
        inlineQuestion.set("options", JsonNodeFactory.instance.arrayNode().add("payment-service").add("order-service"));
        var inlineQuizItem = JsonNodeFactory.instance.objectNode()
                .put("id", UUID.randomUUID().toString())
                .put("type", "QUIZ")
                .put("title", "Readiness Check");
        inlineQuizItem.putNull("assignmentId");
        inlineQuizItem.set("content", JsonNodeFactory.instance.objectNode()
                .set("questions", JsonNodeFactory.instance.arrayNode().add(inlineQuestion)));

        var linkedQuizItem = JsonNodeFactory.instance.objectNode()
                .put("id", UUID.randomUUID().toString())
                .put("type", "QUIZ")
                .put("title", "Lab Quiz")
                .put("assignmentId", UUID.randomUUID().toString());
        linkedQuizItem.set("content", JsonNodeFactory.instance.objectNode().put("secret", "hidden"));

        var mod = JsonNodeFactory.instance.objectNode().put("id", moduleId.toString());
        mod.set("items", JsonNodeFactory.instance.arrayNode().add(inlineQuizItem).add(linkedQuizItem));
        var snapshot = JsonNodeFactory.instance.objectNode();
        snapshot.set("modules", JsonNodeFactory.instance.arrayNode().add(mod));

        CourseVersion version = CourseVersion.builder().course(course).version(1).draftRevision(1)
                .snapshot(snapshot).snapshotDigest("sha256:abc").build();
        when(versions.findByCourseIdAndVersion(course.getId(), 1)).thenReturn(Optional.of(version));

        var view = service.publishedForLearner(workspaceId);
        var itemsNode = view.snapshot().path("modules").get(0).path("items");
        assertEquals(1, itemsNode.get(0).path("content").path("questions").size());
        var learnerQuestion = itemsNode.get(0).path("content").path("questions").get(0);
        assertEquals("Which service runs .NET 8?", learnerQuestion.path("prompt").asText());
        assertFalse(learnerQuestion.has("correctOption"), "Learner published snapshot must redact inline quiz answers");
        assertFalse(learnerQuestion.has("explanation"), "Learner published snapshot must redact inline quiz explanations");
        assertEquals(0, itemsNode.get(1).path("content").size());

        // Server-side grading validates against immutable published snapshot
        UUID inlineItemId = UUID.fromString(inlineQuizItem.path("id").asText());
        var passed = service.checkInlineQuiz(workspaceId, inlineItemId, List.of(List.of(0)));
        assertEquals(1, passed.correctCount());
        assertEquals(1, passed.totalQuestions());
        assertEquals("PASSED", passed.status());
        assertTrue(passed.questionResults().get(0).correct());

        var failed = service.checkInlineQuiz(workspaceId, inlineItemId, List.of(List.of(1)));
        assertEquals(0, failed.correctCount());
        assertEquals("NEEDS_RETRY", failed.status());
        assertFalse(failed.questionResults().get(0).correct());
    }

    @Test
    void multiChoiceStandaloneQuizPublishesAndHonorsConfiguredPassPercent() {
        var q1 = JsonNodeFactory.instance.objectNode()
                .put("prompt", "Select gateway & discovery")
                .put("type", "MULTI_CHOICE");
        q1.set("options", JsonNodeFactory.instance.arrayNode().add("api-gateway").add("eureka").add("redis"));
        q1.set("correctOptions", JsonNodeFactory.instance.arrayNode().add(0).add(1));

        var q2 = JsonNodeFactory.instance.objectNode()
                .put("prompt", "Select order store")
                .put("correctOption", 0);
        q2.set("options", JsonNodeFactory.instance.arrayNode().add("postgres").add("smtp"));

        var content = JsonNodeFactory.instance.objectNode();
        content.put("passPercent", 80);
        content.set("questions", JsonNodeFactory.instance.arrayNode().add(q1).add(q2));

        UUID itemId = UUID.randomUUID();
        CourseItem quiz = CourseItem.builder().id(itemId).module(module).itemType("QUIZ")
                .title("Multi Choice Quiz").position(1).content(content).required(true).build();
        when(items.findByModuleIdOrderByPositionAsc(moduleId)).thenReturn(List.of(quiz));
        when(versions.save(any())).thenAnswer(invocation -> invocation.getArgument(0));

        CourseAuthoringService.PublishedView published;
        try (MockedStatic<SecurityUtils> security = mockStatic(SecurityUtils.class)) {
            security.when(SecurityUtils::getCurrentUserId).thenReturn(lecturerId);
            published = service.publish(workspaceId);
            assertEquals(1, published.version());
        }

        CourseVersion version = CourseVersion.builder().course(course).version(1).draftRevision(1)
                .snapshot(published.snapshot()).snapshotDigest(published.snapshotDigest()).build();
        when(versions.findByCourseIdAndVersion(course.getId(), 1)).thenReturn(Optional.of(version));

        // 1/2 (50%) must be NEEDS_RETRY against passPercent=80, 2/2 (100%) must PASS
        var half = service.checkInlineQuiz(workspaceId, itemId, List.of(List.of(0, 1), List.of(1)));
        assertEquals(1, half.correctCount());
        assertEquals("NEEDS_RETRY", half.status());

        var full = service.checkInlineQuiz(workspaceId, itemId, List.of(List.of(0, 1), List.of(0)));
        assertEquals(2, full.correctCount());
        assertEquals("PASSED", full.status());
    }

    @Test
    void checkInlineQuizRejectsStudentWhenWorkspaceIsInactive() {
        User student = User.builder().id(UUID.randomUUID())
                .role(com.mavis.common.entity.Role.builder().code("STUDENT").build()).status("ACTIVE").build();
        Workspace inactive = Workspace.builder().id(workspaceId).status("INACTIVE").courseMode(true).build();
        when(access.requireCurrentActiveUser()).thenReturn(student);
        when(workspaces.findById(workspaceId)).thenReturn(Optional.of(inactive));

        BusinessException ex = assertThrows(BusinessException.class,
                () -> service.checkInlineQuiz(workspaceId, UUID.randomUUID(), List.of(List.of(0))));
        assertEquals(com.mavis.common.exception.ErrorCode.FORBIDDEN, ex.getErrorCode());
        assertEquals("WORKSPACE_INACTIVE", ex.getStableCode());
    }

    @Test
    void staticDiagramItemPublishesWithReferenceModelWithoutAssignmentAndRejectsMissingBoth() {
        UUID modelId = UUID.randomUUID();
        when(items.findByModuleIdOrderByPositionAsc(moduleId)).thenReturn(List.of(
                CourseItem.builder().id(UUID.randomUUID()).module(module).itemType("STATIC_LAB")
                        .title("Sơ đồ C1-C3").position(1)
                        .content(JsonNodeFactory.instance.objectNode().put("referenceModelId", modelId.toString()))
                        .required(true).build()));
        when(versions.save(any())).thenAnswer(invocation -> invocation.getArgument(0));
        try (MockedStatic<SecurityUtils> security = mockStatic(SecurityUtils.class)) {
            security.when(SecurityUtils::getCurrentUserId).thenReturn(lecturerId);
            var published = service.publish(workspaceId);
            assertEquals(1, published.version());
        }

        when(items.findByModuleIdOrderByPositionAsc(moduleId)).thenReturn(List.of(
                CourseItem.builder().id(UUID.randomUUID()).module(module).itemType("STATIC_LAB")
                        .title("Sơ đồ thiếu nguồn").position(1)
                        .content(JsonNodeFactory.instance.objectNode())
                        .required(true).build()));
        course.setStatus("DRAFT");
        assertThrows(BusinessException.class, () -> service.publish(workspaceId));
    }

    @Test
    void checkInlineQuizPassesAtExactSeventyPercentAndRejectsStaleVersion() {
        UUID itemId = UUID.randomUUID();
        var content = JsonNodeFactory.instance.objectNode().put("passPercent", 70);
        var qArr = content.putArray("questions");
        for (int i = 0; i < 10; i++) {
            var q = qArr.addObject().put("id", "q" + (i + 1)).put("prompt", "Q" + i).put("type", "SINGLE_CHOICE").put("correctOption", 0);
            q.putArray("options").add("A").add("B");
        }
        when(items.findByModuleIdOrderByPositionAsc(moduleId)).thenReturn(List.of(
                CourseItem.builder().id(itemId).module(module).itemType("QUIZ").title("Inline 70 Quiz").position(1).content(content).required(true).build()));
        when(versions.save(any())).thenAnswer(invocation -> invocation.getArgument(0));
        CourseAuthoringService.PublishedView published;
        try (MockedStatic<SecurityUtils> security = mockStatic(SecurityUtils.class)) {
            security.when(SecurityUtils::getCurrentUserId).thenReturn(lecturerId);
            published = service.publish(workspaceId);
        }
        CourseVersion version = CourseVersion.builder().course(course).version(published.version()).draftRevision(1)
                .snapshot(published.snapshot()).snapshotDigest(published.snapshotDigest()).build();
        when(versions.findByCourseIdAndVersion(course.getId(), published.version())).thenReturn(Optional.of(version));

        List<List<Integer>> sevenOfTen = new java.util.ArrayList<>();
        for (int i = 0; i < 10; i++) {
            sevenOfTen.add(List.of(i < 7 ? 0 : 1));
        }
        var exactSeventy = service.checkInlineQuiz(workspaceId, itemId, sevenOfTen, published.version());
        assertEquals(7, exactSeventy.correctCount());
        assertEquals("PASSED", exactSeventy.status());

        BusinessException stale = assertThrows(BusinessException.class,
                () -> service.checkInlineQuiz(workspaceId, itemId, sevenOfTen, published.version() + 9));
        assertEquals(com.mavis.common.exception.ErrorCode.CONFLICT, stale.getErrorCode());
        assertEquals("QUIZ_STALE_VERSION", stale.getStableCode());
    }

    @Test
    void publishAggregatesAllModuleAndItemErrorsIntoChecklist() {
        CourseModule secondModule = CourseModule.builder().id(UUID.randomUUID()).course(course)
                .title("Second Module").position(2).build();
        when(modules.findByCourseIdOrderByPositionAsc(course.getId())).thenReturn(List.of(module, secondModule));
        when(items.findByModuleIdOrderByPositionAsc(moduleId)).thenReturn(List.of(
                CourseItem.builder().id(UUID.randomUUID()).module(module).itemType("ESSAY")
                        .title("Broken Essay").position(1)
                        .content(JsonNodeFactory.instance.objectNode().put("prompt", "Explain")).required(true).build()));
        when(items.findByModuleIdOrderByPositionAsc(secondModule.getId())).thenReturn(List.of());

        BusinessException failed = assertThrows(BusinessException.class, () -> service.publish(workspaceId));
        assertEquals(com.mavis.common.exception.ErrorCode.UNPROCESSABLE_ENTITY, failed.getErrorCode());
        assertEquals("COURSE_PUBLISH_CHECKLIST_FAILED", failed.getStableCode());
        @SuppressWarnings("unchecked")
        List<Map<String, Object>> checklist = (List<Map<String, Object>>) failed.getDetails().get("checklist");
        assertNotNull(checklist);
        assertEquals(2, checklist.size());
        assertEquals("COURSE_ESSAY_INVALID", checklist.get(0).get("code"));
        assertEquals("COURSE_MODULE_EMPTY", checklist.get(1).get("code"));
        verify(versions, never()).save(any());
    }

    @Test
    void saveDraftOnPublishedCourseReopensDraftAndArchivedBlocksEditsWithWorkspaceArchived() {
        course.setStatus("PUBLISHED");
        when(courses.save(any(CourseDefinition.class))).thenAnswer(invocation -> invocation.getArgument(0));
        var updated = service.saveDraft(workspaceId, new CourseAuthoringService.CourseRequest("Updated Title", "Desc"));
        assertEquals("DRAFT", updated.status());
        assertEquals(3, updated.draftRevision());

        workspace.setStatus("ARCHIVED");
        course.setStatus("ARCHIVED");
        var draftEx = assertThrows(BusinessException.class,
                () -> service.saveDraft(workspaceId, new CourseAuthoringService.CourseRequest("Updated Title", "Desc")));
        assertEquals(com.mavis.common.exception.ErrorCode.CONFLICT, draftEx.getErrorCode());
        assertEquals("WORKSPACE_ARCHIVED", draftEx.getStableCode());

        var modEx = assertThrows(BusinessException.class,
                () -> service.addModule(workspaceId, new CourseAuthoringService.ModuleRequest("M2", null, null)));
        assertEquals("WORKSPACE_ARCHIVED", modEx.getStableCode());

        when(courses.findByWorkspaceId(workspaceId)).thenReturn(Optional.empty());
        var getEx = assertThrows(BusinessException.class, () -> service.get(workspaceId));
        assertEquals("WORKSPACE_ARCHIVED", getEx.getStableCode());
        verify(courses, times(1)).save(course);
    }

    @Test
    void publishRejectsInlineQuizWithBlankOption() {
        var q = JsonNodeFactory.instance.objectNode().put("prompt", "Q1").put("correctOption", 0);
        q.set("options", JsonNodeFactory.instance.arrayNode().add("Valid").add("   "));
        CourseItem quiz = CourseItem.builder().id(UUID.randomUUID()).module(module).itemType("QUIZ")
                .title("Blank option quiz").position(1)
                .content(JsonNodeFactory.instance.objectNode().set("questions", JsonNodeFactory.instance.arrayNode().add(q)))
                .required(true).build();
        when(items.findByModuleIdOrderByPositionAsc(moduleId)).thenReturn(List.of(quiz));

        BusinessException failed = assertThrows(BusinessException.class, () -> service.publish(workspaceId));
        @SuppressWarnings("unchecked")
        List<Map<String, Object>> checklist = (List<Map<String, Object>>) failed.getDetails().get("checklist");
        assertNotNull(checklist);
        assertEquals("COURSE_QUIZ_INVALID", checklist.get(0).get("code"));
        verify(versions, never()).save(any());
    }
}
