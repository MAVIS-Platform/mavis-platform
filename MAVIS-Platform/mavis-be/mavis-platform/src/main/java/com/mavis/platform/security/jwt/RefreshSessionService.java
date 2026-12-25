package com.mavis.platform.security.jwt;

import com.github.benmanes.caffeine.cache.Cache;
import com.github.benmanes.caffeine.cache.Caffeine;
import com.github.benmanes.caffeine.cache.Ticker;
import com.mavis.common.exception.AuthErrorCode;
import com.mavis.common.exception.AuthException;
import com.mavis.common.repository.UserRepository;
import com.mavis.common.utils.HashUtils;
import com.mavis.platform.auth.dto.AuthResponse;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import java.nio.charset.StandardCharsets;
import java.security.SecureRandom;
import java.time.Duration;
import java.time.OffsetDateTime;
import java.util.Base64;
import java.util.List;
import java.util.UUID;

@Service
public class RefreshSessionService {
    private static final SecureRandom RANDOM = new SecureRandom();
    static final Duration ROTATION_GRACE_WINDOW = Duration.ofSeconds(15);
    static final String REASON_ROTATED = "ROTATED";
    static final String REASON_LOGOUT = "LOGOUT";
    static final String REASON_REUSE_DETECTED = "REUSE_DETECTED";
    static final String REASON_USER_REVOKED = "USER_REVOKED";

    private record SessionRow(
            UUID userId,
            UUID familyId,
            OffsetDateTime revokedAt,
            String revokedReason,
            OffsetDateTime expiresAt) {}
    private record RotatedEntry(
            UUID userId,
            UUID familyId,
            String newTokenDigest,
            AuthResponse response) {}

    private final JdbcTemplate jdbc;
    private final UserRepository users;
    private final JwtUtil jwt;
    private final Cache<String, RotatedEntry> recentRotations;

    @Autowired
    public RefreshSessionService(JdbcTemplate jdbc, UserRepository users, JwtUtil jwt) {
        this(jdbc, users, jwt, Ticker.systemTicker());
    }

    RefreshSessionService(JdbcTemplate jdbc, UserRepository users, JwtUtil jwt, Ticker ticker) {
        this.jdbc = jdbc;
        this.users = users;
        this.jwt = jwt;
        this.recentRotations = Caffeine.newBuilder()
                .ticker(ticker)
                .expireAfterWrite(ROTATION_GRACE_WINDOW)
                .maximumSize(10_000)
                .build();
    }

    @Transactional
    public String issue(UUID userId) {
        return issueInFamily(userId, UUID.randomUUID());
    }

    private String issueInFamily(UUID userId, UUID familyId) {
        byte[] b = new byte[32];
        RANDOM.nextBytes(b);
        String raw = Base64.getUrlEncoder().withoutPadding().encodeToString(b);
        jdbc.update(
                "INSERT INTO refresh_sessions(user_id,family_id,token_digest,expires_at) VALUES (?,?,?,now()+interval '7 days')",
                userId, familyId, digest(raw));
        return raw;
    }

    @Transactional(noRollbackFor = AuthException.class)
    public AuthResponse rotate(String raw) {
        if (raw == null || raw.isBlank()) {
            throw new AuthException(AuthErrorCode.LOGIN_CREDENTIALS);
        }
        String tokenDigest = digest(raw);
        List<SessionRow> rows = jdbc.query(
                "SELECT user_id, family_id, revoked_at, revoked_reason, expires_at FROM refresh_sessions WHERE token_digest=? FOR UPDATE",
                (rs, i) -> new SessionRow(
                        rs.getObject("user_id", UUID.class),
                        rs.getObject("family_id", UUID.class),
                        rs.getObject("revoked_at", OffsetDateTime.class),
                        rs.getString("revoked_reason"),
                        rs.getObject("expires_at", OffsetDateTime.class)),
                tokenDigest);
        if (rows.isEmpty()) {
            throw new AuthException(AuthErrorCode.LOGIN_CREDENTIALS);
        }
        SessionRow row = rows.getFirst();
        if (row.revokedAt() != null) {
            if (REASON_LOGOUT.equals(row.revokedReason())
                    || REASON_USER_REVOKED.equals(row.revokedReason())
                    || REASON_REUSE_DETECTED.equals(row.revokedReason())) {
                throw new AuthException(AuthErrorCode.LOGIN_CREDENTIALS);
            }
            RotatedEntry grace = recentRotations.getIfPresent(tokenDigest);
            if (grace != null && grace.userId().equals(row.userId())) {
                users.findById(row.userId())
                        .filter(x -> "ACTIVE".equals(x.getStatus()))
                        .orElseThrow(() -> {
                            evictGraceForUser(row.userId());
                            return new AuthException(AuthErrorCode.LOGIN_LOCKED);
                        });
                return grace.response();
            }
            if (row.familyId() != null) {
                revokeFamily(row.familyId(), REASON_REUSE_DETECTED);
            }
            try {
                jdbc.update(
                        "INSERT INTO audit_logs(actor_id, action, target_type, target_id) VALUES (?, ?, ?, ?)",
                        row.userId(), "REFRESH_TOKEN_REUSE_DETECTED", "USER", row.userId());
            } catch (Exception ignored) {
                // Keep token revocation enforcement even if audit write fails.
            }
            throw new AuthException(AuthErrorCode.LOGIN_CREDENTIALS);
        }
        if (row.expiresAt() == null || !row.expiresAt().isAfter(OffsetDateTime.now())) {
            throw new AuthException(AuthErrorCode.LOGIN_CREDENTIALS);
        }
        jdbc.update(
                "UPDATE refresh_sessions SET revoked_at=now(), revoked_reason=? WHERE token_digest=?",
                REASON_ROTATED, tokenDigest);
        var u = users.findById(row.userId())
                .filter(x -> "ACTIVE".equals(x.getStatus()))
                .orElseThrow(() -> new AuthException(AuthErrorCode.LOGIN_LOCKED));
        UUID familyId = row.familyId() != null ? row.familyId() : UUID.randomUUID();
        String nextRefresh = issueInFamily(u.getId(), familyId);
        AuthResponse rotated = response(u, nextRefresh);
        recentRotations.put(tokenDigest, new RotatedEntry(u.getId(), familyId, digest(nextRefresh), rotated));
        return rotated;
    }

    @Transactional
    public void revoke(String raw) {
        if (raw != null && !raw.isBlank()) {
            String tokenDigest = digest(raw);
            List<UUID> families = jdbc.query(
                    "SELECT family_id FROM refresh_sessions WHERE token_digest=?",
                    (rs, i) -> rs.getObject("family_id", UUID.class),
                    tokenDigest);
            jdbc.update(
                    "UPDATE refresh_sessions SET revoked_at=coalesce(revoked_at,now()), revoked_reason=? WHERE token_digest=?",
                    REASON_LOGOUT, tokenDigest);
            if (!families.isEmpty() && families.getFirst() != null) {
                revokeFamily(families.getFirst(), REASON_LOGOUT);
            }
            recentRotations.invalidate(tokenDigest);
            recentRotations.asMap().entrySet().removeIf(entry -> tokenDigest.equals(entry.getValue().newTokenDigest()));
        }
    }

    @Transactional
    public void revokeFamily(UUID familyId, String reason) {
        if (familyId != null) {
            jdbc.update(
                    "UPDATE refresh_sessions SET revoked_at=coalesce(revoked_at,now()), revoked_reason=coalesce(revoked_reason,?) WHERE family_id=? AND revoked_at IS NULL",
                    reason, familyId);
            evictGraceForFamily(familyId);
        }
    }

    @Transactional
    public void revokeAllForUser(UUID userId) {
        if (userId != null) {
            jdbc.update(
                    "UPDATE refresh_sessions SET revoked_at=coalesce(revoked_at,now()), revoked_reason=coalesce(revoked_reason,?) WHERE user_id=? AND revoked_at IS NULL",
                    REASON_USER_REVOKED, userId);
            evictGraceForUser(userId);
        }
    }

    @Transactional
    public void revokeAllExcept(UUID userId, String keepRawToken) {
        if (userId == null) return;
        if (keepRawToken == null || keepRawToken.isBlank()) {
            revokeAllForUser(userId);
            return;
        }
        String keepDigest = digest(keepRawToken);
        jdbc.update(
                "UPDATE refresh_sessions SET revoked_at=coalesce(revoked_at,now()), revoked_reason=coalesce(revoked_reason,?) WHERE user_id=? AND token_digest<>? AND revoked_at IS NULL",
                REASON_USER_REVOKED, userId, keepDigest);
        recentRotations.asMap().entrySet().removeIf(entry ->
                userId.equals(entry.getValue().userId()) && !keepDigest.equals(entry.getValue().newTokenDigest()));
    }

    private void evictGraceForFamily(UUID familyId) {
        recentRotations.asMap().entrySet().removeIf(entry -> familyId.equals(entry.getValue().familyId()));
    }

    private void evictGraceForUser(UUID userId) {
        recentRotations.asMap().entrySet().removeIf(entry -> userId.equals(entry.getValue().userId()));
    }

    public AuthResponse response(com.mavis.common.entity.User u, String refresh) {
        return AuthResponse.builder()
                .token(jwt.generateToken(u.getEmail(), u.getId(), u.getRole().getCode()))
                .refreshToken(refresh)
                .userId(u.getId())
                .email(u.getEmail())
                .fullName(u.getFullName())
                .role(u.getRole().getCode())
                .build();
    }

    private static String digest(String v) {
        return HashUtils.sha256Hex(v.getBytes(StandardCharsets.UTF_8));
    }
}
