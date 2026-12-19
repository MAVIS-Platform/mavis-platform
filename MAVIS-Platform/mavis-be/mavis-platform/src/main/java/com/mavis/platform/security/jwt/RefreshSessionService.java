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

    private record SessionRow(UUID userId, OffsetDateTime revokedAt, OffsetDateTime expiresAt) {}
    private record RotatedEntry(UUID userId, String newTokenDigest, AuthResponse response) {}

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
        byte[] b = new byte[32];
        RANDOM.nextBytes(b);
        String raw = Base64.getUrlEncoder().withoutPadding().encodeToString(b);
        jdbc.update(
                "INSERT INTO refresh_sessions(user_id,token_digest,expires_at) VALUES (?,?,now()+interval '7 days')",
                userId, digest(raw));
        return raw;
    }

    @Transactional(noRollbackFor = AuthException.class)
    public AuthResponse rotate(String raw) {
        if (raw == null || raw.isBlank()) {
            throw new AuthException(AuthErrorCode.LOGIN_CREDENTIALS);
        }
        String tokenDigest = digest(raw);
        List<SessionRow> rows = jdbc.query(
                "SELECT user_id, revoked_at, expires_at FROM refresh_sessions WHERE token_digest=? FOR UPDATE",
                (rs, i) -> new SessionRow(
                        rs.getObject("user_id", UUID.class),
                        rs.getObject("revoked_at", OffsetDateTime.class),
                        rs.getObject("expires_at", OffsetDateTime.class)),
                tokenDigest);
        if (rows.isEmpty()) {
            throw new AuthException(AuthErrorCode.LOGIN_CREDENTIALS);
        }
        SessionRow row = rows.getFirst();
        if (row.revokedAt() != null) {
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
            revokeAllForUser(row.userId());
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
        jdbc.update("UPDATE refresh_sessions SET revoked_at=now() WHERE token_digest=?", tokenDigest);
        var u = users.findById(row.userId())
                .filter(x -> "ACTIVE".equals(x.getStatus()))
                .orElseThrow(() -> new AuthException(AuthErrorCode.LOGIN_LOCKED));
        String nextRefresh = issue(u.getId());
        AuthResponse rotated = response(u, nextRefresh);
        recentRotations.put(tokenDigest, new RotatedEntry(u.getId(), digest(nextRefresh), rotated));
        return rotated;
    }

    @Transactional
    public void revoke(String raw) {
        if (raw != null && !raw.isBlank()) {
            String tokenDigest = digest(raw);
            jdbc.update("UPDATE refresh_sessions SET revoked_at=coalesce(revoked_at,now()) WHERE token_digest=?", tokenDigest);
            recentRotations.invalidate(tokenDigest);
            recentRotations.asMap().entrySet().removeIf(entry -> tokenDigest.equals(entry.getValue().newTokenDigest()));
        }
    }

    @Transactional
    public void revokeAllForUser(UUID userId) {
        if (userId != null) {
            jdbc.update("UPDATE refresh_sessions SET revoked_at=coalesce(revoked_at,now()) WHERE user_id=? AND revoked_at IS NULL", userId);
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
        jdbc.update("UPDATE refresh_sessions SET revoked_at=coalesce(revoked_at,now()) WHERE user_id=? AND token_digest<>? AND revoked_at IS NULL", userId, keepDigest);
        recentRotations.asMap().entrySet().removeIf(entry ->
                userId.equals(entry.getValue().userId()) && !keepDigest.equals(entry.getValue().newTokenDigest()));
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
