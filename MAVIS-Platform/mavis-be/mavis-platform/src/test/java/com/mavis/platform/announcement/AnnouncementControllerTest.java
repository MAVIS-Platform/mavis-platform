package com.mavis.platform.announcement;

import com.mavis.common.entity.Role;
import com.mavis.common.entity.User;
import com.mavis.common.exception.BusinessException;
import com.mavis.common.exception.ErrorCode;
import com.mavis.common.security.AccessPolicyService;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;

import java.time.OffsetDateTime;
import java.util.List;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

class AnnouncementControllerTest {

    private AccessPolicyService access;
    private JdbcTemplate jdbc;
    private AnnouncementController controller;

    @BeforeEach
    void setUp() {
        access = mock(AccessPolicyService.class);
        jdbc = mock(JdbcTemplate.class);
        controller = new AnnouncementController(access, jdbc);
        User admin = User.builder()
                .id(UUID.randomUUID())
                .role(Role.builder().code("SYSTEM_ADMIN").build())
                .status("ACTIVE")
                .build();
        when(access.requireCurrentActiveUser()).thenReturn(admin);
    }

    @Test
    void rejectsInvalidScheduleExpireWorkspaceAndMissingAnnouncementWithBusinessException() {
        OffsetDateTime future = OffsetDateTime.now().plusHours(4);
        OffsetDateTime earlier = future.minusHours(2);

        var expireBeforePublish = new AnnouncementController.AnnouncementRequest(
                "Title", "Body", "NORMAL", "SCHEDULED", "ALL", false, future, earlier, List.of());
        assertThatThrownBy(() -> controller.create(expireBeforePublish))
                .isInstanceOf(BusinessException.class)
                .satisfies(ex -> {
                    BusinessException be = (BusinessException) ex;
                    assertThat(be.getErrorCode()).isEqualTo(ErrorCode.BAD_REQUEST);
                    assertThat(be.getStableCode()).isEqualTo("ANNOUNCEMENT_EXPIRE_BEFORE_PUBLISH");
                    assertThat(be.getFieldErrors()).containsKey("expireAt");
                });

        var pastSchedule = new AnnouncementController.AnnouncementRequest(
                "Title", "Body", "NORMAL", "SCHEDULED", "ALL", false, OffsetDateTime.now().minusHours(1), null, List.of());
        assertThatThrownBy(() -> controller.create(pastSchedule))
                .isInstanceOf(BusinessException.class)
                .satisfies(ex -> {
                    BusinessException be = (BusinessException) ex;
                    assertThat(be.getStableCode()).isEqualTo("ANNOUNCEMENT_SCHEDULE_INVALID");
                    assertThat(be.getFieldErrors()).containsKey("publishAt");
                });

        var missingWorkspaces = new AnnouncementController.AnnouncementRequest(
                "Title", "Body", "NORMAL", "DRAFT", "WORKSPACE", false, null, null, List.of());
        assertThatThrownBy(() -> controller.create(missingWorkspaces))
                .isInstanceOf(BusinessException.class)
                .satisfies(ex -> {
                    BusinessException be = (BusinessException) ex;
                    assertThat(be.getStableCode()).isEqualTo("ANNOUNCEMENT_WORKSPACE_REQUIRED");
                    assertThat(be.getFieldErrors()).containsKey("workspaceIds");
                });

        assertThatThrownBy(() -> controller.listForAdmin("NOT_A_STATUS", null))
                .isInstanceOf(BusinessException.class)
                .satisfies(ex -> assertThat(((BusinessException) ex).getStableCode()).isEqualTo("ANNOUNCEMENT_STATUS_INVALID"));

        UUID missingId = UUID.randomUUID();
        when(jdbc.update(anyString(), eq(missingId))).thenReturn(0);
        assertThatThrownBy(() -> controller.delete(missingId))
                .isInstanceOf(BusinessException.class)
                .satisfies(ex -> {
                    BusinessException be = (BusinessException) ex;
                    assertThat(be.getErrorCode()).isEqualTo(ErrorCode.NOT_FOUND);
                    assertThat(be.getStableCode()).isEqualTo("ANNOUNCEMENT_NOT_FOUND");
                });
    }

    @Test
    void rejectsPastExpirationOnCreateWithoutPublishAtAndOnPublish() {
        var pastExpireOnCreate = new AnnouncementController.AnnouncementRequest(
                "Title", "Body", "NORMAL", "DRAFT", "ALL", false, null, OffsetDateTime.now().minusMinutes(10), List.of());
        assertThatThrownBy(() -> controller.create(pastExpireOnCreate))
                .isInstanceOf(BusinessException.class)
                .satisfies(ex -> {
                    BusinessException be = (BusinessException) ex;
                    assertThat(be.getErrorCode()).isEqualTo(ErrorCode.BAD_REQUEST);
                    assertThat(be.getStableCode()).isEqualTo("ANNOUNCEMENT_EXPIRE_IN_PAST");
                    assertThat(be.getFieldErrors()).containsKey("expireAt");
                });

        UUID id = UUID.randomUUID();
        when(jdbc.query(
                eq("SELECT expire_at FROM announcements WHERE id = ?"),
                org.mockito.ArgumentMatchers.<org.springframework.jdbc.core.RowMapper<java.sql.Timestamp>>any(),
                eq(id)))
                .thenReturn(List.of(java.sql.Timestamp.from(OffsetDateTime.now().minusMinutes(5).toInstant())));
        assertThatThrownBy(() -> controller.publish(id))
                .isInstanceOf(BusinessException.class)
                .satisfies(ex -> {
                    BusinessException be = (BusinessException) ex;
                    assertThat(be.getErrorCode()).isEqualTo(ErrorCode.BAD_REQUEST);
                    assertThat(be.getStableCode()).isEqualTo("ANNOUNCEMENT_EXPIRE_IN_PAST");
                });
    }
}
