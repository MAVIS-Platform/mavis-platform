package com.mavis.platform.workspace.service;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.mavis.common.exception.BusinessException;
import com.mavis.common.exception.ErrorCode;
import com.mavis.common.security.AccessPolicyService;
import lombok.RequiredArgsConstructor;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.OffsetDateTime;
import java.util.List;
import java.util.UUID;

@Service
@RequiredArgsConstructor
@Transactional
public class CourseQuizAssetService {
    private static final int DEFAULT_CATALOG_PASS_PERCENT = 70;
    private final AccessPolicyService access;
    private final JdbcTemplate jdbc;
    private final ObjectMapper json;
    private final CourseCurriculum curriculum;

    public record Upsert(String title, String description, Integer passPercent,
                         List<CourseQuizService.Question> questions, UUID sourceAssetId) {
        public Upsert(String title, String description, Integer passPercent,
                      List<CourseQuizService.Question> questions) {
            this(title, description, passPercent, questions, null);
        }
    }
    public record View(UUID id, UUID sourceAssetId, String title, String description, int passPercent, JsonNode questions,
                       OffsetDateTime createdAt, OffsetDateTime updatedAt) {}
    public record CurriculumQuiz(String chapterId, String track, String phase, String title,
                                 int passPercent, List<CourseQuizService.Question> questions) {}
    public record ReusableQuiz(UUID id, UUID sourceWorkspaceId, String sourceWorkspaceName, String title,
                               String description, int passPercent, JsonNode questions,
                               OffsetDateTime updatedAt) {}
    public record CatalogView(List<CurriculumQuiz> curriculumQuizzes, List<ReusableQuiz> reusableQuizzes) {}

    @Transactional(readOnly = true)
    public List<View> list(UUID workspaceId) {
        access.requireWorkspaceLecturer(workspaceId);
        return jdbc.query("""
                SELECT id, source_asset_id, title, description, pass_percent, questions::text, created_at, updated_at
                FROM course_quiz_assets WHERE workspace_id = ? ORDER BY updated_at DESC
                """, (rs, row) -> view(rs.getObject(1, UUID.class), rs.getObject(2, UUID.class),
                rs.getString(3), rs.getString(4), rs.getInt(5), rs.getString(6),
                rs.getObject(7, OffsetDateTime.class), rs.getObject(8, OffsetDateTime.class)), workspaceId);
    }

    @Transactional(readOnly = true)
    public CatalogView catalog(UUID workspaceId) {
        access.requireWorkspaceLecturer(workspaceId);
        List<CurriculumQuiz> curriculumQuizzes = curriculum.chapters().stream()
                .filter(chapter -> chapter.questions() != null && !chapter.questions().isEmpty())
                .map(chapter -> new CurriculumQuiz(
                        chapter.id(),
                        chapter.track(),
                        chapter.phase(),
                        chapter.title(),
                        DEFAULT_CATALOG_PASS_PERCENT,
                        chapter.questions()))
                .toList();
        var actor = access.requireCurrentActiveUser();
        boolean isAdmin = actor != null && actor.getRole() != null
                && "SYSTEM_ADMIN".equalsIgnoreCase(actor.getRole().getCode());
        List<ReusableQuiz> reusableQuizzes;
        if (isAdmin) {
            reusableQuizzes = jdbc.query("""
                    SELECT qa.id, qa.workspace_id, COALESCE(w.name, 'Workspace'), qa.title, qa.description,
                           qa.pass_percent, qa.questions::text, qa.updated_at
                    FROM course_quiz_assets qa
                    JOIN workspaces w ON w.id = qa.workspace_id
                    WHERE qa.workspace_id <> ?
                    ORDER BY qa.updated_at DESC
                    LIMIT 50
                    """, (rs, row) -> reusableView(rs.getObject(1, UUID.class), rs.getObject(2, UUID.class),
                    rs.getString(3), rs.getString(4), rs.getString(5), rs.getInt(6),
                    rs.getString(7), rs.getObject(8, OffsetDateTime.class)), workspaceId);
        } else {
            UUID actorId = actor == null ? null : actor.getId();
            reusableQuizzes = jdbc.query("""
                    SELECT DISTINCT qa.id, qa.workspace_id, COALESCE(w.name, 'Workspace'), qa.title, qa.description,
                           qa.pass_percent, qa.questions::text, qa.updated_at
                    FROM course_quiz_assets qa
                    JOIN workspaces w ON w.id = qa.workspace_id
                    LEFT JOIN workspace_members wm ON wm.workspace_id = w.id AND wm.user_id = ? AND wm.member_role = 'LECTURER'
                    WHERE qa.workspace_id <> ?
                      AND (qa.created_by = ? OR w.created_by = ? OR wm.user_id IS NOT NULL)
                    ORDER BY qa.updated_at DESC
                    LIMIT 50
                    """, (rs, row) -> reusableView(rs.getObject(1, UUID.class), rs.getObject(2, UUID.class),
                    rs.getString(3), rs.getString(4), rs.getString(5), rs.getInt(6),
                    rs.getString(7), rs.getObject(8, OffsetDateTime.class)), actorId, workspaceId, actorId, actorId);
        }
        return new CatalogView(curriculumQuizzes, reusableQuizzes);
    }

    public View create(UUID workspaceId, Upsert request) {
        access.requireWorkspaceLecturer(workspaceId);
        requireEditable(workspaceId);
        Validated value = validate(workspaceId, request);
        UUID actorId = access.requireCurrentActiveUser().getId();
        return jdbc.queryForObject("""
                INSERT INTO course_quiz_assets(workspace_id, title, description, pass_percent, questions, created_by, source_asset_id)
                VALUES (?, ?, ?, ?, CAST(? AS jsonb), ?, ?)
                RETURNING id, source_asset_id, title, description, pass_percent, questions::text, created_at, updated_at
                """, (rs, row) -> view(rs.getObject(1, UUID.class), rs.getObject(2, UUID.class),
                rs.getString(3), rs.getString(4), rs.getInt(5), rs.getString(6),
                rs.getObject(7, OffsetDateTime.class), rs.getObject(8, OffsetDateTime.class)), workspaceId,
                value.title(), value.description(), value.passPercent(), encode(value.questions()), actorId,
                value.sourceAssetId());
    }

    public View update(UUID workspaceId, UUID assetId, Upsert request) {
        access.requireWorkspaceLecturer(workspaceId);
        requireEditable(workspaceId);
        Validated value = validate(workspaceId, request);
        return jdbc.query("""
                UPDATE course_quiz_assets
                SET title = ?, description = ?, pass_percent = ?, questions = CAST(? AS jsonb), source_asset_id = ?, updated_at = now()
                WHERE id = ? AND workspace_id = ?
                RETURNING id, source_asset_id, title, description, pass_percent, questions::text, created_at, updated_at
                """, (rs, row) -> view(rs.getObject(1, UUID.class), rs.getObject(2, UUID.class),
                rs.getString(3), rs.getString(4), rs.getInt(5), rs.getString(6),
                rs.getObject(7, OffsetDateTime.class), rs.getObject(8, OffsetDateTime.class)), value.title(),
                value.description(), value.passPercent(), encode(value.questions()), value.sourceAssetId(), assetId,
                workspaceId).stream().findFirst()
                .orElseThrow(() -> new BusinessException(ErrorCode.NOT_FOUND, "QUIZ_ASSET_NOT_FOUND",
                        "Quiz asset not found in this workspace"));
    }

    public void delete(UUID workspaceId, UUID assetId) {
        access.requireWorkspaceLecturer(workspaceId);
        requireEditable(workspaceId);
        int deleted = jdbc.update("DELETE FROM course_quiz_assets WHERE id = ? AND workspace_id = ?",
                assetId, workspaceId);
        if (deleted == 0) {
            throw new BusinessException(ErrorCode.NOT_FOUND, "QUIZ_ASSET_NOT_FOUND",
                    "Quiz asset not found in this workspace");
        }
    }

    private Validated validate(UUID workspaceId, Upsert request) {
        if (request == null || request.title() == null || request.title().isBlank()
                || request.title().trim().length() > 255 || request.questions() == null
                || request.questions().isEmpty()) {
            throw invalid();
        }
        int passPercent = request.passPercent() == null ? 70 : request.passPercent();
        if (passPercent < 1 || passPercent > 100) throw invalid();
        List<CourseQuizService.Question> questions = java.util.stream.IntStream
                .range(0, request.questions().size())
                .mapToObj(index -> CourseQuizService.normalizeQuestion(request.questions().get(index), index))
                .toList();
        UUID sourceAssetId = request.sourceAssetId();
        if (sourceAssetId != null) {
            UUID sourceWorkspaceId = jdbc.query("SELECT workspace_id FROM course_quiz_assets WHERE id = ?",
                    (rs, row) -> rs.getObject(1, UUID.class), sourceAssetId).stream().findFirst()
                    .orElseThrow(() -> new BusinessException(ErrorCode.NOT_FOUND, "QUIZ_SOURCE_ASSET_NOT_FOUND",
                            "Source quiz asset not found"));
            if (workspaceId.equals(sourceWorkspaceId)) {
                throw new BusinessException(ErrorCode.BAD_REQUEST, "QUIZ_SOURCE_ASSET_INVALID",
                        "Source quiz asset must belong to another workspace");
            }
        }
        return new Validated(request.title().trim(), blankToNull(request.description()), passPercent, questions,
                sourceAssetId);
    }

    private void requireEditable(UUID workspaceId) {
        String status = jdbc.query("SELECT status FROM workspaces WHERE id = ?",
                (rs, row) -> rs.getString(1), workspaceId).stream().findFirst()
                .orElseThrow(() -> new BusinessException(ErrorCode.NOT_FOUND, "Workspace not found"));
        if ("ACTIVE".equalsIgnoreCase(status)) {
            throw new BusinessException(ErrorCode.CONFLICT, "COURSE_ACTIVE_READ_ONLY",
                    "Deactivate the Course before changing learning content");
        }
    }

    private View view(UUID id, UUID sourceAssetId, String title, String description, int passPercent, String questions,
                      OffsetDateTime createdAt, OffsetDateTime updatedAt) {
        try {
            return new View(id, sourceAssetId, title, description, passPercent, json.readTree(questions), createdAt, updatedAt);
        } catch (JsonProcessingException exception) {
            throw new IllegalStateException("Could not read Quiz asset", exception);
        }
    }

    private ReusableQuiz reusableView(UUID id, UUID sourceWorkspaceId, String sourceWorkspaceName,
                                      String title, String description, int passPercent,
                                      String questions, OffsetDateTime updatedAt) {
        try {
            return new ReusableQuiz(id, sourceWorkspaceId, sourceWorkspaceName, title, description,
                    passPercent, json.readTree(questions), updatedAt);
        } catch (JsonProcessingException exception) {
            throw new IllegalStateException("Could not read reusable Quiz asset", exception);
        }
    }

    private String encode(Object value) {
        try {
            return json.writeValueAsString(value);
        } catch (JsonProcessingException exception) {
            throw new IllegalStateException("Could not serialize Quiz asset", exception);
        }
    }

    private static String blankToNull(String value) {
        return value == null || value.isBlank() ? null : value.trim();
    }

    private static BusinessException invalid() {
        return new BusinessException(ErrorCode.BAD_REQUEST, "QUIZ_ASSET_INVALID",
                "Quiz title, pass percentage, and at least one valid question are required");
    }

    private record Validated(String title, String description, int passPercent,
                             List<CourseQuizService.Question> questions, UUID sourceAssetId) {}
}
