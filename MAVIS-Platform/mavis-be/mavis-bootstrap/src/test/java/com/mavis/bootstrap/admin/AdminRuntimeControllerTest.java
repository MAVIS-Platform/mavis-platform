package com.mavis.bootstrap.admin;

import com.mavis.analyzer.aiexplain.config.ApiKeyProvider;
import com.mavis.analyzer.orchestrator.dto.JobResponseDTO;
import com.mavis.analyzer.runtime.dto.RuntimeSessionResponseDTO;
import com.mavis.analyzer.runtime.service.RuntimeSessionService;
import com.mavis.common.config.PlatformRuntimeSettings;
import com.mavis.common.entity.RuntimeSession;
import com.mavis.common.exception.BusinessException;
import com.mavis.common.exception.ErrorCode;
import com.mavis.common.repository.JobRepository;
import com.mavis.common.repository.RuntimeSessionRepository;
import com.mavis.common.security.AccessPolicyService;
import com.mavis.platform.admin.service.AuditLogService;
import org.junit.jupiter.api.Test;

import java.util.List;
import java.util.Map;
import java.util.UUID;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

class AdminRuntimeControllerTest {

    @Test
    void testIntegrationProbesGeminiAuditsAndRejectsUnknown() {
        var policy = mock(AccessPolicyService.class);
        var settings = new PlatformRuntimeSettings();
        var audit = mock(AuditLogService.class);
        var keys = mock(ApiKeyProvider.class);
        when(keys.hasValidKey()).thenReturn(true);

        var controller = new AdminRuntimeController(
                policy,
                settings,
                audit,
                keys,
                mock(JobRepository.class),
                mock(RuntimeSessionRepository.class),
                mock(RuntimeSessionService.class));

        var response = controller.testIntegration("gemini-ai");
        assertEquals(ErrorCode.SUCCESS.getCode(), response.getCode());
        @SuppressWarnings("unchecked")
        var data = (Map<String, Object>) response.getData();
        assertEquals("gemini-ai", data.get("id"));
        assertEquals(Boolean.TRUE, data.get("reachable"));
        assertEquals("CONFIGURED", data.get("status"));
        assertNotNull(data.get("checkedAt"));
        verify(policy).requireSystemAdmin();
        verify(audit).recordAuditLog(eq("TEST_INTEGRATION"), eq("INTEGRATION"), any(), anyMap());

        var notFound = assertThrows(BusinessException.class, () -> controller.testIntegration("unknown"));
        assertEquals(ErrorCode.NOT_FOUND, notFound.getErrorCode());
    }

    @Test
    void sessionsUsesEntityGraphTop50Query() {
        var policy = mock(AccessPolicyService.class);
        var sessionsRepo = mock(RuntimeSessionRepository.class);
        var session = RuntimeSession.builder()
                .id(UUID.randomUUID())
                .executionStatus("FAILED")
                .cleanupStatus("NOT_APPLICABLE")
                .build();
        when(sessionsRepo.findTop50ByOrderByCreatedAtDesc()).thenReturn(List.of(session));

        var controller = new AdminRuntimeController(
                policy,
                new PlatformRuntimeSettings(),
                mock(AuditLogService.class),
                mock(ApiKeyProvider.class),
                mock(JobRepository.class),
                sessionsRepo,
                mock(RuntimeSessionService.class));

        var response = controller.sessions();
        assertEquals(ErrorCode.SUCCESS.getCode(), response.getCode());
        @SuppressWarnings("unchecked")
        var list = (List<RuntimeSessionResponseDTO>) response.getData();
        assertEquals(1, list.size());
        assertEquals("NOT_APPLICABLE", list.getFirst().getCleanupStatus());
        verify(policy).requireSystemAdmin();
        verify(sessionsRepo).findTop50ByOrderByCreatedAtDesc();
        verifyNoMoreInteractions(sessionsRepo);
    }

    @Test
    void sessionsUsesLightweightJdbcProjectionWithoutHydratingToastEntitiesWhenAvailable() {
        var policy = mock(AccessPolicyService.class);
        var sessionsRepo = mock(RuntimeSessionRepository.class);
        var jdbc = mock(org.springframework.jdbc.core.JdbcTemplate.class);
        var sessionId = UUID.randomUUID();
        var dto = RuntimeSessionResponseDTO.builder()
                .id(sessionId)
                .executionStatus("COMPLETED")
                .cleanupStatus("CONFIRMED")
                .studioVerified(true)
                .build();
        when(jdbc.query(contains("FROM runtime_sessions s"), org.mockito.ArgumentMatchers.<org.springframework.jdbc.core.RowMapper<RuntimeSessionResponseDTO>>any()))
                .thenReturn(List.of(dto));

        var controller = new AdminRuntimeController(
                policy,
                new PlatformRuntimeSettings(),
                mock(AuditLogService.class),
                mock(ApiKeyProvider.class),
                mock(JobRepository.class),
                sessionsRepo,
                mock(RuntimeSessionService.class));
        controller.setJdbcTemplate(jdbc);

        var response = controller.sessions();
        assertEquals(ErrorCode.SUCCESS.getCode(), response.getCode());
        @SuppressWarnings("unchecked")
        var list = (List<RuntimeSessionResponseDTO>) response.getData();
        assertEquals(1, list.size());
        assertEquals(sessionId, list.getFirst().getId());
        assertTrue(list.getFirst().isStudioVerified());
        verify(policy).requireSystemAdmin();
        verifyNoInteractions(sessionsRepo);
    }

    @Test
    void testIntegrationClassifiesAuthQuotaRateLimitAndDockerBlockedAccurately() {
        var policy = mock(AccessPolicyService.class);
        var settings = new PlatformRuntimeSettings();
        var audit = mock(AuditLogService.class);
        var keys = mock(ApiKeyProvider.class);
        when(keys.hasValidKey()).thenReturn(true);
        when(keys.resolveApiKey()).thenReturn(java.util.Optional.of("fake-gemini-key"));

        var statuses = new java.util.concurrent.atomic.AtomicReference<Map<String, Integer>>(
                Map.of("github", 401, "gemini", 429));
        var controller = new AdminRuntimeController(
                policy, settings, audit, keys,
                mock(JobRepository.class), mock(RuntimeSessionRepository.class), mock(RuntimeSessionService.class)) {
            @Override
            protected int probeGitHubHttpStatus() {
                return statuses.get().get("github");
            }
            @Override
            protected int probeGeminiHttpStatus(String apiKey) {
                return statuses.get().get("gemini");
            }
        };

        @SuppressWarnings("unchecked")
        var gh401 = (Map<String, Object>) controller.testIntegration("github").getData();
        assertEquals(Boolean.FALSE, gh401.get("reachable"));
        assertEquals("AUTH_INVALID_KEY", gh401.get("probeCode"));
        assertEquals(401, gh401.get("httpStatus"));

        @SuppressWarnings("unchecked")
        var gem429 = (Map<String, Object>) controller.testIntegration("gemini-ai").getData();
        assertEquals(Boolean.FALSE, gem429.get("reachable"));
        assertEquals("RATE_LIMITED", gem429.get("probeCode"));

        statuses.set(Map.of("github", 402, "gemini", 200));
        @SuppressWarnings("unchecked")
        var gh402 = (Map<String, Object>) controller.testIntegration("github").getData();
        assertEquals(Boolean.FALSE, gh402.get("reachable"));
        assertEquals("QUOTA_EXCEEDED", gh402.get("probeCode"));

        @SuppressWarnings("unchecked")
        var gemOk = (Map<String, Object>) controller.testIntegration("gemini-ai").getData();
        assertEquals(Boolean.TRUE, gemOk.get("reachable"));
        assertEquals("OK", gemOk.get("probeCode"));

        statuses.set(Map.of("github", 403, "gemini", 403));
        @SuppressWarnings("unchecked")
        var gh403 = (Map<String, Object>) controller.testIntegration("github").getData();
        assertEquals(Boolean.FALSE, gh403.get("reachable"));
        assertEquals("AUTH_FORBIDDEN", gh403.get("probeCode"));
        assertEquals("AUTH_FAILED", gh403.get("status"));
        assertFalse(String.valueOf(gh403.get("message")).contains("HTTP"));
    }

    @Test
    void forceStopSkipsDuplicateAuditWhenSessionAlreadyTerminal() {
        var policy = mock(AccessPolicyService.class);
        var audit = mock(AuditLogService.class);
        var sessionsRepo = mock(RuntimeSessionRepository.class);
        var runtime = mock(RuntimeSessionService.class);
        UUID sessionId = UUID.randomUUID();
        when(sessionsRepo.findById(sessionId)).thenReturn(java.util.Optional.of(
                RuntimeSession.builder().id(sessionId).executionStatus("COMPLETED").build()));
        when(runtime.stopSession(sessionId)).thenReturn(
                RuntimeSessionResponseDTO.builder().id(sessionId).executionStatus("COMPLETED").build());

        var controller = new AdminRuntimeController(
                policy, new PlatformRuntimeSettings(), audit, mock(ApiKeyProvider.class),
                mock(JobRepository.class), sessionsRepo, runtime);
        controller.forceStopSession(sessionId);
        verify(audit, never()).recordAuditLog(anyString(), anyString(), any(), anyMap());
    }
}
