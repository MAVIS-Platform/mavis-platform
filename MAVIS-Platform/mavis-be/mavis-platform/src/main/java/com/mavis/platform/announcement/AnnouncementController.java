package com.mavis.platform.announcement;

import com.github.benmanes.caffeine.cache.Cache;
import com.github.benmanes.caffeine.cache.Caffeine;
import com.mavis.common.dto.ApiResponse;
import com.mavis.common.entity.User;
import com.mavis.common.exception.BusinessException;
import com.mavis.common.exception.ErrorCode;
import com.mavis.common.security.AccessPolicyService;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;

import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Timestamp;
import java.time.Duration;
import java.time.OffsetDateTime;
import java.util.*;

/**
 * Administrator-authored site announcements are intentionally separate from
 * user_notifications. Announcements have a publish lifecycle and an audience;
 * notifications remain event records for an individual recipient.
 */
@RestController
@RequestMapping("/api/v1")
public class AnnouncementController {
    private static final Set<String> PRIORITIES = Set.of("LOW", "NORMAL", "HIGH", "URGENT");
    private static final Set<String> AUDIENCES = Set.of("ALL", "STUDENT", "LECTURER", "WORKSPACE");
    private static final Set<String> STATUSES = Set.of("DRAFT", "SCHEDULED", "PUBLISHED", "EXPIRED", "ARCHIVED");

    private static final String LIVE_CACHE_KEY = "candidates";
    private static final Cache<String, List<CachedAnnouncement>> LIVE_CACHE = Caffeine.newBuilder()
            .expireAfterWrite(Duration.ofSeconds(60))
            .maximumSize(4)
            .build();

    private final AccessPolicyService access;
    private final JdbcTemplate jdbc;

    public AnnouncementController(AccessPolicyService access, JdbcTemplate jdbc) {
        this.access = access;
        this.jdbc = jdbc;
    }

    public static void evictLiveCache() {
        LIVE_CACHE.invalidateAll();
    }

    @GetMapping("/announcements")
    @Transactional(readOnly = true)
    public ApiResponse<List<AnnouncementResponse>> live() {
        User user = access.requireCurrentActiveUser();
        String audienceRole = switch (roleCode(user)) {
            case "STUDENT" -> "STUDENT";
            case "LECTURER" -> "LECTURER";
            default -> "ALL";
        };
        OffsetDateTime now = OffsetDateTime.now();
        List<CachedAnnouncement> candidates = LIVE_CACHE.get(LIVE_CACHE_KEY, key -> loadLiveCandidates());
        boolean hasActiveWorkspaceScoped = candidates.stream()
                .anyMatch(item -> "WORKSPACE".equals(item.response().audienceType()) && isLiveAt(item.response(), now));
        Set<UUID> userWorkspaceIds = Set.of();
        if (hasActiveWorkspaceScoped) {
            List<UUID> ids = jdbc.queryForList(
                    "SELECT workspace_id FROM workspace_members WHERE user_id = ?",
                    UUID.class,
                    user.getId());
            if (ids != null && !ids.isEmpty()) {
                userWorkspaceIds = new HashSet<>(ids);
            }
        }
        Set<UUID> finalWorkspaceIds = userWorkspaceIds;
        List<AnnouncementResponse> rows = candidates.stream()
                .filter(item -> isLiveAt(item.response(), now))
                .filter(item -> {
                    String audience = item.response().audienceType();
                    if ("ALL".equals(audience) || audienceRole.equals(audience)) {
                        return true;
                    }
                    if ("WORKSPACE".equals(audience)) {
                        return item.workspaceIds().stream().anyMatch(finalWorkspaceIds::contains);
                    }
                    return false;
                })
                .map(CachedAnnouncement::response)
                .toList();
        return ApiResponse.success(rows);
    }

    private List<CachedAnnouncement> loadLiveCandidates() {
        List<AnnouncementResponse> rows = jdbc.query("""
                SELECT a.id, a.title, a.content, a.priority, a.status, a.audience_type, a.pinned,
                       a.publish_at, a.expire_at, a.created_at, a.updated_at,
                       creator.full_name AS created_by_name
                FROM announcements a
                JOIN users creator ON creator.id = a.created_by
                WHERE a.status IN ('PUBLISHED', 'SCHEDULED')
                  AND a.publish_at IS NOT NULL
                  AND (a.expire_at IS NULL OR a.expire_at > now())
                ORDER BY a.pinned DESC, a.publish_at DESC, a.id DESC
                """, this::map);
        Map<UUID, Set<UUID>> workspacesByAnnouncement = new HashMap<>();
        boolean needsWorkspaces = rows.stream().anyMatch(r -> "WORKSPACE".equals(r.audienceType()));
        if (needsWorkspaces) {
            jdbc.query(
                    "SELECT announcement_id, workspace_id FROM announcement_workspaces",
                    rs -> {
                        UUID announcementId = rs.getObject("announcement_id", UUID.class);
                        UUID workspaceId = rs.getObject("workspace_id", UUID.class);
                        if (announcementId != null && workspaceId != null) {
                            workspacesByAnnouncement.computeIfAbsent(announcementId, ignored -> new HashSet<>()).add(workspaceId);
                        }
                    });
        }
        return rows.stream()
                .map(row -> new CachedAnnouncement(row, workspacesByAnnouncement.getOrDefault(row.id(), Set.of())))
                .toList();
    }

    private static boolean isLiveAt(AnnouncementResponse row, OffsetDateTime now) {
        if (row.publishAt() == null || row.publishAt().isAfter(now)) {
            return false;
        }
        return row.expireAt() == null || row.expireAt().isAfter(now);
    }

    @GetMapping("/admin/announcements")
    @Transactional(readOnly = true)
    public ApiResponse<List<AnnouncementResponse>> listForAdmin(
            @RequestParam(required = false) String status,
            @RequestParam(required = false) String search) {
        access.requireSystemAdmin();
        String normalizedStatus = optionalStatus(status);
        String normalizedSearch = search == null ? "" : search.trim().toLowerCase(Locale.ROOT);
        List<Object> args = new ArrayList<>();
        StringBuilder sql = new StringBuilder("""
                SELECT a.id, a.title, a.content, a.priority, a.status, a.audience_type, a.pinned,
                       a.publish_at, a.expire_at, a.created_at, a.updated_at,
                       creator.full_name AS created_by_name
                FROM announcements a
                JOIN users creator ON creator.id = a.created_by
                WHERE 1 = 1
                """);
        if (normalizedStatus != null) {
            sql.append(" AND a.status = ?");
            args.add(normalizedStatus);
        }
        if (!normalizedSearch.isEmpty()) {
            sql.append(" AND (lower(a.title) LIKE ? OR lower(a.content) LIKE ?)");
            args.add("%" + normalizedSearch + "%");
            args.add("%" + normalizedSearch + "%");
        }
        sql.append(" ORDER BY a.updated_at DESC, a.id DESC");
        return ApiResponse.success(jdbc.query(sql.toString(), this::map, args.toArray()));
    }

    @PostMapping("/admin/announcements")
    @Transactional
    public ApiResponse<AnnouncementResponse> create(@Valid @RequestBody AnnouncementRequest request) {
        User admin = access.requireCurrentActiveUser();
        access.requireSystemAdmin();
        Normalized input = normalize(request, false);
        UUID id = UUID.randomUUID();
        jdbc.update("""
                INSERT INTO announcements (id, title, content, priority, status, audience_type, pinned,
                                           publish_at, expire_at, created_by, updated_by)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """, id, input.title(), input.content(), input.priority(), input.status(), input.audience(),
                input.pinned(), timestamp(input.publishAt()), timestamp(input.expireAt()), admin.getId(), admin.getId());
        replaceWorkspaces(id, input.workspaceIds());
        evictLiveCache();
        return ApiResponse.success(find(id));
    }

    @PutMapping("/admin/announcements/{id}")
    @Transactional
    public ApiResponse<AnnouncementResponse> update(
            @PathVariable UUID id,
            @Valid @RequestBody AnnouncementRequest request) {
        User admin = access.requireCurrentActiveUser();
        access.requireSystemAdmin();
        ensureExists(id);
        Normalized input = normalize(request, false);
        jdbc.update("""
                UPDATE announcements
                SET title = ?, content = ?, priority = ?, status = ?, audience_type = ?, pinned = ?,
                    publish_at = ?, expire_at = ?, updated_by = ?, updated_at = now()
                WHERE id = ?
                """, input.title(), input.content(), input.priority(), input.status(), input.audience(),
                input.pinned(), timestamp(input.publishAt()), timestamp(input.expireAt()), admin.getId(), id);
        replaceWorkspaces(id, input.workspaceIds());
        evictLiveCache();
        return ApiResponse.success(find(id));
    }

    @PostMapping("/admin/announcements/{id}/publish")
    @Transactional
    public ApiResponse<AnnouncementResponse> publish(@PathVariable UUID id) {
        User admin = access.requireCurrentActiveUser();
        access.requireSystemAdmin();
        List<Timestamp> rows = jdbc.query(
                "SELECT expire_at FROM announcements WHERE id = ?",
                (rs, rowNum) -> rs.getTimestamp("expire_at"),
                id);
        if (rows.isEmpty()) {
            throw new BusinessException(ErrorCode.NOT_FOUND, "ANNOUNCEMENT_NOT_FOUND", "Announcement not found");
        }
        OffsetDateTime expireAt = offset(rows.getFirst());
        if (expireAt != null && !expireAt.isAfter(OffsetDateTime.now())) {
            throw new BusinessException(ErrorCode.BAD_REQUEST, "ANNOUNCEMENT_EXPIRE_IN_PAST",
                    "Expiration time must be in the future.")
                    .withFieldErrors(Map.of("expireAt", "Expiration time must be in the future."));
        }
        jdbc.update("""
                UPDATE announcements
                SET status = CASE WHEN publish_at IS NOT NULL AND publish_at > now() THEN 'SCHEDULED' ELSE 'PUBLISHED' END,
                    publish_at = coalesce(publish_at, now()), updated_by = ?, updated_at = now()
                WHERE id = ?
                """, admin.getId(), id);
        evictLiveCache();
        return ApiResponse.success(find(id));
    }

    @PostMapping("/admin/announcements/{id}/unpublish")
    @Transactional
    public ApiResponse<AnnouncementResponse> unpublish(@PathVariable UUID id) {
        User admin = access.requireCurrentActiveUser();
        access.requireSystemAdmin();
        ensureExists(id);
        jdbc.update("UPDATE announcements SET status = 'DRAFT', updated_by = ?, updated_at = now() WHERE id = ?", admin.getId(), id);
        evictLiveCache();
        return ApiResponse.success(find(id));
    }

    @DeleteMapping("/admin/announcements/{id}")
    @Transactional
    public ApiResponse<Void> delete(@PathVariable UUID id) {
        access.requireSystemAdmin();
        if (jdbc.update("DELETE FROM announcements WHERE id = ?", id) == 0) {
            throw new BusinessException(ErrorCode.NOT_FOUND, "ANNOUNCEMENT_NOT_FOUND", "Announcement not found");
        }
        evictLiveCache();
        return ApiResponse.success(null);
    }

    private AnnouncementResponse find(UUID id) {
        return jdbc.queryForObject("""
                SELECT a.id, a.title, a.content, a.priority, a.status, a.audience_type, a.pinned,
                       a.publish_at, a.expire_at, a.created_at, a.updated_at,
                       creator.full_name AS created_by_name
                FROM announcements a JOIN users creator ON creator.id = a.created_by
                WHERE a.id = ?
                """, this::map, id);
    }

    private AnnouncementResponse map(ResultSet rs, int row) throws SQLException {
        return new AnnouncementResponse(
                rs.getObject("id", UUID.class), rs.getString("title"), rs.getString("content"),
                rs.getString("priority"), rs.getString("status"), rs.getString("audience_type"),
                rs.getBoolean("pinned"), offset(rs.getTimestamp("publish_at")), offset(rs.getTimestamp("expire_at")),
                rs.getString("created_by_name"), offset(rs.getTimestamp("created_at")), offset(rs.getTimestamp("updated_at")));
    }

    private static OffsetDateTime offset(Timestamp value) {
        return value == null ? null : value.toInstant().atOffset(java.time.ZoneOffset.UTC);
    }

    private static Timestamp timestamp(OffsetDateTime value) {
        return value == null ? null : Timestamp.from(value.toInstant());
    }

    private static String roleCode(User user) {
        return user.getRole() == null ? "" : String.valueOf(user.getRole().getCode()).toUpperCase(Locale.ROOT);
    }

    private static String optionalStatus(String value) {
        if (value == null || value.isBlank()) return null;
        String normalized = value.trim().toUpperCase(Locale.ROOT);
        if (!STATUSES.contains(normalized)) {
            throw new BusinessException(ErrorCode.BAD_REQUEST, "ANNOUNCEMENT_STATUS_INVALID", "Invalid status");
        }
        return normalized;
    }

    private static Normalized normalize(AnnouncementRequest request, boolean publishing) {
        String priority = required(PRIORITIES, request.priority(), "NORMAL");
        String audience = required(AUDIENCES, request.audienceType(), "ALL");
        String status = request.status() == null || request.status().isBlank()
                ? "DRAFT" : required(STATUSES, request.status(), "DRAFT");
        if (publishing && status.equals("DRAFT")) status = "PUBLISHED";
        OffsetDateTime publishAt = request.publishAt();
        OffsetDateTime expireAt = request.expireAt();
        if ("PUBLISHED".equals(status) && publishAt == null) {
            publishAt = OffsetDateTime.now();
        }
        if ("SCHEDULED".equals(status) && (publishAt == null || !publishAt.isAfter(OffsetDateTime.now()))) {
            throw new BusinessException(ErrorCode.BAD_REQUEST, "ANNOUNCEMENT_SCHEDULE_INVALID",
                    "Scheduled publish time must be in the future.")
                    .withFieldErrors(Map.of("publishAt", "Scheduled publish time must be in the future."));
        }
        if ("DRAFT".equals(status) && publishAt != null && publishAt.isBefore(OffsetDateTime.now().minusMinutes(2))) {
            throw new BusinessException(ErrorCode.BAD_REQUEST, "ANNOUNCEMENT_SCHEDULE_INVALID",
                    "Publish time cannot be in the past.")
                    .withFieldErrors(Map.of("publishAt", "Publish time cannot be in the past."));
        }
        if (expireAt != null && publishAt != null && !expireAt.isAfter(publishAt)) {
            throw new BusinessException(ErrorCode.BAD_REQUEST, "ANNOUNCEMENT_EXPIRE_BEFORE_PUBLISH",
                    "Expiration must follow publication.")
                    .withFieldErrors(Map.of("expireAt", "Expiration must follow publication."));
        }
        if (expireAt != null && !expireAt.isAfter(OffsetDateTime.now())) {
            throw new BusinessException(ErrorCode.BAD_REQUEST, "ANNOUNCEMENT_EXPIRE_IN_PAST",
                    "Expiration time must be in the future.")
                    .withFieldErrors(Map.of("expireAt", "Expiration time must be in the future."));
        }
        List<UUID> workspaces = request.workspaceIds() == null ? List.of() : request.workspaceIds().stream().distinct().toList();
        if (audience.equals("WORKSPACE") && workspaces.isEmpty()) {
            throw new BusinessException(ErrorCode.BAD_REQUEST, "ANNOUNCEMENT_WORKSPACE_REQUIRED",
                    "Workspace audience requires at least one workspace.")
                    .withFieldErrors(Map.of("workspaceIds", "Select at least one class workspace."));
        }
        return new Normalized(request.title().trim(), request.content().trim(), priority, status, audience,
                Boolean.TRUE.equals(request.pinned()), publishAt, expireAt, workspaces);
    }

    private static String required(Set<String> allowed, String value, String fallback) {
        String result = value == null || value.isBlank() ? fallback : value.trim().toUpperCase(Locale.ROOT);
        if (!allowed.contains(result)) {
            throw new BusinessException(ErrorCode.BAD_REQUEST, "ANNOUNCEMENT_FIELD_INVALID", "Invalid announcement value");
        }
        return result;
    }

    private void replaceWorkspaces(UUID id, List<UUID> workspaceIds) {
        jdbc.update("DELETE FROM announcement_workspaces WHERE announcement_id = ?", id);
        for (UUID workspaceId : workspaceIds) {
            if (jdbc.queryForObject("SELECT count(*) FROM workspaces WHERE id = ?", Long.class, workspaceId) == 0) {
                throw new BusinessException(ErrorCode.BAD_REQUEST, "ANNOUNCEMENT_WORKSPACE_NOT_FOUND", "Workspace not found")
                        .withFieldErrors(Map.of("workspaceIds", "Selected workspace does not exist."));
            }
            jdbc.update("INSERT INTO announcement_workspaces (announcement_id, workspace_id) VALUES (?, ?)", id, workspaceId);
        }
    }

    private void ensureExists(UUID id) {
        if (jdbc.queryForObject("SELECT count(*) FROM announcements WHERE id = ?", Long.class, id) == 0) {
            throw new BusinessException(ErrorCode.NOT_FOUND, "ANNOUNCEMENT_NOT_FOUND", "Announcement not found");
        }
    }

    public record AnnouncementRequest(
            @NotBlank @Size(max = 160) String title,
            @NotBlank @Size(max = 12000) String content,
            String priority,
            String status,
            String audienceType,
            Boolean pinned,
            OffsetDateTime publishAt,
            OffsetDateTime expireAt,
            List<UUID> workspaceIds) {}

    public record AnnouncementResponse(
            UUID id, String title, String content, String priority, String status, String audienceType,
            boolean pinned, OffsetDateTime publishAt, OffsetDateTime expireAt, String createdByName,
            OffsetDateTime createdAt, OffsetDateTime updatedAt) {}

    private record Normalized(
            String title, String content, String priority, String status, String audience, boolean pinned,
            OffsetDateTime publishAt, OffsetDateTime expireAt, List<UUID> workspaceIds) {}

    private record CachedAnnouncement(AnnouncementResponse response, Set<UUID> workspaceIds) {}
}
