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
    private User activeUser;

    @BeforeEach
    void setUp() {
        jdbc = mock(JdbcTemplate.class);
        users = mock(UserRepository.class);
        jwt = mock(JwtUtil.class);
        nanos = new AtomicLong(0L);
        service = new RefreshSessionService(jdbc, users, jwt, nanos::get);
        userId = UUID.randomUUID();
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

    private void stubSessionRow(String rawToken, OffsetDateTime revokedAt, OffsetDateTime expiresAt) {
        String digest = HashUtils.sha256Hex(rawToken.getBytes(StandardCharsets.UTF_8));
        when(jdbc.query(contains("FROM refresh_sessions WHERE token_digest=? FOR UPDATE"), any(RowMapper.class), eq(digest)))
                .thenAnswer(invocation -> {
                    RowMapper<?> mapper = invocation.getArgument(1);
                    ResultSet rs = mock(ResultSet.class);
                    when(rs.getObject("user_id", UUID.class)).thenReturn(userId);
                    when(rs.getObject("revoked_at", OffsetDateTime.class)).thenReturn(revokedAt);
                    when(rs.getObject("expires_at", OffsetDateTime.class)).thenReturn(expiresAt);
                    return List.of(mapper.mapRow(rs, 0));
                });
    }

    @Test
    void validRotationRevokesOldRowAndIssuesNewRefreshToken() {
        String oldToken = "old-refresh-token-1";
        String oldDigest = HashUtils.sha256Hex(oldToken.getBytes(StandardCharsets.UTF_8));
        stubSessionRow(oldToken, null, OffsetDateTime.now().plusDays(1));

        AuthResponse response = service.rotate(oldToken);

        assertEquals("jwt-next-1", response.getToken());
        assertNotNull(response.getRefreshToken());
        assertNotEquals(oldToken, response.getRefreshToken());
        verify(jdbc).update("UPDATE refresh_sessions SET revoked_at=now() WHERE token_digest=?", oldDigest);
        verify(jdbc).update(contains("INSERT INTO refresh_sessions"), eq(userId), anyString());
    }

    @Test
    void replayingRotatedTokenWithinGraceWindowReturnsSameTokensWithoutNewIssue() {
        String oldToken = "old-refresh-token-grace";
        stubSessionRow(oldToken, null, OffsetDateTime.now().plusDays(1));
        AuthResponse first = service.rotate(oldToken);

        // Simulate a concurrent tab arriving 200ms after DB revoked oldToken.
        nanos.addAndGet(Duration.ofMillis(200).toNanos());
        stubSessionRow(oldToken, OffsetDateTime.now(), OffsetDateTime.now().plusDays(1));
        AuthResponse replay = service.rotate(oldToken);

        assertEquals(first.getToken(), replay.getToken());
        assertEquals(first.getRefreshToken(), replay.getRefreshToken());
        verify(jdbc, times(1)).update(contains("INSERT INTO refresh_sessions"), eq(userId), anyString());
        verify(jdbc, never()).update(contains("REFRESH_TOKEN_REUSE_DETECTED"), any(), any(), any(), any());
    }

    @Test
    void replayingRotatedTokenAfterGraceWindowTriggersReuseRevocationAndAudit() {
        String oldToken = "old-refresh-token-expired-grace";
        stubSessionRow(oldToken, null, OffsetDateTime.now().plusDays(1));
        service.rotate(oldToken);

        nanos.addAndGet(Duration.ofSeconds(16).toNanos());
        stubSessionRow(oldToken, OffsetDateTime.now().minusSeconds(16), OffsetDateTime.now().plusDays(1));

        AuthException ex = assertThrows(AuthException.class, () -> service.rotate(oldToken));
        assertEquals(AuthErrorCode.LOGIN_CREDENTIALS, ex.getAuthErrorCode());
        verify(jdbc).update(
                "UPDATE refresh_sessions SET revoked_at=coalesce(revoked_at,now()) WHERE user_id=? AND revoked_at IS NULL",
                userId);
        verify(jdbc).update(
                "INSERT INTO audit_logs(actor_id, action, target_type, target_id) VALUES (?, ?, ?, ?)",
                userId, "REFRESH_TOKEN_REUSE_DETECTED", "USER", userId);
    }

    @Test
    void revokeNewTokenOrAllSessionsImmediatelyEvictsGraceCache() {
        String oldToken = "old-refresh-token-revoked";
        stubSessionRow(oldToken, null, OffsetDateTime.now().plusDays(1));
        AuthResponse first = service.rotate(oldToken);

        service.revoke(first.getRefreshToken());
        nanos.addAndGet(Duration.ofMillis(500).toNanos());
        stubSessionRow(oldToken, OffsetDateTime.now(), OffsetDateTime.now().plusDays(1));

        AuthException ex = assertThrows(AuthException.class, () -> service.rotate(oldToken));
        assertEquals(AuthErrorCode.LOGIN_CREDENTIALS, ex.getAuthErrorCode());

        String secondOld = "old-refresh-token-revoked-all";
        stubSessionRow(secondOld, null, OffsetDateTime.now().plusDays(1));
        service.rotate(secondOld);
        service.revokeAllForUser(userId);
        stubSessionRow(secondOld, OffsetDateTime.now(), OffsetDateTime.now().plusDays(1));
        assertThrows(AuthException.class, () -> service.rotate(secondOld));
    }

    @Test
    void lockedUserIsRejectedEvenDuringGraceWindow() {
        String oldToken = "old-refresh-token-locked";
        stubSessionRow(oldToken, null, OffsetDateTime.now().plusDays(1));
        service.rotate(oldToken);

        activeUser.setStatus("LOCKED");
        nanos.addAndGet(Duration.ofMillis(300).toNanos());
        stubSessionRow(oldToken, OffsetDateTime.now(), OffsetDateTime.now().plusDays(1));

        AuthException ex = assertThrows(AuthException.class, () -> service.rotate(oldToken));
        assertEquals(AuthErrorCode.LOGIN_LOCKED, ex.getAuthErrorCode());
    }
}
