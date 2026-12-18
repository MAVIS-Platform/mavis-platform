package com.mavis.analyzer.config;

import com.mavis.common.exception.BusinessException;
import com.mavis.common.exception.ErrorCode;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import org.springframework.lang.NonNull;
import org.springframework.stereotype.Component;
import org.springframework.web.servlet.HandlerInterceptor;

import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.atomic.AtomicInteger;

@Component
public class RateLimitInterceptor implements HandlerInterceptor {

    private static final int MAX_UPLOAD_REQUESTS_PER_MINUTE = 5;
    private static final int MAX_AI_REQUESTS_PER_MINUTE = 30;
    private static final long WINDOW_IN_MS = 60000;

    private final ConcurrentHashMap<String, RequestData> requestCounts = new ConcurrentHashMap<>();

    @Override
    public boolean preHandle(
            @NonNull HttpServletRequest request,
            @NonNull HttpServletResponse response,
            @NonNull Object handler
    ) {
        String uri = request.getRequestURI();
        boolean isAiExplain = uri != null && uri.contains("/ai/explain");
        int limit = isAiExplain ? MAX_AI_REQUESTS_PER_MINUTE : MAX_UPLOAD_REQUESTS_PER_MINUTE;
        String scope = isAiExplain ? "ai-explain" : "upload";
        String clientKey = request.getRemoteAddr() + ":" + scope;
        long currentTime = System.currentTimeMillis();

        requestCounts.compute(clientKey, (key, requestData) -> {
            if (requestData == null || (currentTime - requestData.startTime) > WINDOW_IN_MS) {
                return new RequestData(currentTime, new AtomicInteger(1));
            }

            if (requestData.count.incrementAndGet() > limit) {
                throw new BusinessException(
                        ErrorCode.TOO_MANY_REQUESTS,
                        isAiExplain ? "AI_RATE_LIMITED" : "RATE_LIMITED",
                        "Too many requests. Please wait a moment before trying again.");
            }

            return requestData;
        });

        return true;
    }

    private static class RequestData {
        long startTime;
        AtomicInteger count;

        RequestData(long startTime, AtomicInteger count) {
            this.startTime = startTime;
            this.count = count;
        }
    }
}
