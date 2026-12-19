package com.mavis.platform.workspace.controller;

import com.mavis.common.entity.User;
import com.mavis.common.security.AccessPolicyService;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.RowMapper;

import java.sql.ResultSet;
import java.sql.Timestamp;
import java.time.Instant;
import java.util.List;
import java.util.UUID;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

class CourseCatalogControllerTest {
    private AccessPolicyService access;
    private JdbcTemplate jdbc;
    private CourseCatalogController controller;
    private UUID userId;

    @BeforeEach
    void setUp() {
        CourseCatalogController.evictCatalogCache();
        access = mock(AccessPolicyService.class);
        jdbc = mock(JdbcTemplate.class);
        controller = new CourseCatalogController(access, jdbc);
        userId = UUID.randomUUID();
        when(access.requireCurrentActiveUser()).thenReturn(User.builder().id(userId).build());
    }

    private static ResultSet mockCourseRow(
            UUID id,
            String code,
            String name,
            String description,
            String lecturerName,
            String category,
            String difficultyLevel,
            long labCount,
            Instant createdAt) throws Exception {
        ResultSet rs = mock(ResultSet.class);
        when(rs.getObject("id", UUID.class)).thenReturn(id);
        when(rs.getString("code")).thenReturn(code);
        when(rs.getString("name")).thenReturn(name);
        when(rs.getString("description")).thenReturn(description);
        when(rs.getString("lecturer_name")).thenReturn(lecturerName);
        when(rs.getString("category")).thenReturn(category);
        when(rs.getString("difficulty_level")).thenReturn(difficultyLevel);
        when(rs.getLong("lab_count")).thenReturn(labCount);
        when(rs.getTimestamp("created_at")).thenReturn(Timestamp.from(createdAt));
        return rs;
    }

    @Test
    @SuppressWarnings("unchecked")
    void searchFiltersAccuratelyWithVietnameseNormalizationAndExcludesUnrelatedCourses() throws Exception {
        UUID swdId = UUID.randomUUID();
        UUID msId = UUID.randomUUID();

        ResultSet rowSwd = mockCourseRow(
                swdId, "SWD392", "Lớp SWD392",
                "<p>Software Architecture & Design</p>",
                "Thầy Hoàng Vũ", "Lớp SWD392", null, 3L,
                Instant.parse("2026-11-28T10:00:00Z"));
        ResultSet rowMs = mockCourseRow(
                msId, "JAVA-MS-2026", "Kiến trúc microservices",
                "<p>Microservices với Java 21 và Docker</p>",
                "Giảng viên B", "Kiến trúc microservices", "INTERMEDIATE", 5L,
                Instant.parse("2026-11-29T10:00:00Z"));

        when(jdbc.query(anyString(), any(RowMapper.class))).thenAnswer(inv -> {
            RowMapper<CourseCatalogController.CatalogCourse> mapper = inv.getArgument(1);
            return List.of(mapper.mapRow(rowSwd, 0), mapper.mapRow(rowMs, 1));
        });
        when(jdbc.queryForList(anyString(), eq(UUID.class), eq(userId))).thenReturn(List.of(msId));

        var swdRes = controller.list("swd", null, null, "NAME", 0, 24);
        assertEquals(1L, swdRes.getData().total());
        assertFalse(swdRes.getData().items().getFirst().enrolled());
        assertEquals(List.of("Lớp SWD392"),
                swdRes.getData().items().stream().map(CourseCatalogController.CatalogCourse::title).toList());

        // Vietnamese unaccented query matches both Vietnamese title and lecturer name and overlays enrolled flag
        var unaccentedTitle = controller.list("kien truc", null, null, "NAME", 0, 24);
        assertEquals(1L, unaccentedTitle.getData().total());
        assertEquals("JAVA-MS-2026", unaccentedTitle.getData().items().getFirst().code());
        assertTrue(unaccentedTitle.getData().items().getFirst().enrolled());

        var unaccentedLecturer = controller.list("thay hoang", null, null, "NAME", 0, 24);
        assertEquals(1L, unaccentedLecturer.getData().total());
        assertEquals("SWD392", unaccentedLecturer.getData().items().getFirst().code());

        // Searching HTML tag or tag attribute text must not match stripped markup
        var htmlTagOnly = controller.list("<strong>", null, null, "NAME", 0, 24);
        assertEquals(0L, htmlTagOnly.getData().total());
        var htmlTagName = controller.list("strong", null, null, "NAME", 0, 24);
        assertEquals(0L, htmlTagName.getData().total());

        // Base catalog query is cached across calls; eviction triggers a fresh load
        verify(jdbc, times(1)).query(anyString(), any(RowMapper.class));
        CourseCatalogController.evictCatalogCache();
        controller.list("swd", null, null, "NAME", 0, 24);
        verify(jdbc, times(2)).query(anyString(), any(RowMapper.class));
    }

    @Test
    @SuppressWarnings("unchecked")
    void catalogExcludesQaCoursesUsesFixedTopicsAndPaginatesNinePerPage() throws Exception {
        ResultSet rowJava = mockCourseRow(
                UUID.randomUUID(), "JAVA-MS-2026", "Java 21 Spring Microservices",
                "Spring Boot 3 and Docker", "Thầy Hoàng", "ignored", "INTERMEDIATE", 5L,
                Instant.parse("2026-11-29T10:00:00Z"));
        ResultSet rowCsharp = mockCourseRow(
                UUID.randomUUID(), "CSHARP-2026", "C# & .NET 8 Microservices",
                "ASP.NET Core architecture", "Cô Lan", "ignored", "BEGINNER", 4L,
                Instant.parse("2026-11-28T10:00:00Z"));
        ResultSet rowQaAuto = mockCourseRow(
                UUID.randomUUID(), "QA-REPO-123", "[QA-AUTO] Pinned curated repository analysis",
                "Temporary QA", "QA Bot", "ignored", null, 1L,
                Instant.parse("2026-11-30T10:00:00Z"));

        when(jdbc.query(anyString(), any(RowMapper.class))).thenAnswer(inv -> {
            RowMapper<CourseCatalogController.CatalogCourse> mapper = inv.getArgument(1);
            return List.of(mapper.mapRow(rowJava, 0), mapper.mapRow(rowCsharp, 1), mapper.mapRow(rowQaAuto, 2));
        });
        when(jdbc.queryForList(anyString(), eq(UUID.class), eq(userId))).thenReturn(List.of());

        var all = controller.list("", null, null, "NEWEST", 0, 9);
        assertEquals(2L, all.getData().total());
        assertEquals(CourseCatalogController.FIXED_TOPICS, all.getData().categories());
        assertEquals(List.of("JAVA-MS-2026", "CSHARP-2026"),
                all.getData().items().stream().map(CourseCatalogController.CatalogCourse::code).toList());

        var javaOnly = controller.list("", "JAVA_SPRING", null, "NEWEST", 0, 9);
        assertEquals(1L, javaOnly.getData().total());
        assertEquals("JAVA-MS-2026", javaOnly.getData().items().getFirst().code());

        var csharpOnly = controller.list("", "CSHARP_DOTNET", null, "NEWEST", 0, 9);
        assertEquals(1L, csharpOnly.getData().total());
        assertEquals("CSHARP-2026", csharpOnly.getData().items().getFirst().code());

        var msBoth = controller.list("", "MICROSERVICES_C4", null, "NEWEST", 0, 9);
        assertEquals(2L, msBoth.getData().total());
    }
}
