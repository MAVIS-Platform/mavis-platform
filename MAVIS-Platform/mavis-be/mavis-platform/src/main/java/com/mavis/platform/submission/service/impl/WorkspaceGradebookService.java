package com.mavis.platform.submission.service.impl;

import com.fasterxml.jackson.databind.JsonNode;
import com.mavis.common.entity.Assignment;
import com.mavis.common.entity.CourseDefinition;
import com.mavis.common.entity.CourseVersion;
import com.mavis.common.entity.SubmissionReview;
import com.mavis.common.entity.SubmissionSnapshot;
import com.mavis.common.entity.User;
import com.mavis.common.entity.Workspace;
import com.mavis.common.entity.WorkspaceMember;
import com.mavis.common.exception.BusinessException;
import com.mavis.common.exception.ErrorCode;
import com.mavis.common.repository.AssignmentRepository;
import com.mavis.common.repository.CourseDefinitionRepository;
import com.mavis.common.repository.CourseVersionRepository;
import com.mavis.common.repository.SubmissionReviewRepository;
import com.mavis.common.repository.SubmissionSnapshotRepository;
import com.mavis.common.repository.WorkspaceMemberRepository;
import com.mavis.common.repository.WorkspaceRepository;
import com.mavis.common.security.AccessPolicyService;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.OffsetDateTime;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;

@Service
@Transactional(readOnly = true)
public class WorkspaceGradebookService {

    private static final Logger log = LoggerFactory.getLogger(WorkspaceGradebookService.class);

    public record GradebookLabColumnDTO(
            UUID assignmentId,
            String title,
            Integer sequenceOrder,
            boolean published,
            Integer quizPassScore) {}

    public record GradebookInlineQuizColumnDTO(
            UUID itemId,
            String title,
            String moduleTitle,
            Integer passPercent) {}

    public record GradebookCellDTO(
            UUID assignmentId,
            Integer quizBestScore,
            boolean quizPassed,
            UUID submissionId,
            String submissionStatus,
            String reviewStatus,
            Double reviewScore,
            Double reviewScoreTenScale,
            String labOutcome,
            OffsetDateTime submittedAt,
            OffsetDateTime gradedAt) {}

    public record GradebookInlineQuizCellDTO(
            UUID itemId,
            Integer bestScore,
            boolean passed,
            int attemptCount) {}

    public record GradebookStudentRowDTO(
            UUID userId,
            String fullName,
            String email,
            int completedLabsCount,
            int totalLabsCount,
            int completedItemsCount,
            int totalItemsCount,
            List<GradebookInlineQuizCellDTO> quizCells,
            Double averageScore,
            Double averageScoreTenScale,
            List<GradebookCellDTO> cells) {}

    public record WorkspaceGradebookDTO(
            UUID workspaceId,
            String workspaceName,
            List<GradebookLabColumnDTO> labs,
            List<GradebookInlineQuizColumnDTO> quizzes,
            List<GradebookStudentRowDTO> students) {}

    private record QuizSummary(int passPercent, int totalQuestions) {}

    private record AttemptSummary(int bestCorrect, boolean passed) {}

    private record InlineQuizAttemptSummary(int bestCorrect, int totalQuestions, boolean passed, int attemptCount) {}

    private final AccessPolicyService accessPolicyService;
    private final WorkspaceRepository workspaceRepository;
    private final WorkspaceMemberRepository workspaceMemberRepository;
    private final AssignmentRepository assignmentRepository;
    private final CourseDefinitionRepository courseDefinitionRepository;
    private final CourseVersionRepository courseVersionRepository;
    private final SubmissionSnapshotRepository submissionSnapshotRepository;
    private final SubmissionReviewRepository submissionReviewRepository;
    private final JdbcTemplate jdbcTemplate;

    public WorkspaceGradebookService(
            AccessPolicyService accessPolicyService,
            WorkspaceRepository workspaceRepository,
            WorkspaceMemberRepository workspaceMemberRepository,
            AssignmentRepository assignmentRepository,
            CourseDefinitionRepository courseDefinitionRepository,
            CourseVersionRepository courseVersionRepository,
            SubmissionSnapshotRepository submissionSnapshotRepository,
            SubmissionReviewRepository submissionReviewRepository,
            JdbcTemplate jdbcTemplate) {
        this.accessPolicyService = accessPolicyService;
        this.workspaceRepository = workspaceRepository;
        this.workspaceMemberRepository = workspaceMemberRepository;
        this.assignmentRepository = assignmentRepository;
        this.courseDefinitionRepository = courseDefinitionRepository;
        this.courseVersionRepository = courseVersionRepository;
        this.submissionSnapshotRepository = submissionSnapshotRepository;
        this.submissionReviewRepository = submissionReviewRepository;
        this.jdbcTemplate = jdbcTemplate;
    }

    public WorkspaceGradebookDTO gradebook(UUID workspaceId) {
        accessPolicyService.requireWorkspaceLecturer(workspaceId);
        Workspace workspace = workspaceRepository.findById(workspaceId)
                .orElseThrow(() -> new BusinessException(ErrorCode.NOT_FOUND, "Workspace not found"));

        List<Assignment> fetched = assignmentRepository.findByWorkspaceIdOrderByCreatedAtDesc(workspaceId);
        boolean filterOrderedOnly = workspace.isCourseMode()
                && fetched.stream().anyMatch(a -> a.getLabOrder() != null);
        List<Assignment> orderedLabs = new ArrayList<>(filterOrderedOnly
                ? fetched.stream().filter(a -> a.getLabOrder() != null).toList()
                : fetched);
        orderedLabs.sort(Comparator
                .comparing((Assignment a) -> a.getLabOrder() == null ? Integer.MAX_VALUE : a.getLabOrder())
                .thenComparing(Assignment::getCreatedAt, Comparator.nullsLast(Comparator.naturalOrder())));

        List<UUID> assignmentIds = orderedLabs.stream().map(Assignment::getId).toList();
        Map<UUID, QuizSummary> quizMetaByLab = loadQuizMeta(assignmentIds);
        Map<String, AttemptSummary> attemptByStudentLab = loadAttemptSummaries(assignmentIds);
        InlineQuizGradebook inlineQuizGradebook = loadInlineQuizGradebook(workspaceId);

        List<GradebookLabColumnDTO> columns = orderedLabs.stream()
                .map(lab -> {
                    QuizSummary quiz = quizMetaByLab.get(lab.getId());
                    return new GradebookLabColumnDTO(
                            lab.getId(),
                            lab.getTitle(),
                            lab.getLabOrder(),
                            lab.getLabOrder() != null,
                            quiz != null ? quiz.passPercent() : null);
                })
                .toList();

        Map<String, SubmissionSnapshotRepository.GradebookSubmissionProjection> latestSubmissionByStudentLab = new LinkedHashMap<>();
        List<SubmissionSnapshotRepository.GradebookSubmissionProjection> allSubs = assignmentIds.isEmpty()
                ? List.of()
                : submissionSnapshotRepository.findGradebookRowsByAssignmentIds(assignmentIds);
        if (allSubs != null) {
            for (var sub : allSubs) {
                if (sub.getSubmittedById() != null && sub.getAssignmentId() != null) {
                    String key = cellKey(sub.getSubmittedById(), sub.getAssignmentId());
                    latestSubmissionByStudentLab.putIfAbsent(key, sub);
                }
            }
        }

        List<UUID> submissionIds = latestSubmissionByStudentLab.values().stream()
                .map(SubmissionSnapshotRepository.GradebookSubmissionProjection::getId)
                .toList();
        Map<UUID, SubmissionReviewRepository.GradebookReviewProjection> reviewBySubmissionId = new HashMap<>();
        if (!submissionIds.isEmpty()) {
            List<SubmissionReviewRepository.GradebookReviewProjection> reviews =
                    submissionReviewRepository.findGradebookReviewsBySubmissionIds(submissionIds);
            if (reviews != null) {
                for (var r : reviews) {
                    if (r.getSubmissionId() != null) {
                        reviewBySubmissionId.put(r.getSubmissionId(), r);
                    }
                }
            }
        }

        List<WorkspaceMember> members = workspaceMemberRepository.findByWorkspaceIdOrderByJoinedAtAsc(workspaceId);
        List<GradebookStudentRowDTO> rows = new ArrayList<>();
        int totalLabs = orderedLabs.size();
        int totalItems = totalLabs + quizMetaByLab.size() + inlineQuizGradebook.columns().size();

        for (WorkspaceMember member : members) {
            if (!"STUDENT".equalsIgnoreCase(member.getMemberRole()) || member.getUser() == null) {
                continue;
            }
            User student = member.getUser();
            List<GradebookCellDTO> cells = new ArrayList<>(totalLabs);
            List<GradebookInlineQuizCellDTO> quizCells = new ArrayList<>(inlineQuizGradebook.columns().size());
            int completedLabsCount = 0;
            int completedItemsCount = 0;
            double scoreSum = 0.0;
            int scoredCount = 0;

            for (Assignment lab : orderedLabs) {
                String key = cellKey(student.getId(), lab.getId());
                var sub = latestSubmissionByStudentLab.get(key);
                var review = sub == null ? null : reviewBySubmissionId.get(sub.getId());
                AttemptSummary attempt = attemptByStudentLab.get(key);
                QuizSummary quiz = quizMetaByLab.get(lab.getId());

                Integer quizBestScore = null;
                boolean quizPassed = false;
                if (attempt != null) {
                    quizPassed = attempt.passed();
                    if (quiz != null && quiz.totalQuestions() > 0) {
                        quizBestScore = (int) Math.round((attempt.bestCorrect() * 100.0) / quiz.totalQuestions());
                    } else {
                        quizBestScore = attempt.bestCorrect();
                    }
                }

                String reviewStatus = review != null && review.getStatus() != null ? review.getStatus() : "PENDING";
                Double reviewScore = review != null && review.getScore() != null ? review.getScore().doubleValue() : null;
                Double reviewScoreTenScale = toTenScale(reviewScore);
                String labOutcome = resolveOutcome(review, reviewStatus, reviewScore);

                if ("PASSED".equals(labOutcome)) {
                    completedLabsCount++;
                }
                if (sub != null) {
                    completedItemsCount++;
                }
                if (attempt != null && quiz != null) {
                    completedItemsCount++;
                }
                if (reviewScore != null && !"DRAFT".equalsIgnoreCase(reviewStatus)) {
                    scoreSum += reviewScore;
                    scoredCount++;
                }

                cells.add(new GradebookCellDTO(
                        lab.getId(),
                        quizBestScore,
                        quizPassed,
                        sub != null ? sub.getId() : null,
                        sub != null ? "SUBMITTED" : "NOT_SUBMITTED",
                        sub != null ? reviewStatus : "NOT_SUBMITTED",
                        reviewScore,
                        reviewScoreTenScale,
                        sub != null ? labOutcome : "PENDING",
                        sub != null ? sub.getSubmittedAt() : null,
                        review != null ? review.getUpdatedAt() : null));
            }

            for (GradebookInlineQuizColumnDTO quiz : inlineQuizGradebook.columns()) {
                InlineQuizAttemptSummary attempt = inlineQuizGradebook.attempts()
                        .get(cellKey(student.getId(), quiz.itemId()));
                Integer bestScore = attempt == null || attempt.totalQuestions() <= 0
                        ? null
                        : (int) Math.round((attempt.bestCorrect() * 100.0) / attempt.totalQuestions());
                if (attempt != null) {
                    completedItemsCount++;
                }
                quizCells.add(new GradebookInlineQuizCellDTO(
                        quiz.itemId(),
                        bestScore,
                        attempt != null && attempt.passed(),
                        attempt != null ? attempt.attemptCount() : 0));
            }

            Double averageScore = scoredCount > 0 ? Math.round((scoreSum / scoredCount) * 100.0) / 100.0 : null;
            Double averageScoreTenScale = toTenScale(averageScore);
            rows.add(new GradebookStudentRowDTO(
                    student.getId(),
                    student.getFullName(),
                    student.getEmail(),
                    completedLabsCount,
                    totalLabs,
                    completedItemsCount,
                    totalItems,
                    quizCells,
                    averageScore,
                    averageScoreTenScale,
                    cells));
        }

        return new WorkspaceGradebookDTO(
                workspace.getId(), workspace.getName(), columns, inlineQuizGradebook.columns(), rows);
    }

    private record InlineQuizGradebook(
            List<GradebookInlineQuizColumnDTO> columns,
            Map<String, InlineQuizAttemptSummary> attempts) {}

    private InlineQuizGradebook loadInlineQuizGradebook(UUID workspaceId) {
        CourseDefinition course = courseDefinitionRepository.findByWorkspaceId(workspaceId).orElse(null);
        if (course == null || course.getPublishedVersion() < 1) {
            return new InlineQuizGradebook(List.of(), Map.of());
        }
        CourseVersion version = courseVersionRepository
                .findByCourseIdAndVersion(course.getId(), course.getPublishedVersion())
                .orElse(null);
        if (version == null || version.getSnapshot() == null) {
            return new InlineQuizGradebook(List.of(), Map.of());
        }

        List<GradebookInlineQuizColumnDTO> columns = new ArrayList<>();
        JsonNode modules = version.getSnapshot().path("modules");
        if (modules.isArray()) {
            for (JsonNode module : modules) {
                String moduleTitle = module.path("title").asText("");
                JsonNode items = module.path("items");
                if (!items.isArray()) continue;
                for (JsonNode item : items) {
                    if (!"QUIZ".equalsIgnoreCase(item.path("type").asText())) continue;
                    if (!item.path("assignmentId").asText("").isBlank()) continue;
                    UUID itemId = parseUuid(item.path("id").asText());
                    if (itemId == null) continue;
                    JsonNode content = item.path("content");
                    int passPercent = content.path("passPercent").isNumber()
                            ? Math.max(1, Math.min(100, content.path("passPercent").asInt(70)))
                            : 70;
                    columns.add(new GradebookInlineQuizColumnDTO(
                            itemId,
                            item.path("title").asText("Quiz"),
                            moduleTitle,
                            passPercent));
                }
            }
        }
        if (columns.isEmpty()) {
            return new InlineQuizGradebook(List.of(), Map.of());
        }

        Map<String, InlineQuizAttemptSummary> attempts = new HashMap<>();
        try {
            String placeholders = String.join(",", columns.stream().map(column -> "?").toList());
            List<Object> args = new ArrayList<>();
            args.add(workspaceId);
            args.add(version.getVersion());
            columns.forEach(column -> args.add(column.itemId()));
            jdbcTemplate.query("""
                    SELECT user_id, item_id, best_correct_count, total_questions, passed, attempt_count
                    FROM course_inline_quiz_progress
                    WHERE workspace_id = ? AND course_version = ? AND item_id IN (""" + placeholders + ")",
                    (rs) -> {
                        UUID userId = rs.getObject(1, UUID.class);
                        UUID itemId = rs.getObject(2, UUID.class);
                        if (userId != null && itemId != null) {
                            attempts.put(cellKey(userId, itemId), new InlineQuizAttemptSummary(
                                    rs.getInt(3), rs.getInt(4), rs.getBoolean(5), rs.getInt(6)));
                        }
                    },
                    args.toArray());
        } catch (Exception ex) {
            log.warn("Could not load inline quiz progress for workspace {}: {}", workspaceId, ex.getMessage());
        }
        return new InlineQuizGradebook(List.copyOf(columns), attempts);
    }

    private static UUID parseUuid(String raw) {
        try {
            return raw == null || raw.isBlank() ? null : UUID.fromString(raw);
        } catch (IllegalArgumentException ignored) {
            return null;
        }
    }

    private static Double toTenScale(Double scoreOutOf100) {
        if (scoreOutOf100 == null) {
            return null;
        }
        return Math.round((scoreOutOf100 / 10.0) * 100.0) / 100.0;
    }

    private static String resolveOutcome(
            SubmissionReviewRepository.GradebookReviewProjection review,
            String reviewStatus,
            Double reviewScore) {
        if (review == null || "DRAFT".equalsIgnoreCase(reviewStatus) || "PENDING".equalsIgnoreCase(reviewStatus)) {
            return "PENDING";
        }
        if (review.getLabOutcome() != null && !review.getLabOutcome().isBlank()) {
            return review.getLabOutcome();
        }
        if ("RETURNED".equalsIgnoreCase(reviewStatus)) {
            return "NEEDS_REVISION";
        }
        if (reviewScore != null) {
            return reviewScore > 50.0 ? "PASSED" : "NEEDS_REVISION";
        }
        return "PENDING";
    }

    private Map<UUID, QuizSummary> loadQuizMeta(List<UUID> assignmentIds) {
        Map<UUID, QuizSummary> map = new HashMap<>();
        if (assignmentIds.isEmpty()) return map;
        try {
            String placeholders = String.join(",", assignmentIds.stream().map(id -> "?").toList());
            jdbcTemplate.query(
                    "SELECT assignment_id, pass_percent, questions::text FROM course_quizzes WHERE assignment_id IN ("
                            + placeholders + ") ORDER BY version ASC",
                    (rs) -> {
                        UUID aId = rs.getObject(1, UUID.class);
                        int passPercent = rs.getInt(2);
                        String qText = rs.getString(3);
                        int count = estimateJsonArraySize(qText);
                        map.put(aId, new QuizSummary(passPercent, count));
                    },
                    assignmentIds.toArray());
        } catch (Exception ex) {
            log.warn("Could not load quiz metadata for assignments {}: {}", assignmentIds, ex.getMessage());
        }
        return map;
    }

    private Map<String, AttemptSummary> loadAttemptSummaries(List<UUID> assignmentIds) {
        Map<String, AttemptSummary> map = new HashMap<>();
        if (assignmentIds.isEmpty()) return map;
        try {
            String placeholders = String.join(",", assignmentIds.stream().map(id -> "?").toList());
            jdbcTemplate.query(
                    "SELECT a.assignment_id, a.student_id, a.correct_count, a.passed FROM course_quiz_attempts a "
                            + "WHERE a.assignment_id IN (" + placeholders + ") "
                            + "AND (NOT EXISTS (SELECT 1 FROM course_quizzes q WHERE q.assignment_id = a.assignment_id) "
                            + "OR a.quiz_version = (SELECT MAX(q2.version) FROM course_quizzes q2 WHERE q2.assignment_id = a.assignment_id))",
                    (rs) -> {
                        UUID aId = rs.getObject(1, UUID.class);
                        UUID sId = rs.getObject(2, UUID.class);
                        int correct = rs.getInt(3);
                        boolean passed = rs.getBoolean(4);
                        if (aId != null && sId != null) {
                            String key = cellKey(sId, aId);
                            AttemptSummary prev = map.get(key);
                            if (prev == null) {
                                map.put(key, new AttemptSummary(correct, passed));
                            } else {
                                map.put(key, new AttemptSummary(Math.max(prev.bestCorrect(), correct), prev.passed() || passed));
                            }
                        }
                    },
                    assignmentIds.toArray());
        } catch (Exception ex) {
            log.warn("Could not load quiz attempt summaries for assignments {}: {}", assignmentIds, ex.getMessage());
        }
        return map;
    }

    private static int estimateJsonArraySize(String jsonText) {
        if (jsonText == null || jsonText.isBlank()) return 0;
        int count = 0;
        int depth = 0;
        boolean inString = false;
        boolean escaped = false;
        for (int i = 0; i < jsonText.length(); i++) {
            char c = jsonText.charAt(i);
            if (escaped) {
                escaped = false;
                continue;
            }
            if (c == '\\' && inString) {
                escaped = true;
                continue;
            }
            if (c == '"') {
                inString = !inString;
                continue;
            }
            if (inString) continue;
            if (c == '{') {
                if (depth == 1) count++;
                depth++;
            } else if (c == '[') {
                depth++;
            } else if (c == '}' || c == ']') {
                depth--;
            }
        }
        return count;
    }

    private static String cellKey(UUID studentId, UUID assignmentId) {
        return studentId + ":" + assignmentId;
    }
}
