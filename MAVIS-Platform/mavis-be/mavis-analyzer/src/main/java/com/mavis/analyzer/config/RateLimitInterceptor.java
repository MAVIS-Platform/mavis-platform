package com.mavis.analyzer.config;

import com.github.benmanes.caffeine.cache.Cache;
import com.github.benmanes.caffeine.cache.Caffeine;
import com.mavis.common.exception.BusinessException;
import com.mavis.common.exception.ErrorCode;
import com.mavis.common.utils.SecurityUtils;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import org.springframework.lang.NonNull;
import org.springframework.stereotype.Component;
import org.springframework.web.servlet.HandlerInterceptor;

import java.time.Duration;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicInteger;

@Component
public class RateLimitInterceptor implements HandlerInterceptor {

    private static final int MAX_BUCKETS = 20_000;
    private static final long WINDOW_IN_MS = 60_000L;

    private final Cache<String, RequestData> requestCounts = Caffeine.newBuilder()
            .expireAfterWrite(Duration.ofMinutes(2))
            .maximumSize(MAX_BUCKETS)
            .build();

    record RatePolicy(String scope, int maxPerMinute, boolean preferUserKey) {}

    static RatePolicy resolvePolicy(String method, String uri) {
        if (uri == null) return null;
        String m = method == null ? "" : method.toUpperCase(java.util.Locale.ROOT);
        if ("GET".equals(m) || "HEAD".equals(m) || "OPTIONS".equals(m)) return null;

        if (uri.startsWith("/api/v1/auth/")) {
            if (uri.endsWith("/login") || uri.endsWith("/register") || uri.endsWith("/forgot-password")
                    || uri.endsWith("/reset-password") || uri.endsWith("/verify-email") || uri.endsWith("/resend-otp")) {
                return new RatePolicy("auth-sensitive", 60, false);
            }
            if (uri.endsWith("/google") || uri.endsWith("/github") || uri.endsWith("/refresh")) {
                return new RatePolicy("auth-token", 60, false);
            }
            return null;
        }
        if (uri.contains("/course-enrollments/redeem")) {
            return new RatePolicy("passkey-redeem", 15, true);
        }
        if (uri.contains("/runtime-plan/build-images")) {
            return new RatePolicy("build-images", 6, true);
        }
        if (uri.endsWith("/runtime/sessions")) {
            return new RatePolicy("runtime-launch", 12, true);
        }
        if (uri.contains("/ai/explain") || uri.endsWith("/scenarios/generate")
                || uri.endsWith("/quiz/generate") || uri.endsWith("/quiz-assets/generate")
                || uri.endsWith("/theory-assets/generate")) {
            return new RatePolicy("ai-generate", 30, true);
        }
        if (uri.endsWith("/upload") || uri.contains("/import/github")) {
            return new RatePolicy("upload", 10, true);
        }
        return null;
    }

    private String resolveClientKey(HttpServletRequest request, RatePolicy policy) {
        if (policy.preferUserKey()) {
            try {
                UUID userId = SecurityUtils.getCurrentUserId();
                if (userId != null) {
                    return "u:" + userId + ":" + policy.scope();
                }
            } catch (RuntimeException ignored) {
                // Fall back to resolved client IP for unauthenticated or test calls.
            }
        }
        return "ip:" + resolveClientIp(request) + ":" + policy.scope();
    }

    private static String resolveClientIp(HttpServletRequest request) {
        String remote = request.getRemoteAddr();
        return (remote == null || remote.isBlank()) ? "unknown" : remote;
    }

    @Override
    public boolean preHandle(
            @NonNull HttpServletRequest request,
            @NonNull HttpServletResponse response,
            @NonNull Object handler
    ) {
        RatePolicy policy = resolvePolicy(request.getMethod(), request.getRequestURI());
        if (policy == null) {
            return true;
        }
        String clientKey = resolveClientKey(request, policy);
        long currentTime = System.currentTimeMillis();

        RequestData bucket = requestCounts.asMap().compute(clientKey, (key, requestData) -> {
            if (requestData == null || (currentTime - requestData.startTime) > WINDOW_IN_MS) {
                return new RequestData(currentTime, new AtomicInteger(1));
            }
            requestData.count.incrementAndGet();
            return requestData;
        });

        if (bucket != null && bucket.count.get() > policy.maxPerMinute()) {
            throw new BusinessException(
                    ErrorCode.TOO_MANY_REQUESTS,
                    "ai-generate".equals(policy.scope()) ? "AI_RATE_LIMITED" : "RATE_LIMITED",
                    "Too many requests. Please wait a moment before trying again.");
        }
        return true;
    }

    private static final class RequestData {
        final long startTime;
        final AtomicInteger count;

        RequestData(long startTime, AtomicInteger count) {
            this.startTime = startTime;
            this.count = count;
        }
    }
}

