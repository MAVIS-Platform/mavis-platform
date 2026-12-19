package com.mavis.platform.workspace.controller;

import com.github.benmanes.caffeine.cache.Cache;
import com.github.benmanes.caffeine.cache.Caffeine;
import com.mavis.common.dto.ApiResponse;
import com.mavis.common.entity.User;
import com.mavis.common.security.AccessPolicyService;
import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.server.ResponseStatusException;

import java.sql.ResultSet;
import java.sql.SQLException;
import java.text.Normalizer;
import java.time.Duration;
import java.util.*;

/** Public-to-authenticated-users course listing for MAVIS All Courses.
 * A course remains a workspace; this endpoint never changes the existing
 * roadmap or enrollment workflow. */
@RestController
@RequestMapping("/api/v1/courses")
public class CourseCatalogController {
    private static final Set<String> DIFFICULTIES = Set.of("BEGINNER", "INTERMEDIATE", "ADVANCED");
    private static final Set<String> SORTS = Set.of("NAME", "NEWEST");
    static final List<String> FIXED_TOPICS = List.of("JAVA_SPRING", "CSHARP_DOTNET", "MICROSERVICES_C4");
    private static final String BASE_CATALOG_CACHE_KEY = "all-active";
    private static final Cache<String, List<CatalogCourse>> BASE_CATALOG_CACHE = Caffeine.newBuilder()
            .expireAfterWrite(Duration.ofSeconds(60))
            .maximumSize(4)
            .build();

    private static final String COURSE_DIFFICULTY = """
            CASE
              WHEN lower(w.name) LIKE '%advanced%' OR lower(w.name) LIKE '%nâng cao%' THEN 'ADVANCED'
              WHEN lower(w.name) LIKE '%intermediate%' OR lower(w.name) LIKE '%trung cấp%' THEN 'INTERMEDIATE'
              WHEN lower(w.name) LIKE '%beginner%' OR lower(w.name) LIKE '%fundamental%'
                   OR lower(w.name) LIKE '%basic%' OR lower(w.name) LIKE '%cơ bản%' THEN 'BEGINNER'
              ELSE NULL
            END
            """;
    private static final String BASE_CATALOG_SQL = """
            SELECT w.id, w.code, w.name, w.description, w.created_at,
                   lecturer.full_name AS lecturer_name,
                   btrim(w.name) AS category,
                   """ + COURSE_DIFFICULTY + """
                   AS difficulty_level,
                   (SELECT count(*) FROM assignments a WHERE a.workspace_id = w.id AND a.lab_order IS NOT NULL) AS lab_count
            FROM workspaces w
            JOIN users lecturer ON lecturer.id = w.created_by
            WHERE w.course_mode = true AND w.status = 'ACTIVE'
            ORDER BY lower(w.name) ASC, w.id ASC
            """;

    private static final Comparator<CatalogCourse> BY_NAME = Comparator
            .comparing((CatalogCourse c) -> c.title() == null ? "" : c.title().toLowerCase(Locale.ROOT))
            .thenComparing(CatalogCourse::workspaceId, Comparator.nullsLast(Comparator.naturalOrder()));
    private static final Comparator<CatalogCourse> BY_NEWEST = Comparator
            .comparing(CatalogCourse::createdAt, Comparator.nullsLast(Comparator.reverseOrder()))
            .thenComparing(CatalogCourse::workspaceId, Comparator.nullsLast(Comparator.reverseOrder()));

    private final AccessPolicyService access;
    private final JdbcTemplate jdbc;

    public CourseCatalogController(AccessPolicyService access, JdbcTemplate jdbc) {
        this.access = access;
        this.jdbc = jdbc;
    }

    public static void evictCatalogCache() {
        BASE_CATALOG_CACHE.invalidateAll();
    }

    @GetMapping
    @Transactional(readOnly = true)
    public ApiResponse<CatalogResponse> list(
            @RequestParam(defaultValue = "") String q,
            @RequestParam(required = false) String category,
            @RequestParam(required = false) String difficulty,
            @RequestParam(defaultValue = "NAME") String sort,
            @RequestParam(defaultValue = "0") @Min(0) int page,
            @RequestParam(defaultValue = "24") @Min(1) @Max(48) int size) {
        User user = access.requireCurrentActiveUser();
        String normalizedDifficulty = optionalDifficulty(difficulty);
        String normalizedSort = optionalSort(sort);
        String normalizedQuery = normalizeText(q, false);
        String selectedCategory = category == null ? "" : category.trim().toUpperCase(Locale.ROOT);

        List<CatalogCourse> baseCatalog = BASE_CATALOG_CACHE.get(BASE_CATALOG_CACHE_KEY, key -> loadBaseCatalog());
        List<UUID> enrolledRows = jdbc.queryForList(
                "SELECT workspace_id FROM workspace_members WHERE user_id = ?",
                UUID.class,
                user.getId());
        Set<UUID> enrolledIds = enrolledRows == null || enrolledRows.isEmpty()
                ? Set.of()
                : new HashSet<>(enrolledRows);

        List<CatalogCourse> allMatching = baseCatalog.stream()
                .filter(course -> normalizedDifficulty == null
                        || course.difficulties().stream().anyMatch(d -> d.equalsIgnoreCase(normalizedDifficulty)))
                .filter(course -> selectedCategory.isEmpty()
                        || course.categories().stream().anyMatch(c -> c.equalsIgnoreCase(selectedCategory)))
                .filter(course -> matchesQuery(normalizedQuery, course))
                .sorted(normalizedSort.equals("NEWEST") ? BY_NEWEST : BY_NAME)
                .map(course -> enrolledIds.contains(course.workspaceId())
                        ? new CatalogCourse(course.workspaceId(), course.code(), course.title(), course.description(),
                        course.lecturerName(), true, course.categories(), course.difficulties(),
                        course.labCount(), course.createdAt())
                        : course)
                .toList();

        long total = allMatching.size();
        int fromIndex = Math.min(page * size, allMatching.size());
        int toIndex = Math.min(fromIndex + size, allMatching.size());
        List<CatalogCourse> items = allMatching.subList(fromIndex, toIndex);

        return ApiResponse.success(new CatalogResponse(items, total, page, size, FIXED_TOPICS));
    }

    private List<CatalogCourse> loadBaseCatalog() {
        List<CatalogCourse> rows = jdbc.query(BASE_CATALOG_SQL, this::map);
        return rows.stream()
                .filter(course -> !isQaOrInternalCourse(course))
                .toList();
    }

    static boolean isQaOrInternalCourse(CatalogCourse course) {
        String title = course.title() == null ? "" : course.title().trim().toLowerCase(Locale.ROOT);
        String code = course.code() == null ? "" : course.code().trim().toLowerCase(Locale.ROOT);
        return title.startsWith("[qa")
                || title.startsWith("qa-")
                || title.startsWith("qa ")
                || code.startsWith("qa-repo-")
                || code.startsWith("qa-bm")
                || code.startsWith("qapass")
                || code.startsWith("[qa");
    }

    static List<String> classifyTopics(String title, String code, String description) {
        String raw = String.join(" ",
                title == null ? "" : title,
                code == null ? "" : code,
                description == null ? "" : description.replaceAll("<[^>]+>", " "))
                .toLowerCase(Locale.ROOT);
        String normalized = normalizeText(raw, true);
        List<String> topics = new ArrayList<>();
        if (containsAny(normalized, "java", "spring", "maven", "gradle", "jvm", "hibernate", "moc huong")) {
            topics.add("JAVA_SPRING");
        }
        if (raw.contains("c#") || raw.contains(".net")
                || containsAny(normalized, "csharp", "dotnet", "aspnet", "ef core", "blazor", "bookstore", "eshop")) {
            topics.add("CSHARP_DOTNET");
        }
        if (containsAny(normalized, "microservice", "c4", "c1", "c2", "c3", "ddd", "saga", "kafka",
                "gateway", "docker", "otel", "opentelemetry", "architecture", "kien truc", "swd", "hypermesh", "omnishop", "modulith")) {
            topics.add("MICROSERVICES_C4");
        }
        return topics;
    }

    private static boolean containsAny(String text, String... keywords) {
        for (String keyword : keywords) {
            if (text.contains(keyword)) {
                return true;
            }
        }
        return false;
    }

    static String normalizeSearchText(String value) {
        return normalizeText(value, true);
    }

    static String normalizeText(String value, boolean stripHtml) {
        if (value == null || value.isBlank()) {
            return "";
        }
        String prepared = value
                .replace("&nbsp;", " ")
                .replace("&amp;", "&")
                .replace("&lt;", "<")
                .replace("&gt;", ">")
                .replace("&quot;", "\"")
                .replace("&#39;", "'")
                .replace("&#x27;", "'");
        if (stripHtml) {
            prepared = prepared.replaceAll("<[^>]+>", " ");
        }
        String decomposed = Normalizer.normalize(prepared, Normalizer.Form.NFD);
        String noMarks = decomposed.replaceAll("\\p{M}+", "");
        return noMarks.replace('đ', 'd').replace('Đ', 'D')
                .toLowerCase(Locale.ROOT)
                .replaceAll("\\s+", " ")
                .trim();
    }

    static boolean matchesQuery(String normalizedQuery, CatalogCourse course) {
        if (normalizedQuery == null || normalizedQuery.isBlank()) {
            return true;
        }
        String haystack = String.join(" ",
                normalizeSearchText(course.title()),
                normalizeSearchText(course.code()),
                normalizeSearchText(course.description()),
                normalizeSearchText(course.lecturerName()))
                .replaceAll("\\s+", " ")
                .trim();
        if (haystack.isEmpty()) {
            return false;
        }
        for (String token : normalizedQuery.split(" ")) {
            if (!token.isEmpty() && !haystack.contains(token)) {
                return false;
            }
        }
        return true;
    }

    private CatalogCourse map(ResultSet rs, int row) throws SQLException {
        String difficulty = rs.getString("difficulty_level");
        String code = rs.getString("code");
        String title = rs.getString("name");
        String description = rs.getString("description");
        return new CatalogCourse(
                rs.getObject("id", UUID.class), code, title,
                description, rs.getString("lecturer_name"), false,
                classifyTopics(title, code, description),
                difficulty == null ? List.of() : List.of(difficulty), rs.getLong("lab_count"),
                rs.getTimestamp("created_at").toInstant().toString());
    }

    private static String optionalDifficulty(String value) {
        if (value == null || value.isBlank()) return null;
        String normalized = value.trim().toUpperCase(Locale.ROOT);
        if (!DIFFICULTIES.contains(normalized)) throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Invalid difficulty");
        return normalized;
    }

    private static String optionalSort(String value) {
        String normalized = value == null || value.isBlank() ? "NAME" : value.trim().toUpperCase(Locale.ROOT);
        if (!SORTS.contains(normalized)) throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Invalid sort");
        return normalized;
    }

    public record CatalogResponse(List<CatalogCourse> items, long total, int page, int size, List<String> categories) {}
    public record CatalogCourse(UUID workspaceId, String code, String title, String description, String lecturerName,
                                boolean enrolled, List<String> categories, List<String> difficulties,
                                long labCount, String createdAt) {}
}
