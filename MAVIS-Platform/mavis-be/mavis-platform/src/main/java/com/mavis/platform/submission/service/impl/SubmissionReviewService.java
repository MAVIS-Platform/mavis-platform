package com.mavis.platform.submission.service.impl;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.mavis.common.entity.*;
import com.mavis.common.repository.*;
import com.mavis.common.security.AccessPolicyService;
import com.mavis.common.exception.*;
import com.mavis.platform.workspace.service.CourseProgressionService;
import jakarta.persistence.*;
import jakarta.validation.Valid;
import jakarta.validation.constraints.*;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import java.math.BigDecimal;
import java.math.RoundingMode;
import java.time.OffsetDateTime;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;

@Service @RequiredArgsConstructor
public class SubmissionReviewService {
    private static final ObjectMapper JSON = new ObjectMapper();
    private static final BigDecimal SNAPSHOT_PASS_EXCLUSIVE_THRESHOLD = new BigDecimal("5.0");

    private final SubmissionSnapshotRepository submissions;
    private final SubmissionReviewRepository reviews;
    private final AccessPolicyService access;
    private final EntityManager entityManager;
    private final CourseProgressionService courseProgression;

    public record SnapshotGrade(
            @NotBlank @Size(max = 128) String snapshotId,
            @Size(max = 255) String title,
            @NotNull @DecimalMin("0") @DecimalMax("10") @Digits(integer = 2, fraction = 2) BigDecimal score,
            @Size(max = 2000) String comment) {}

    public record Save(
            @Min(0) long expectedRevision,
            @NotNull @Pattern(regexp="DRAFT|RETURNED|GRADED") String status,
            @DecimalMin("0") @DecimalMax("100") @Digits(integer=3,fraction=2) BigDecimal score,
            @NotNull @Size(max=10000) String summary,
            List<@Valid SnapshotGrade> snapshotGrades) {
        public Save(long expectedRevision, String status, BigDecimal score, String summary) {
            this(expectedRevision, status, score, summary, List.of());
        }
    }

    public record View(
            UUID submissionId,
            long revision,
            String status,
            BigDecimal score,
            BigDecimal scoreTenScale,
            String summary,
            UUID lecturerId,
            String lecturerName,
            OffsetDateTime updatedAt,
            List<SnapshotGrade> snapshotGrades,
            String labOutcome) {
        public View(UUID submissionId, long revision, String status, BigDecimal score, String summary,
                    UUID lecturerId, String lecturerName, OffsetDateTime updatedAt,
                    List<SnapshotGrade> snapshotGrades, String labOutcome) {
            this(submissionId, revision, status, score, toTenScale(score), summary,
                    lecturerId, lecturerName, updatedAt, snapshotGrades, labOutcome);
        }

        public View(UUID submissionId, long revision, String status, BigDecimal score, String summary,
                    UUID lecturerId, String lecturerName, OffsetDateTime updatedAt) {
            this(submissionId, revision, status, score, summary, lecturerId, lecturerName, updatedAt, List.of(), "PENDING");
        }
    }

    public static BigDecimal toTenScale(BigDecimal scoreOutOf100) {
        if (scoreOutOf100 == null) {
            return null;
        }
        return scoreOutOf100.divide(BigDecimal.TEN, 2, RoundingMode.HALF_UP);
    }

    @Transactional(readOnly=true)
    public View get(UUID id) {
        var submission=submission(id);var actor=access.requireCurrentActiveUser();
        boolean student=actor.getId().equals(submission.getSubmittedBy().getId());
        if (!student) access.requireWorkspaceLecturer(submission.getAssignment().getWorkspace().getId());
        var review=reviews.findBySubmissionId(id);
        if(review.isEmpty() || (student && "DRAFT".equals(review.get().getStatus()))) return new View(id,0,"PENDING",null,"",null,null,null,List.of(),"PENDING");
        return view(review.get());
    }
    @Transactional
    public View save(UUID id,Save request) {
        var submission=submission(id);access.requireWorkspaceLecturer(submission.getAssignment().getWorkspace().getId());
        if ("ARCHIVED".equalsIgnoreCase(submission.getAssignment().getWorkspace().getStatus())) {
            throw new BusinessException(ErrorCode.CONFLICT, "WORKSPACE_ARCHIVED",
                    "Archived class submissions cannot be graded");
        }
        var actor=access.requireCurrentActiveUser();
        if(actor.getId().equals(submission.getSubmittedBy().getId()))throw new BusinessException(ErrorCode.FORBIDDEN,"REVIEW_SELF_GRADING_FORBIDDEN","Cannot grade your own submission");
        if(!java.util.Set.of("DRAFT","RETURNED","GRADED").contains(request.status()) || request.expectedRevision()<0 || request.summary()==null || request.summary().length()>10000 ||
            (request.score()!=null && (request.score().signum()<0 || request.score().compareTo(new BigDecimal("100"))>0 || request.score().scale()>2)))throw new BusinessException(ErrorCode.BAD_REQUEST,"REVIEW_SCORE_OUT_OF_RANGE","Invalid review");

        boolean guidedLab = submission.isGuidedLab();
        boolean publishing = "GRADED".equals(request.status());
        List<SnapshotGrade> normalizedGrades = request.snapshotGrades() == null ? List.of() : request.snapshotGrades();
        boolean hasSnapshotGrades = !normalizedGrades.isEmpty();
        boolean allSnapshotsPassed = true;
        BigDecimal resolvedScore = request.score();

        if (hasSnapshotGrades) {
            Map<String, String> snapshotFieldErrors = new LinkedHashMap<>();
            BigDecimal total = BigDecimal.ZERO;
            for (int index = 0; index < normalizedGrades.size(); index++) {
                SnapshotGrade grade = normalizedGrades.get(index);
                if (grade == null || grade.snapshotId() == null || grade.snapshotId().isBlank()
                        || grade.score() == null || grade.score().signum() < 0
                        || grade.score().compareTo(new BigDecimal("10")) > 0 || grade.score().scale() > 2) {
                    String key = (grade != null && grade.snapshotId() != null && !grade.snapshotId().isBlank())
                            ? "snapshotGrades[" + grade.snapshotId() + "]"
                            : "snapshotGrades[" + index + "]";
                    snapshotFieldErrors.put(key, "Each snapshot score must be between 0 and 10 (up to 2 decimal places)");
                    continue;
                }
                if (grade.score().compareTo(SNAPSHOT_PASS_EXCLUSIVE_THRESHOLD) <= 0) {
                    allSnapshotsPassed = false;
                }
                total = total.add(grade.score());
            }
            if (!snapshotFieldErrors.isEmpty()) {
                throw new BusinessException(ErrorCode.BAD_REQUEST, "REVIEW_SCORE_OUT_OF_RANGE",
                        "Each snapshot score must be between 0 and 10")
                        .withFieldErrors(snapshotFieldErrors);
            }
            if ((guidedLab && publishing) || (!guidedLab && resolvedScore == null)) {
                resolvedScore = total.multiply(BigDecimal.TEN)
                        .divide(BigDecimal.valueOf(normalizedGrades.size()), 2, RoundingMode.HALF_UP);
            }
        }
        if (guidedLab && !publishing) resolvedScore = null;

        if("GRADED".equals(request.status())&&resolvedScore==null)throw new BusinessException(ErrorCode.BAD_REQUEST,"REVIEW_SCORE_OUT_OF_RANGE","A published grade requires a rubric score (0-10 per snapshot)");
        if("GRADED".equals(request.status())&&request.summary().isBlank())throw new BusinessException(ErrorCode.BAD_REQUEST,"APPROVAL_SUMMARY_REQUIRED","APPROVAL_SUMMARY_REQUIRED")
                .withFieldErrors(Map.of("summary", "Overall feedback is required"));
        if("RETURNED".equals(request.status())&&request.summary().isBlank())throw new BusinessException(ErrorCode.BAD_REQUEST,"REJECTION_REASON_REQUIRED","REJECTION_REASON_REQUIRED")
                .withFieldErrors(Map.of("summary", "Revision instructions are required"));
        entityManager.lock(submission,LockModeType.PESSIMISTIC_WRITE);
        var review=reviews.findBySubmissionId(id).orElseGet(SubmissionReview::new);
        if(review.getRevision()!=request.expectedRevision())throw new BusinessException(ErrorCode.CONFLICT,"REVIEW_VERSION_CONFLICT","Review changed. Reload before saving");

        if ("GRADED".equals(review.getStatus()) && "PASSED".equals(review.getLabOutcome())) {
            throw new BusinessException(ErrorCode.CONFLICT, "REVIEW_PASSED_FINAL", "PASSED_LAB_REVIEW_FINAL");
        }
        if (guidedLab && (publishing || hasSnapshotGrades)) {
            var allowed = new HashSet<String>();
            var nonSubmissionSnapshots = new HashSet<String>();
            JsonNode snapshots = submission.getStudentSnapshots();
            if (snapshots != null && snapshots.isArray()) {
                for (JsonNode snapshot : snapshots) {
                    String snapshotId = snapshot.path("snapshotId").textValue();
                    if (snapshotId == null || snapshotId.isBlank() || !allowed.add(snapshotId)) {
                        throw new BusinessException(ErrorCode.BAD_REQUEST, "REVIEW_FROZEN_SNAPSHOTS_REQUIRED", "INVALID_SUBMISSION_SNAPSHOTS");
                    }
                    if (!isStudentSubmissionSnapshot(snapshotId, snapshot.path("title").textValue())) {
                        nonSubmissionSnapshots.add(snapshotId);
                    }
                }
            }
            if (allowed.isEmpty()) {
                throw new BusinessException(ErrorCode.BAD_REQUEST, "REVIEW_FROZEN_SNAPSHOTS_REQUIRED", "SUBMISSION_SNAPSHOTS_REQUIRED");
            }
            // Independent Studio snapshot grading omits THEORY_* when concrete snapshots exist; theory-only labs still require THEORY_*.
            var required = new HashSet<String>(nonSubmissionSnapshots.isEmpty() ? allowed : nonSubmissionSnapshots);
            var seen = new HashSet<String>();
            for (SnapshotGrade grade : normalizedGrades) {
                if (!allowed.contains(grade.snapshotId()) || !seen.add(grade.snapshotId())) {
                    throw new BusinessException(ErrorCode.BAD_REQUEST, "REVIEW_SNAPSHOT_GRADES_INVALID", "INVALID_SNAPSHOT_GRADE_IDS");
                }
                required.remove(grade.snapshotId());
            }
            if (publishing && !required.isEmpty()) {
                throw new BusinessException(ErrorCode.BAD_REQUEST, "REVIEW_SNAPSHOT_GRADES_INCOMPLETE", "SNAPSHOT_GRADES_INCOMPLETE");
            }
        }

        boolean overallPassed = resolvedScore != null
                && resolvedScore.compareTo(new BigDecimal("50")) > 0;
        boolean passed = "GRADED".equals(request.status())
                && (hasSnapshotGrades ? allSnapshotsPassed : overallPassed);
        String labOutcome = "GRADED".equals(request.status())
                ? (passed ? "PASSED" : "NEEDS_REVISION")
                : ("RETURNED".equals(request.status()) ? "NEEDS_REVISION" : "PENDING");

        review.setSubmission(submission);review.setLecturer(actor);review.setRevision(review.getRevision()+1);
        review.setStatus(request.status());review.setScore(resolvedScore);review.setSummary(request.summary().trim());
        review.setSnapshotGrades(hasSnapshotGrades ? JSON.valueToTree(normalizedGrades) : null);
        review.setLabOutcome(labOutcome);
        review.setUpdatedAt(OffsetDateTime.now());
        review=reviews.saveAndFlush(review);
        if("GRADED".equals(review.getStatus())) {
            courseProgression.recordFinalizedResult(id,review.getRevision(),passed);
        }
        return view(review);
    }
    private SubmissionSnapshot submission(UUID id) {
        var submission=submissions.findWithDetailsById(id).orElseThrow(()->new BusinessException(ErrorCode.NOT_FOUND));
        if(submission.getAssignment()==null||submission.getAssignment().getWorkspace()==null)throw new BusinessException(ErrorCode.FORBIDDEN,"A teaching workspace is required");
        return submission;
    }
    private View view(SubmissionReview review) {
        List<SnapshotGrade> grades = parseSnapshotGrades(review.getSnapshotGrades());
        String outcome = review.getLabOutcome();
        if (outcome == null || outcome.isBlank()) {
            outcome = legacyOutcome(review.getStatus(), review.getScore(), grades);
        }
        return new View(review.getSubmission().getId(),review.getRevision(),review.getStatus(),review.getScore(),
                review.getSummary(),review.getLecturer().getId(),review.getLecturer().getFullName(),
                review.getUpdatedAt(),grades,outcome);
    }

    private static String legacyOutcome(String status, BigDecimal score, List<SnapshotGrade> grades) {
        if ("RETURNED".equals(status)) {
            return "NEEDS_REVISION";
        }
        if (!"GRADED".equals(status)) {
            return "PENDING";
        }
        if (grades != null && !grades.isEmpty()) {
            return grades.stream().allMatch(grade -> grade.score() != null
                    && grade.score().compareTo(new BigDecimal("5.0")) > 0)
                    ? "PASSED" : "NEEDS_REVISION";
        }
        return score != null && score.compareTo(new BigDecimal("50")) > 0
                ? "PASSED" : "NEEDS_REVISION";
    }

    private static List<SnapshotGrade> parseSnapshotGrades(JsonNode node) {
        if (node == null || !node.isArray() || node.isEmpty()) {
            return List.of();
        }
        List<SnapshotGrade> result = new ArrayList<>();
        for (JsonNode item : node) {
            if (item == null || !item.isObject()) {
                continue;
            }
            BigDecimal score = item.hasNonNull("score") ? new BigDecimal(item.get("score").asText()) : null;
            result.add(new SnapshotGrade(
                    item.path("snapshotId").asText(""),
                    item.hasNonNull("title") ? item.get("title").asText() : null,
                    score,
                    item.hasNonNull("comment") ? item.get("comment").asText() : null));
        }
        return List.copyOf(result);
    }

    private static boolean isStudentSubmissionSnapshot(String snapshotId, String title) {
        String normalizedTitle = title == null ? "" : title.trim();
        if (normalizedTitle.equalsIgnoreCase("theory explanation")
                || normalizedTitle.equalsIgnoreCase("written assignment")
                || normalizedTitle.equalsIgnoreCase("student submission")) {
            return true;
        }
        String normalizedId = snapshotId == null ? "" : snapshotId.trim().toLowerCase(java.util.Locale.ROOT);
        return normalizedId.equals("theory") || normalizedId.startsWith("theory_") || normalizedId.startsWith("theory-")
                || normalizedId.equals("written") || normalizedId.startsWith("written_") || normalizedId.startsWith("written-")
                || normalizedId.equals("submission") || normalizedId.startsWith("submission_") || normalizedId.startsWith("submission-");
    }
}
