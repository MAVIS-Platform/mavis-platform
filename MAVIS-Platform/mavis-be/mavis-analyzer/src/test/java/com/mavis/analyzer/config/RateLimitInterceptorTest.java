package com.mavis.analyzer.config;

import com.mavis.common.exception.BusinessException;
import com.mavis.common.exception.ErrorCode;
import org.junit.jupiter.api.Test;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;

import static org.junit.jupiter.api.Assertions.*;

class RateLimitInterceptorTest {

    @Test
    void resolvesPoliciesAcrossSensitiveEndpointsAndIgnoresReads() {
        assertNull(RateLimitInterceptor.resolvePolicy("GET", "/api/v1/courses"));
        assertNotNull(RateLimitInterceptor.resolvePolicy("POST", "/api/v1/auth/login"));
        assertNotNull(RateLimitInterceptor.resolvePolicy("POST", "/api/v1/auth/register"));
        assertNotNull(RateLimitInterceptor.resolvePolicy("POST", "/api/v1/auth/refresh"));
        assertNotNull(RateLimitInterceptor.resolvePolicy("POST", "/api/v1/analyzer/ai/explain"));
        assertNotNull(RateLimitInterceptor.resolvePolicy("POST", "/api/v1/analyzer/projects/123/runtime-plan/build-images"));
        assertNotNull(RateLimitInterceptor.resolvePolicy("POST", "/api/v1/analyzer/runtime/sessions"));
        assertNotNull(RateLimitInterceptor.resolvePolicy("POST", "/api/v1/course-enrollments/redeem"));
    }

    @Test
    void isolatesBucketsByClientIpAndReturns429OnBurst() {
        RateLimitInterceptor interceptor = new RateLimitInterceptor();
        MockHttpServletResponse res = new MockHttpServletResponse();
        for (int i = 0; i < 6; i++) {
            MockHttpServletRequest req = new MockHttpServletRequest("POST", "/api/v1/analyzer/projects/p1/runtime-plan/build-images");
            req.setRemoteAddr("10.0.0.1");
            assertTrue(interceptor.preHandle(req, res, new Object()));
        }
        MockHttpServletRequest overLimit = new MockHttpServletRequest("POST", "/api/v1/analyzer/projects/p1/runtime-plan/build-images");
        overLimit.setRemoteAddr("10.0.0.1");
        BusinessException ex = assertThrows(BusinessException.class, () -> interceptor.preHandle(overLimit, res, new Object()));
        assertEquals(ErrorCode.TOO_MANY_REQUESTS, ex.getErrorCode());

        // Different IP is completely isolated (no global DoS bucket).
        MockHttpServletRequest otherIp = new MockHttpServletRequest("POST", "/api/v1/analyzer/projects/p1/runtime-plan/build-images");
        otherIp.setRemoteAddr("10.0.0.2");
        assertTrue(interceptor.preHandle(otherIp, res, new Object()));
    }
}
