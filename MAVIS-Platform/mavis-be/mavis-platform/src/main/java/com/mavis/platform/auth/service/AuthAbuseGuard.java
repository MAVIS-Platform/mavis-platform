package com.mavis.platform.auth.service;

import com.mavis.common.exception.BusinessException;
import com.mavis.common.exception.ErrorCode;
import com.mavis.common.utils.HashUtils;
import lombok.RequiredArgsConstructor;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;

import java.nio.charset.StandardCharsets;
import java.util.Map;

@Service
@RequiredArgsConstructor
public class AuthAbuseGuard {
    private final JdbcTemplate jdbc;

    public void check(String scope, String subject) {
        if (subject == null || subject.isBlank()) return;
        Long remaining = jdbc.queryForObject(
                "SELECT coalesce((SELECT greatest(1, ceil(extract(epoch from (blocked_until - now())))::bigint) FROM auth_rate_limits WHERE scope=? AND subject_digest=? AND blocked_until > now()), 0)",
                Long.class,
                scope,
                digest(subject));
        if (remaining != null && remaining > 0) {
            throwRateLimited(scope, remaining);
        }
    }

    @Transactional(propagation = Propagation.REQUIRES_NEW)
    public void recordAndCheckCooldown(String scope, String subject, int cooldownSeconds) {
        if (subject == null || subject.isBlank()) return;
        check(scope, subject);
        Long cooldownRemaining = jdbc.queryForObject(
                "SELECT coalesce((SELECT greatest(1, ceil(? - extract(epoch from (now() - window_started_at)))::bigint) FROM auth_rate_limits WHERE scope=? AND subject_digest=? AND window_started_at > now() - (? * interval '1 second')), 0)",
                Long.class,
                cooldownSeconds,
                scope,
                digest(subject),
                cooldownSeconds);
        if (cooldownRemaining != null && cooldownRemaining > 0) {
            failure(scope, subject);
            throwRateLimited(scope, cooldownRemaining);
        }
        jdbc.update(
                "INSERT INTO auth_rate_limits(scope,subject_digest,attempts,window_started_at) VALUES (?,?,1,now()) ON CONFLICT(scope,subject_digest) DO UPDATE SET attempts=CASE WHEN auth_rate_limits.window_started_at<now()-interval '15 minutes' THEN 1 ELSE auth_rate_limits.attempts+1 END,window_started_at=now(),blocked_until=CASE WHEN (CASE WHEN auth_rate_limits.window_started_at<now()-interval '15 minutes' THEN 1 ELSE auth_rate_limits.attempts+1 END)>=5 THEN now()+interval '15 minutes' ELSE NULL END",
                scope,
                digest(subject));
    }

    @Transactional(propagation = Propagation.REQUIRES_NEW)
    public void failure(String scope, String subject) {
        if (subject == null || subject.isBlank()) return;
        jdbc.update(
                "INSERT INTO auth_rate_limits(scope,subject_digest,attempts) VALUES (?,?,1) ON CONFLICT(scope,subject_digest) DO UPDATE SET attempts=CASE WHEN auth_rate_limits.window_started_at<now()-interval '15 minutes' THEN 1 ELSE auth_rate_limits.attempts+1 END,window_started_at=CASE WHEN auth_rate_limits.window_started_at<now()-interval '15 minutes' THEN now() ELSE auth_rate_limits.window_started_at END,blocked_until=CASE WHEN (CASE WHEN auth_rate_limits.window_started_at<now()-interval '15 minutes' THEN 1 ELSE auth_rate_limits.attempts+1 END)>=5 THEN now()+interval '15 minutes' ELSE auth_rate_limits.blocked_until END",
                scope,
                digest(subject));
        jdbc.update(
                "INSERT INTO audit_logs(action,target_type,details) VALUES ('AUTH_FAILURE','AUTH',jsonb_build_object('scope',?))",
                scope);
    }

    @Transactional(propagation = Propagation.REQUIRES_NEW)
    public void success(String scope, String subject, java.util.UUID actor) {
        if (subject != null && !subject.isBlank()) {
            jdbc.update("DELETE FROM auth_rate_limits WHERE scope=? AND subject_digest=?", scope, digest(subject));
        }
        jdbc.update("INSERT INTO audit_logs(actor_id,action,target_type) VALUES (?,'AUTH_SUCCESS','AUTH')", actor);
    }

    private static void throwRateLimited(String scope, long retryAfterSeconds) {
        String code = scope != null && (scope.startsWith("OTP_RESEND") || scope.startsWith("OTP_FORGOT"))
                ? "AUTH_RESEND_LIMIT"
                : "AUTH_RATE_LIMIT";
        throw new BusinessException(
                ErrorCode.TOO_MANY_REQUESTS,
                code,
                "Too many attempts. Try again later")
                .withDetails(Map.of("retryAfterSeconds", retryAfterSeconds));
    }

    private static String digest(String s) {
        return HashUtils.sha256Hex(s.trim().toLowerCase().getBytes(StandardCharsets.UTF_8));
    }
}
