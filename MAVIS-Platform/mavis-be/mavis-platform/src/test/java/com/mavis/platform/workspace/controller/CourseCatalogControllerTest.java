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

    @BeforeEach
    void setUp() {
        access = mock(AccessPolicyService.class);
        jdbc = mock(JdbcTemplate.class);
        controller = new CourseCatalogController(access, jdbc);
        when(access.requireCurrentActiveUser()).thenReturn(User.builder().id(UUID.randomUUID()).build());
    }

    private static ResultSet mockCourseRow(
            UUID id,
            String code,
            String name,
            String description,
            String lecturerName,
            boolean enrolled,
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
        when(rs.getBoolean("enrolled")).thenReturn(enrolled);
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
                "Thầy Hoàng Vũ", false, "Lớp SWD392", null, 3L,
                Instant.parse("2026-11-28T10:00:00Z"));
        ResultSet rowMs = mockCourseRow(
                msId, "JAVA-MS-2026", "Kiến trúc microservices",
                "<p>Microservices với Java 21 và Docker</p>",
                "Giảng viên B", true, "Kiến trúc microservices", "INTERMEDIATE", 5L,
                Instant.parse("2026-11-29T10:00:00Z"));

        when(jdbc.query(anyString(), any(RowMapper.class), any(Object[].class))).thenAnswer(inv -> {
            RowMapper<CourseCatalogController.CatalogCourse> mapper = inv.getArgument(1);
            return List.of(mapper.mapRow(rowSwd, 0), mapper.mapRow(rowMs, 1));
        });
        when(jdbc.queryForList(anyString(), eq(String.class)))
                .thenReturn(List.of("Lớp SWD392", "Kiến trúc microservices"));

        var swdRes = controller.list("swd", null, null, "NAME", 0, 24);
        assertEquals(1L, swdRes.getData().total());
        assertEquals(List.of("Lớp SWD392"),
                swdRes.getData().items().stream().map(CourseCatalogController.CatalogCourse::title).toList());

        // Vietnamese unaccented query matches both Vietnamese title and lecturer name
        var unaccentedTitle = controller.list("kien truc", null, null, "NAME", 0, 24);
        assertEquals(1L, unaccentedTitle.getData().total());
        assertEquals("JAVA-MS-2026", unaccentedTitle.getData().items().getFirst().code());

        var unaccentedLecturer = controller.list("thay hoang", null, null, "NAME", 0, 24);
        assertEquals(1L, unaccentedLecturer.getData().total());
        assertEquals("SWD392", unaccentedLecturer.getData().items().getFirst().code());

        // Searching HTML tag or tag attribute text must not match stripped markup
        var htmlTagOnly = controller.list("<strong>", null, null, "NAME", 0, 24);
        assertEquals(0L, htmlTagOnly.getData().total());
        var htmlTagName = controller.list("strong", null, null, "NAME", 0, 24);
        assertEquals(0L, htmlTagName.getData().total());
    }
}
