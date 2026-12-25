package com.mavis.platform.security.jwt;

import com.mavis.common.entity.Role;
import com.mavis.common.entity.User;
import com.mavis.common.exception.AuthErrorCode;
import com.mavis.common.exception.AuthException;
import com.mavis.common.repository.UserRepository;
import com.mavis.common.utils.HashUtils;
import com.mavis.platform.auth.dto.AuthResponse;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.RowMapper;

import java.nio.charset.StandardCharsets;
import java.sql.ResultSet;
import java.time.Duration;
import java.time.OffsetDateTime;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicLong;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

class RefreshSessionServiceTest {
    private JdbcTemplate jdbc;
    private UserRepository users;
    private JwtUtil jwt;
    private AtomicLong nanos;
    private RefreshSessionService service;
    private UUID userId;
    private UUID familyId;
    private User activeUser;

    @BeforeEach
    void setUp() {
        jdbc = mock(JdbcTemplate.class);
        users = mock(UserRepository.class);
        jwt = mock(JwtUtil.class);
        nanos = new AtomicLong(0L);
        service = new RefreshSessionService(jdbc, users, jwt, nanos::get);
        userId = UUID.randomUUID();
        familyId = UUID.randomUUID();
        activeUser = User.builder()
                .id(userId)
                .email("member@example.invalid")
                .fullName("Test Member")
                .role(Role.builder().code("STUDENT").build())
                .status("ACTIVE")
                .build();
        when(users.findById(userId)).thenReturn(Optional.of(activeUser));
        when(jwt.generateToken(activeUser.getEmail(), userId, "STUDENT")).thenReturn("jwt-next-1");
    }

    private void stubSessionRow(String rawToken, UUID rowFamilyId, OffsetDateTime revokedAt, String revokedReason, OffsetDateTime expiresAt) {
        String digest = HashUtils.sha256Hex(rawToken.getBytes(StandardCharsets.UTF_8));
        when(jdbc.query(contains("FROM refresh_sessions WHERE token_digest=? FOR UPDATE"), any(RowMapper.class), eq(digest)))
                .thenAnswer(invocation -> {
                    RowMapper<?> mapper = invocation.getArgument(1);
                    ResultSet rs = mock(ResultSet.class);
                    when(rs.getObject("user_id", UUID.class)).thenReturn(userId);
                    when(rs.getObject("family_id", UUID.class)).thenReturn(rowFamilyId);
                    when(rs.getObject("revoked_at", OffsetDateTime.class)).thenReturn(revokedAt);
                    when(rs.getString("revoked_reason")).thenReturn(revokedReason);
                    when(rs.getObject("expires_at", OffsetDateTime.class)).thenReturn(expiresAt);
                    return List.of(mapper.mapRow(rs, 0));
                });
    }

    private void stubRevokeFamilyLookup(String rawToken, UUID rowFamilyId) {
        String digest = HashUtils.sha256Hex(rawToken.getBytes(StandardCharsets.UTF_8));
        when(jdbc.query(eq("SELECT family_id FROM refresh_sessions WHERE token_digest=?"), any(RowMapper.class), eq(digest)))
                .thenAnswer(invocation -> {
                    RowMapper<?> mapper = invocation.getArgument(1);
                    ResultSet rs = mock(ResultSet.class);
                    when(rs.getObject("family_id", UUID.class)).thenReturn(rowFamilyId);
                    return List.of(mapper.mapRow(rs, 0));
                });
    }

    @Test
    void validRotationRevokesOldRowAndIssuesNewRefreshTokenInSameFamily() {
        String oldToken = "old-refresh-token-1";
        String oldDigest = HashUtils.sha256Hex(oldToken.getBytes(StandardCharsets.UTF_8));
        stubSessionRow(oldToken, familyId, null, null, OffsetDateTime.now().plusDays(1));

        AuthResponse response = service.rotate(oldToken);

        assertEquals("jwt-next-1", response.getToken());
        assertNotNull(response.getRefreshToken());
        assertNotEquals(oldToken, response.getRefreshToken());
        verify(jdbc).update(
                "UPDATE refresh_sessions SET revoked_at=now(), revoked_reason=? WHERE token_digest=?",
                RefreshSessionService.REASON_ROTATED, oldDigest);
        verify(jdbc).update(contains("INSERT INTO refresh_sessions(user_id,family_id,token_digest,expires_at)"),
                eq(userId), eq(familyId), anyString());
    }

    @Test
    void replayingRotatedTokenWithinGraceWindowReturnsSameTokensWithoutNewIssue() {
        String oldToken = "old-refresh-token-grace";
        stubSessionRow(oldToken, familyId, null, null, OffsetDateTime.now().plusDays(1));
        AuthResponse first = service.rotate(oldToken);

        nanos.addAndGet(Duration.ofMillis(200).toNanos());
        stubSessionRow(oldToken, familyId, OffsetDateTime.now(), RefreshSessionService.REASON_ROTATED, OffsetDateTime.now().plusDays(1));
        AuthResponse replay = service.rotate(oldToken);

        assertEquals(first.getToken(), replay.getToken());
        assertEquals(first.getRefreshToken(), replay.getRefreshToken());
        verify(jdbc, times(1)).update(contains("INSERT INTO refresh_sessions"), eq(userId), eq(familyId), anyString());
        verify(jdbc, never()).update(contains("REFRESH_TOKEN_REUSE_DETECTED"), any(), any(), any(), any());
    }

    @Test
    void replayingRotatedTokenAfterGraceRevokesOnlyItsFamilyNotUserSessions() {
        String oldToken = "old-refresh-token-expired-grace";
        stubSessionRow(oldToken, familyId, null, null, OffsetDateTime.now().plusDays(1));
        service.rotate(oldToken);

        nanos.addAndGet(Duration.ofSeconds(16).toNanos());
        stubSessionRow(oldToken, familyId, OffsetDateTime.now().minusSeconds(16), RefreshSessionService.REASON_ROTATED, OffsetDateTime.now().plusDays(1));

        AuthException ex = assertThrows(AuthException.class, () -> service.rotate(oldToken));
        assertEquals(AuthErrorCode.LOGIN_CREDENTIALS, ex.getAuthErrorCode());
        verify(jdbc).update(
                "UPDATE refresh_sessions SET revoked_at=coalesce(revoked_at,now()), revoked_reason=coalesce(revoked_reason,?) WHERE family_id=? AND revoked_at IS NULL",
                RefreshSessionService.REASON_REUSE_DETECTED, familyId);
        verify(jdbc, never()).update(
                contains("WHERE user_id=? AND revoked_at IS NULL"), any(), any());
        verify(jdbc).update(
                "INSERT INTO audit_logs(actor_id, action, target_type, target_id) VALUES (?, ?, ?, ?)",
                userId, "REFRESH_TOKEN_REUSE_DETECTED", "USER", userId);
    }

    @Test
    void replayingLoggedOutTokenRejectsWithoutRevokingOtherDevicesOrAuditingReuse() {
        String loggedOutToken = "logged-out-token-replay";
        stubSessionRow(loggedOutToken, familyId, OffsetDateTime.now().minusSeconds(1), RefreshSessionService.REASON_LOGOUT, OffsetDateTime.now().plusDays(1));

        AuthException ex = assertThrows(AuthException.class, () -> service.rotate(loggedOutToken));
        assertEquals(AuthErrorCode.LOGIN_CREDENTIALS, ex.getAuthErrorCode());
        verify(jdbc, never()).update(contains("WHERE user_id=? AND revoked_at IS NULL"), any(), any());
        verify(jdbc, never()).update(contains("WHERE family_id=? AND revoked_at IS NULL"), any(), any());
        verify(jdbc, never()).update(contains("REFRESH_TOKEN_REUSE_DETECTED"), any(), any(), any(), any());
    }

    @Test
    void explicitLogoutMarksTokenLoggedOutAndRevokesSameFamilyOnly() {
        String oldToken = "old-refresh-token-revoked";
        stubSessionRow(oldToken, familyId, null, null, OffsetDateTime.now().plusDays(1));
        AuthResponse first = service.rotate(oldToken);
        String newDigest = HashUtils.sha256Hex(first.getRefreshToken().getBytes(StandardCharsets.UTF_8));
        stubRevokeFamilyLookup(first.getRefreshToken(), familyId);

        service.revoke(first.getRefreshToken());
        verify(jdbc).update(
                "UPDATE refresh_sessions SET revoked_at=coalesce(revoked_at,now()), revoked_reason=? WHERE token_digest=?",
                RefreshSessionService.REASON_LOGOUT, newDigest);
        verify(jdbc).update(
                "UPDATE refresh_sessions SET revoked_at=coalesce(revoked_at,now()), revoked_reason=coalesce(revoked_reason,?) WHERE family_id=? AND revoked_at IS NULL",
                RefreshSessionService.REASON_LOGOUT, familyId);
        verify(jdbc, never()).update(contains("WHERE user_id=? AND revoked_at IS NULL"), any(), any());

        nanos.addAndGet(Duration.ofMillis(500).toNanos());
        stubSessionRow(oldToken, familyId, OffsetDateTime.now(), RefreshSessionService.REASON_ROTATED, OffsetDateTime.now().plusDays(1));
        assertThrows(AuthException.class, () -> service.rotate(oldToken));
    }

    @Test
    void revokeAllForUserRevokesAllActiveRowsWithUserRevokedReason() {
        service.revokeAllForUser(userId);
        verify(jdbc).update(
                "UPDATE refresh_sessions SET revoked_at=coalesce(revoked_at,now()), revoked_reason=coalesce(revoked_reason,?) WHERE user_id=? AND revoked_at IS NULL",
                RefreshSessionService.REASON_USER_REVOKED, userId);
    }

    @Test
    void lockedUserIsRejectedEvenDuringGraceWindow() {
        String oldToken = "old-refresh-token-locked";
        stubSessionRow(oldToken, familyId, null, null, OffsetDateTime.now().plusDays(1));
        service.rotate(oldToken);

        activeUser.setStatus("LOCKED");
        nanos.addAndGet(Duration.ofMillis(300).toNanos());
        stubSessionRow(oldToken, familyId, OffsetDateTime.now(), RefreshSessionService.REASON_ROTATED, OffsetDateTime.now().plusDays(1));

        AuthException ex = assertThrows(AuthException.class, () -> service.rotate(oldToken));
        assertEquals(AuthErrorCode.LOGIN_LOCKED, ex.getAuthErrorCode());
    }
}
