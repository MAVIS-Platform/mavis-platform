package com.mavis.analyzer.runtime.service;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.mavis.analyzer.runtime.security.RunnerServiceAuthGuard;
import com.mavis.analyzer.runtime.service.impl.RuntimeQueueCoordinator;
import com.mavis.common.entity.Project;
import com.mavis.common.entity.RuntimeSession;
import com.mavis.common.entity.SourceSnapshot;
import com.mavis.common.exception.BusinessException;
import com.mavis.common.repository.RuntimeSessionRepository;
import com.mavis.common.security.AccessPolicyService;
import com.mavis.common.security.CourseLabPolicy;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import java.io.ByteArrayOutputStream;
import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

class RuntimeStudioServiceTest {
    private final RuntimeSessionRepository sessions = mock(RuntimeSessionRepository.class);
    private final AccessPolicyService access = mock(AccessPolicyService.class);
    private final CourseLabPolicy labs = mock(CourseLabPolicy.class);
    private final RunnerServiceAuthGuard runner = mock(RunnerServiceAuthGuard.class);
    private final ObjectMapper mapper = new ObjectMapper();
    private final RuntimeStudioService service = new RuntimeStudioService(sessions, access, labs, runner, mapper);
    private final UUID id = UUID.randomUUID();
    private RuntimeSession session;

    @BeforeEach void setup() {
        session = RuntimeSession.builder().id(id).project(new Project()).executionStatus("RUNNING")
            .scenarioConfig(mapper.createObjectNode().put("interactiveStudio", true))
            .resourceProject("mavisrun-0123456789abcdef0123456789abcdef")
            .confirmedServiceMappings(Map.of("orders", UUID.randomUUID().toString())).build();
        when(sessions.findById(id)).thenReturn(Optional.of(session));
        when(sessions.findLockedById(id)).thenReturn(Optional.of(session));
    }

    @Test void actionRetryIsIdempotentAndDifferentPayloadIsRejected() {
        UUID actionId = UUID.randomUUID();
        var request = new RuntimeStudioService.ActionRequest(actionId, "SCALE", "orders", 3);
        assertEquals(1, service.submit(id, request).path("actions").size());
        assertEquals(1, service.submit(id, request).path("actions").size());
        assertThrows(BusinessException.class, () -> service.submit(id,
            new RuntimeStudioService.ActionRequest(actionId, "SCALE", "orders", 2)));
        assertThrows(BusinessException.class, () -> service.submit(id,
            new RuntimeStudioService.ActionRequest(UUID.randomUUID(), "STOP", "orders", null)));
    }

    @Test void scaleAboveThreeReplicasAndOversizedSnapshotAreRejected() {
        var scaleEx = assertThrows(BusinessException.class, () -> service.submit(id,
            new RuntimeStudioService.ActionRequest(UUID.randomUUID(), "SCALE", "orders", 4)));
        assertEquals(com.mavis.common.exception.ErrorCode.BAD_REQUEST, scaleEx.getErrorCode());

        ObjectNode control = mapper.createObjectNode();
        control.putObject("telemetry").put("observedAt", "2026-11-23T00:00:00Z");
        session.setStudioControl(control);
        session.setSourceSnapshot(SourceSnapshot.builder().id(UUID.randomUUID()).build());
        String oversizedPng = "data:image/png;base64," + "A".repeat(450_000);
        var imgEx = assertThrows(BusinessException.class, () -> service.capture(id,
            new RuntimeStudioService.CaptureRequest("Oversized PNG test", oversizedPng, "2026-11-23T00:00:00Z")));
        assertEquals(com.mavis.common.exception.ErrorCode.BAD_REQUEST, imgEx.getErrorCode());

        // Valid 1x1 VP8L WebP snapshot is accepted while malformed WebP is rejected
        byte[] validWebpBytes = new byte[] {
            'R','I','F','F', 26,0,0,0, 'W','E','B','P', 'V','P','8','L', 13,0,0,0,
            0x2f, 0,0,0,0, 0,0,0,0,0, 0,0,0
        };
        String validWebp = "data:image/webp;base64," + java.util.Base64.getEncoder().encodeToString(validWebpBytes);
        var captured = service.capture(id,
            new RuntimeStudioService.CaptureRequest("Crisp WebP snapshot", validWebp, "2026-11-23T00:00:00Z"));
        assertEquals(validWebp, captured.path("imageData").asText());

        String invalidWebp = "data:image/webp;base64," + java.util.Base64.getEncoder().encodeToString("not-a-webp-image-payload-0123456789".getBytes());
        var badWebpEx = assertThrows(BusinessException.class, () -> service.capture(id,
            new RuntimeStudioService.CaptureRequest("Corrupt WebP", invalidWebp, "2026-11-23T00:00:00Z")));
        assertEquals(com.mavis.common.exception.ErrorCode.BAD_REQUEST, badWebpEx.getErrorCode());

        // Valid WebM video clip is accepted only when its Segment/Info carries a readable duration.
        String validWebm = "data:video/webm;base64," + java.util.Base64.getEncoder().encodeToString(webmClip(1500.0));
        var videoCap = service.capture(id,
            new RuntimeStudioService.CaptureRequest("Recorded 3D clip", validWebp, "2026-11-23T00:00:00Z", validWebm));
        assertEquals(validWebm, videoCap.path("videoData").asText());
        assertTrue(videoCap.path("hasVideo").asBoolean());
        var stateSnap = service.state(id).path("snapshots").get(1);
        assertTrue(stateSnap.path("videoData").isMissingNode());
        assertTrue(stateSnap.path("hasVideo").asBoolean());

        String invalidWebm = "data:video/webm;base64," + java.util.Base64.getEncoder().encodeToString("not-a-webm-clip-0123456789".getBytes());
        var badWebmEx = assertThrows(BusinessException.class, () -> service.capture(id,
            new RuntimeStudioService.CaptureRequest("Corrupt WebM", null, "2026-11-23T00:00:00Z", invalidWebm)));
        assertEquals(com.mavis.common.exception.ErrorCode.BAD_REQUEST, badWebmEx.getErrorCode());
    }

    @Test void preparedProfileAllowsOnlyDeclaredScaleTargets() throws Exception {
        var profile = mapper.readTree("""
          {"studioTopology":{"version":1,"blocks":[{"service":"orders","label":"Orders","canScale":false}],"connections":[]}}
          """);
        ((ObjectNode) session.getScenarioConfig()).set("profile", profile);
        assertThrows(BusinessException.class, () -> service.submit(id,
            new RuntimeStudioService.ActionRequest(UUID.randomUUID(), "SCALE", "orders", 2)));
        assertEquals("orders", service.submit(id,
            new RuntimeStudioService.ActionRequest(UUID.randomUUID(), "STOP", "orders", null))
            .path("topology").path("blocks").get(0).path("service").asText());
    }

    @Test void pollAndAcknowledgementKeepSameCommandAcrossRetries() {
        UUID actionId = UUID.randomUUID();
        service.submit(id, new RuntimeStudioService.ActionRequest(actionId, "STOP", "orders", null));
        var first = service.poll(id, session.getResourceProject());
        var again = service.poll(id, session.getResourceProject());
        assertEquals(first.path("command").path("actionId"), again.path("command").path("actionId"));
        ObjectNode result = mapper.createObjectNode().put("confirmed", true).put("action", "STOP").put("service", "orders")
            .put("replicasBefore",1).put("replicasAfter",0);
        var ack = new RuntimeStudioService.AckRequest(actionId, id, session.getResourceProject(), "CONFIRMED", result);
        assertEquals(service.acknowledge(id, ack), service.acknowledge(id, ack));
        assertFalse(service.poll(id, session.getResourceProject()).has("command"));
        verify(runner, atLeastOnce()).requireRunnerService();
    }

    @Test void cancelStatusIsReadOnlyAndReflectsCancelWithoutDispatching() {
        UUID actionId = UUID.randomUUID();
        service.submit(id, new RuntimeStudioService.ActionRequest(actionId, "SCALE", "orders", 2));
        var before = service.cancelStatus(id, session.getResourceProject());
        assertEquals("RUNNING", before.path("executionStatus").asText());
        assertFalse(before.path("cancelRequested").asBoolean());
        assertEquals("PENDING", session.getStudioControl().path("actions").get(0).path("status").asText());
        session.setExecutionStatus("CANCELLING");
        session.setCancelRequestedAt(java.time.OffsetDateTime.now());
        var cancelled = service.cancelStatus(id, session.getResourceProject());
        assertTrue(cancelled.path("cancelRequested").asBoolean());
        assertEquals("CANCELLING", cancelled.path("executionStatus").asText());
        session.setExecutionStatus("FAILED");
        assertTrue(service.cancelStatus(id, session.getResourceProject()).path("cancelRequested").asBoolean());
        verify(runner, atLeast(3)).requireRunnerService();
    }

    @Test void cancelStatusRejectsRunnerAllocationMismatch() {
        var failure = assertThrows(BusinessException.class,
            () -> service.cancelStatus(id, "mavisrun-ffffffffffffffffffffffffffffffff"));
        assertEquals(com.mavis.common.exception.ErrorCode.CONFLICT, failure.getErrorCode());
    }

    @Test void rejectsUnknownServiceAndTerminalSessions() {
        assertThrows(BusinessException.class, () -> service.submit(id,
            new RuntimeStudioService.ActionRequest(UUID.randomUUID(), "STOP", "other", null)));
        session.setExecutionStatus("COMPLETED");
        assertThrows(BusinessException.class, () -> service.submit(id,
            new RuntimeStudioService.ActionRequest(UUID.randomUUID(), "STOP", "orders", null)));
    }

    @Test void legacySessionWithoutLifecycleValuesStillHasReadableState() {
        when(sessions.findById(id)).thenReturn(Optional.of(session));
        session.setExecutionStatus(null);
        session.setCleanupStatus(null);
        var state = service.state(id);
        assertEquals("UNKNOWN", state.path("executionStatus").asText());
        assertEquals("UNKNOWN", state.path("cleanupStatus").asText());
    }

    @Test void stateExposesOnlyPinnedLimitsWithoutEnvironmentValues() throws Exception {
        var config = (ObjectNode) session.getScenarioConfig();
        config.set("profile", mapper.readTree("""
          {"memoryMiB":512,"cpus":1.5,
           "applications":{
             "orders":{"runtime":"java","containerPort":8080,"readinessPath":"/health","environment":{"DB_PASSWORD":"must-not-leak"}},
             "payment":{"runtime":"passthrough","containerPort":9090}},
           "environmentBindings":{"orders":[{"name":"DB_PASSWORD","reference":"DB_PASSWORD"}]},
           "sealedInputs":"sealed-envelope-must-not-leak"}
          """));
        config.putObject("scenario").put("timeoutSeconds",240);
        when(sessions.findById(id)).thenReturn(Optional.of(session));
        var state = service.state(id);
        assertEquals(512, state.path("limits").path("memoryMiB").asInt());
        assertEquals(1.5, state.path("limits").path("cpus").asDouble());
        assertEquals(240, state.path("limits").path("timeoutSeconds").asInt());
        assertEquals("java", state.path("limits").path("services").path("orders").path("runtime").asText());
        assertEquals(8080, state.path("limits").path("services").path("orders").path("containerPort").asInt());
        assertEquals("/health", state.path("limits").path("services").path("orders").path("readinessPath").asText());
        assertFalse(state.toString().contains("DB_PASSWORD"));
        assertFalse(state.toString().contains("sealed-envelope-must-not-leak"));
    }

    @Test void telemetryIsRedactedAndCapturedEvidenceDoesNotChangeWithNewSamples() {
        session.setSourceSnapshot(SourceSnapshot.builder().id(UUID.randomUUID()).build());
        var telemetry = mapper.createObjectNode().put("observedAt","sample-before");
        telemetry.put("logs","password=supersecret");
        service.telemetry(id,new RuntimeStudioService.TelemetryRequest(id,session.getResourceProject(),telemetry));
        var evidence=service.capture(id,new RuntimeStudioService.CaptureRequest("Observed failure propagation"));
        assertFalse(evidence.toString().contains("supersecret"));
        assertTrue(evidence.path("digest").asText().matches("sha256:[a-f0-9]{64}"));
        var payload=(ObjectNode)evidence.deepCopy();
        String digest=payload.remove("digest").asText();
        assertEquals(digest,com.mavis.analyzer.runtime.utils.CanonicalReceiptDigestUtils.computeDigest(payload));
        telemetry.put("observedAt","sample-after");
        service.telemetry(id,new RuntimeStudioService.TelemetryRequest(id,session.getResourceProject(),telemetry));
        assertEquals("sample-before",session.getStudioControl().path("snapshots").get(0).path("telemetry").path("observedAt").asText());
        assertThrows(BusinessException.class,()->service.telemetry(id,
            new RuntimeStudioService.TelemetryRequest(id,"other-allocation",telemetry)));
    }

    @Test void failedAcknowledgementWithoutMetricsCanBeRetried() {
        UUID actionId = UUID.randomUUID();
        service.submit(id, new RuntimeStudioService.ActionRequest(actionId, "STOP", "orders", null));
        service.poll(id, session.getResourceProject());
        var failed = new RuntimeStudioService.AckRequest(actionId, id, session.getResourceProject(), "FAILED", null);
        assertEquals(service.acknowledge(id, failed), service.acknowledge(id, failed));
    }

    @Test void finishRequiresConfirmedActionAndThenCloses() {
        var incomplete = assertThrows(BusinessException.class, () -> service.finish(id));
        assertEquals(com.mavis.common.exception.ErrorCode.UNPROCESSABLE_ENTITY, incomplete.getErrorCode());
        assertEquals("INCOMPLETE_SCENARIO", incomplete.getStableCode());
        UUID actionId = UUID.randomUUID();
        service.submit(id, new RuntimeStudioService.ActionRequest(actionId, "START", "orders", null));
        assertThrows(BusinessException.class, () -> service.finish(id));
        var polled = service.poll(id, session.getResourceProject());
        assertFalse(polled.path("finishRequested").asBoolean());
        assertTrue(polled.has("command"));
        service.acknowledge(id, new RuntimeStudioService.AckRequest(actionId, id, session.getResourceProject(), "CONFIRMED",
            mapper.createObjectNode().put("confirmed", true).put("action", "START").put("service", "orders")
                .put("replicasBefore",0).put("replicasAfter",1)));
        service.finish(id);
        assertTrue(service.poll(id, session.getResourceProject()).path("finishRequested").asBoolean());
        assertThrows(BusinessException.class, () -> service.submit(id,
            new RuntimeStudioService.ActionRequest(UUID.randomUUID(), "STOP", "orders", null)));
    }

    @Test void bootstrapCannotReplaceAllocatedOrStartingRunnerSession() {
        for (String status : java.util.List.of("ALLOCATED", "RUNNING", "CANCELLING")) {
            session.setExecutionStatus(status);
            var failure = assertThrows(BusinessException.class, () -> service.bootstrapSimulatedSandbox(id));
            assertEquals(com.mavis.common.exception.ErrorCode.CONFLICT, failure.getErrorCode());
            assertEquals(status, session.getExecutionStatus());
            assertNull(session.getStudioControl());
        }
        verify(sessions, never()).save(any());
    }

    @Test void bootstrapPreservesObservedRunnerTelemetry() {
        var telemetry = mapper.createObjectNode().put("observedAt", "2026-11-20T10:00:00Z");
        var control = mapper.createObjectNode();
        control.set("telemetry", telemetry);
        session.setStudioControl(control);
        assertEquals(telemetry, service.bootstrapSimulatedSandbox(id).path("telemetry"));
        assertFalse(session.getStudioControl().has("simulatedSandbox"));
        verify(sessions, never()).save(any());
    }

    @Test void simulatedSandboxCompletesWithoutVerifiedRunnerEvidence() {
        session.setExecutionStatus("READY_FOR_DISPATCH");
        session.setSourceSnapshot(SourceSnapshot.builder().id(UUID.randomUUID()).build());
        var profile = mapper.createObjectNode();
        var topology = profile.putObject("studioTopology").put("version", 1);
        topology.putArray("blocks").addObject()
                .put("service", "orders").put("label", "Orders").put("canScale", true).put("initiallyStopped", false);
        topology.putArray("connections");
        ((ObjectNode) session.getScenarioConfig()).set("profile", profile);

        var bootstrapped = service.bootstrapSimulatedSandbox(id);
        assertEquals("RUNNING", session.getExecutionStatus());
        assertEquals(1, bootstrapped.path("telemetry").path("services").size());
        assertEquals(1, bootstrapped.path("telemetry").path("services").get(0).path("runningReplicas").asInt());

        var afterStop = service.submit(id, new RuntimeStudioService.ActionRequest(UUID.randomUUID(), "STOP", "orders", null));
        assertEquals("CONFIRMED", afterStop.path("actions").get(0).path("status").asText());
        assertEquals(0, afterStop.path("telemetry").path("services").get(0).path("runningReplicas").asInt());

        var captured = service.capture(id, new RuntimeStudioService.CaptureRequest("Stopped orders caused 503"));
        assertTrue(captured.path("digest").asText().startsWith("sha256:"));

        var finished = service.finish(id);
        assertEquals("COMPLETED", finished.path("executionStatus").asText());
        assertEquals("NOT_APPLICABLE", finished.path("cleanupStatus").asText());
        assertFalse(session.hasVerifiedStudioEvidence());
        assertFalse(session.getStudioControl().has("receiptSignature"));
        assertEquals("NOT_RUN", session.getScenarioStatus());
        assertEquals("UNAVAILABLE", session.getEvidenceStatus());
        // Previously persisted simulation receipts must also fail the shared evidence guard.
        session.setScenarioStatus("PASSED");
        session.setEvidenceStatus("AVAILABLE");
        session.setCleanupStatus("CONFIRMED");
        session.setSandboxEnforcementConfirmed(true);
        session.setTraceQuality("SIMULATED_VERIFIED");
        assertFalse(session.hasVerifiedStudioEvidence());
    }

    @Test void failedSessionWithUnmappedTopologyBlockStillReturnsReadableState() throws Exception {
        session.setExecutionStatus("FAILED");
        session.setCleanupStatus("CONFIRMED");
        session.setConfirmedServiceMappings(Map.of());
        var profile = mapper.readTree("""
          {"studioTopology":{"version":1,"blocks":[{"service":"orders","label":"Orders"}],"connections":[]}}
          """);
        ((ObjectNode) session.getScenarioConfig()).set("profile", profile);
        when(sessions.findById(id)).thenReturn(Optional.of(session));

        var state = service.state(id);

        assertEquals("FAILED", state.path("executionStatus").asText());
        assertEquals("CONFIRMED", state.path("cleanupStatus").asText());
        assertFalse(state.has("topology"));
    }

    @Test void failedSessionWithReceiptOnlyControlStillReturnsValidState() {
        session.setExecutionStatus("FAILED");
        session.setCleanupStatus("CONFIRMED");
        session.setStudioControl(mapper.createObjectNode().put("receiptSignature", "hmac-sha256:abc"));
        when(sessions.findById(id)).thenReturn(Optional.of(session));

        var state = service.state(id);

        assertEquals("FAILED", state.path("executionStatus").asText());
        assertTrue(state.get("finishRequested").isBoolean());
        assertFalse(state.get("finishRequested").asBoolean());
        assertTrue(state.get("actions").isArray());
    }

    @Test void telemetryCapturesRedactedStartupCrashLogsDuringAllocatedState() {
        session.setExecutionStatus("ALLOCATED");
        var telemetry = mapper.createObjectNode().put("observedAt", "2026-11-20T13:00:00Z");
        telemetry.putArray("services").addObject()
            .put("service", "sandbox-postgres")
            .put("replicas", 1)
            .put("runningReplicas", 0)
            .put("logs", "Error: POSTGRES_PASSWORD=my_secret_pw missing");

        service.telemetry(id, new RuntimeStudioService.TelemetryRequest(id, session.getResourceProject(), telemetry));

        String stored = session.getStudioControl().path("telemetry").toString();
        assertTrue(stored.contains("sandbox-postgres"));
        assertFalse(stored.contains("my_secret_pw"));
    }

    @Test void pollSignalsRemoteCancelRequestedWhenCancelTimestampIsSet() {
        session.setCancelRequestedAt(java.time.OffsetDateTime.now());
        var polled = service.poll(id, session.getResourceProject());
        assertTrue(polled.path("cancelRequested").asBoolean());
        assertTrue(polled.path("finishRequested").asBoolean());
    }

    @Test void runningActionAbandonedByDeadRunnerExpiresToInterruptedButFreshOneStays() {
        var control = mapper.createObjectNode();
        var actions = control.putArray("actions");
        actions.addObject().put("status", "RUNNING").put("requestedAt", java.time.OffsetDateTime.now().minusMinutes(10).toString());
        actions.addObject().put("status", "RUNNING").put("requestedAt", java.time.OffsetDateTime.now().minusSeconds(20).toString());

        RuntimeStudioService.expireStaleActions(control);

        assertEquals("INTERRUPTED", actions.get(0).path("status").asText());
        assertEquals("RUNNING", actions.get(1).path("status").asText());
    }

    @Test void actionHeartbeatTracksSeparateLifecycleTimestampsFromUiHeartbeat() {
        UUID actionId = UUID.randomUUID();
        service.submit(id, new RuntimeStudioService.ActionRequest(actionId, "START", "orders", null));
        var polled = service.poll(id, session.getResourceProject());
        assertTrue(polled.path("command").isObject());
        ObjectNode control = (ObjectNode) session.getStudioControl();
        control.put("lastUiActivityAt", "2026-01-01T00:00:00Z");
        var action = control.withArray("actions").get(0);
        assertFalse(action.path("requestedAt").asText().isBlank());
        assertFalse(action.path("dispatchedAt").asText().isBlank());
        assertEquals("RUNNING", action.path("status").asText());
        assertTrue(action.path("startedAt").isMissingNode() || action.path("startedAt").isNull());

        var hb = service.heartbeatAction(id, new RuntimeStudioService.ActionHeartbeatRequest(
                id, session.getResourceProject(), actionId, "EXECUTING"));

        assertTrue(hb.path("accepted").asBoolean());
        assertEquals("RUNNING", hb.path("actionStatus").asText());
        assertFalse(hb.path("cancelRequested").asBoolean());
        control = (ObjectNode) session.getStudioControl();
        var updated = control.withArray("actions").get(0);
        assertFalse(updated.path("startedAt").asText().isBlank());
        assertFalse(updated.path("lastHeartbeatAt").asText().isBlank());
        assertEquals("2026-01-01T00:00:00Z", control.path("lastUiActivityAt").asText());
        assertTrue(updated.path("startedAt").asText().compareTo(updated.path("lastHeartbeatAt").asText()) <= 0);
        verify(runner, atLeastOnce()).requireRunnerLease(session);

        service.acknowledge(id, new RuntimeStudioService.AckRequest(actionId, id, session.getResourceProject(),
                "CONFIRMED", mapper.valueToTree(Map.of(
                        "action", "START", "service", "orders", "replicasBefore", 0, "replicasAfter", 1,
                        "confirmed", true, "metricsBefore", Map.of("runningReplicas", 0), "metricsAfter", Map.of("runningReplicas", 1)))));
        var completed = ((ObjectNode) session.getStudioControl()).withArray("actions").get(0);
        assertEquals("CONFIRMED", completed.path("status").asText());
        assertFalse(completed.path("completedAt").asText().isBlank());
        assertFalse(completed.path("startedAt").asText().isBlank());
    }

    @Test void staleThresholdsSeparateDispatchWaitHeartbeatMissAndTotalCap() {
        var now = java.time.OffsetDateTime.now();
        var control = mapper.createObjectNode();
        var actions = control.putArray("actions");
        actions.addObject().put("actionId", UUID.randomUUID().toString()).put("status", "PENDING")
                .put("requestedAt", now.minusSeconds(61).toString());
        actions.addObject().put("actionId", UUID.randomUUID().toString()).put("status", "PENDING")
                .put("requestedAt", now.minusSeconds(59).toString());
        actions.addObject().put("actionId", UUID.randomUUID().toString()).put("status", "RUNNING")
                .put("requestedAt", now.minusSeconds(100).toString())
                .put("dispatchedAt", now.minusSeconds(90).toString())
                .put("startedAt", now.minusSeconds(89).toString())
                .put("lastHeartbeatAt", now.minusSeconds(46).toString());
        actions.addObject().put("actionId", UUID.randomUUID().toString()).put("status", "RUNNING")
                .put("requestedAt", now.minusSeconds(100).toString())
                .put("lastHeartbeatAt", now.minusSeconds(5).toString());
        actions.addObject().put("actionId", UUID.randomUUID().toString()).put("status", "RUNNING")
                .put("requestedAt", now.minusSeconds(601).toString())
                .put("lastHeartbeatAt", now.minusSeconds(1).toString());

        assertTrue(RuntimeStudioService.expireStaleActions(control, now));

        assertEquals("INTERRUPTED", actions.get(0).path("status").asText());
        assertEquals("ACTION_DISPATCH_TIMEOUT", actions.get(0).path("errorCode").asText());
        assertEquals("PENDING", actions.get(1).path("status").asText());
        assertEquals("INTERRUPTED", actions.get(2).path("status").asText());
        assertEquals("ACTION_HEARTBEAT_MISSED", actions.get(2).path("errorCode").asText());
        assertEquals("RUNNING", actions.get(3).path("status").asText());
        assertEquals("INTERRUPTED", actions.get(4).path("status").asText());
        assertEquals("ACTION_TOTAL_DEADLINE_EXCEEDED", actions.get(4).path("errorCode").asText());
    }

    @Test void heartbeatExpiresStaleRunningActionAndTellsRunnerToCancel() {
        UUID actionId = UUID.randomUUID();
        service.submit(id, new RuntimeStudioService.ActionRequest(actionId, "START", "orders", null));
        service.poll(id, session.getResourceProject());
        ObjectNode action = (ObjectNode) ((ObjectNode) session.getStudioControl()).withArray("actions").get(0);
        action.put("requestedAt", java.time.OffsetDateTime.now().minusSeconds(601).toString());
        action.put("startedAt", java.time.OffsetDateTime.now().minusSeconds(600).toString());
        action.put("lastHeartbeatAt", java.time.OffsetDateTime.now().toString());

        var hb = service.heartbeatAction(id, new RuntimeStudioService.ActionHeartbeatRequest(
                id, session.getResourceProject(), actionId, "EXECUTING"));

        assertFalse(hb.path("accepted").asBoolean());
        assertTrue(hb.path("cancelRequested").asBoolean());
        assertEquals("INTERRUPTED", hb.path("actionStatus").asText());
        ObjectNode savedAction = (ObjectNode) ((ObjectNode) session.getStudioControl()).withArray("actions").get(0);
        assertEquals("INTERRUPTED", savedAction.path("status").asText());
        assertEquals("ACTION_TOTAL_DEADLINE_EXCEEDED", savedAction.path("errorCode").asText());
        assertFalse(savedAction.path("completedAt").asText().isBlank());
    }

    @Test void pollSkipsRowLockAndSaveWhenIdleOrAlreadyRunning() {
        var idle = service.poll(id, session.getResourceProject());
        assertFalse(idle.has("command"));
        verify(sessions, never()).findLockedById(any());
        verify(sessions, never()).save(any());

        UUID actionId = UUID.randomUUID();
        service.submit(id, new RuntimeStudioService.ActionRequest(actionId, "STOP", "orders", null));
        clearInvocations(sessions);

        var claimed = service.poll(id, session.getResourceProject());
        assertEquals(actionId.toString(), claimed.path("command").path("actionId").asText());
        verify(sessions, times(1)).findLockedById(id);
        verify(sessions, times(1)).save(session);
        clearInvocations(sessions);

        var redelivered = service.poll(id, session.getResourceProject());
        assertEquals(actionId.toString(), redelivered.path("command").path("actionId").asText());
        verify(sessions, never()).findLockedById(any());
        verify(sessions, never()).save(any());
    }

    @Test void telemetryHubAvoidsDbWriteBetweenSnapshotsWhileStateAndCaptureReadFreshRamFrame() {
        var hub = new StudioTelemetryHub(mapper);
        org.springframework.test.util.ReflectionTestUtils.setField(service, "telemetryHub", hub);
        session.setSourceSnapshot(SourceSnapshot.builder().id(UUID.randomUUID()).build());

        var frame1 = mapper.createObjectNode().put("observedAt", "frame-1");
        service.telemetry(id, new RuntimeStudioService.TelemetryRequest(id, session.getResourceProject(), frame1));
        verify(sessions, times(1)).findLockedById(id);
        verify(sessions, times(1)).save(session);
        clearInvocations(sessions);

        var frame2 = mapper.createObjectNode().put("observedAt", "frame-2");
        service.telemetry(id, new RuntimeStudioService.TelemetryRequest(id, session.getResourceProject(), frame2));
        verify(sessions, never()).findLockedById(any());
        verify(sessions, never()).save(any());

        var state = service.state(id);
        assertEquals("frame-2", state.path("telemetry").path("observedAt").asText());
        assertEquals(2, state.path("telemetryHistory").size());

        var captured = service.capture(id, new RuntimeStudioService.CaptureRequest("Observed frame-2", null, "frame-2"));
        assertEquals("frame-2", captured.path("telemetry").path("observedAt").asText());
        verify(sessions, times(1)).save(session);
    }

    @Test void captureByFrameIdPinsEarlierFrameAndRejectsExpiredFrame() {
        var hub = new StudioTelemetryHub(mapper);
        org.springframework.test.util.ReflectionTestUtils.setField(service, "telemetryHub", hub);
        session.setSourceSnapshot(SourceSnapshot.builder().id(UUID.randomUUID()).build());
        var frame1 = mapper.createObjectNode().put("observedAt", "2026-12-20T10:00:01Z").put("marker", "first");
        var frame2 = mapper.createObjectNode().put("observedAt", "2026-12-20T10:00:02Z").put("marker", "second");
        service.telemetry(id, new RuntimeStudioService.TelemetryRequest(id, session.getResourceProject(), frame1));
        var stopId = UUID.randomUUID();
        service.submit(id, new RuntimeStudioService.ActionRequest(stopId, "STOP", "orders", null));
        service.poll(id, session.getResourceProject());
        var stopResult = mapper.createObjectNode().put("confirmed", true).put("action", "STOP")
                .put("service", "orders").put("replicasBefore", 1).put("replicasAfter", 0);
        stopResult.putObject("metricsAfter");
        service.acknowledge(id, new RuntimeStudioService.AckRequest(stopId, id, session.getResourceProject(), "CONFIRMED", stopResult));
        service.telemetry(id, new RuntimeStudioService.TelemetryRequest(id, session.getResourceProject(), frame2));

        var pinned = service.capture(id, new RuntimeStudioService.CaptureRequest("Pinned earlier frame", null,
                "2026-12-20T10:00:01Z", null, id + "-1"));
        assertEquals("2026-12-20T10:00:01Z", pinned.path("telemetry").path("observedAt").asText());
        assertEquals("first", pinned.path("telemetry").path("marker").asText());
        assertEquals(id + "-1", pinned.path("frameId").asText());
        assertEquals(0, pinned.path("actions").size());
        var pinnedLater = service.capture(id, new RuntimeStudioService.CaptureRequest("Pinned later frame", null,
                "2026-12-20T10:00:02Z", null, id + "-2"));
        assertEquals(1, pinnedLater.path("actions").size());
        assertEquals("STOP", pinnedLater.path("actions").get(0).path("action").asText());

        var stale = assertThrows(BusinessException.class, () -> service.capture(id,
                new RuntimeStudioService.CaptureRequest("Expired frame", null, null, null, id + "-999")));
        assertTrue(stale.getMessage().contains("STUDIO_FRAME_EXPIRED"));
    }

    @Test void capturePinnedFrameIgnoresLaterPendingActionAndExpiredFrameStoresNothing() {
        var hub = new StudioTelemetryHub(mapper);
        org.springframework.test.util.ReflectionTestUtils.setField(service, "telemetryHub", hub);
        session.setSourceSnapshot(SourceSnapshot.builder().id(UUID.randomUUID()).build());
        var frame1 = mapper.createObjectNode().put("observedAt", "2026-12-20T10:00:01Z").put("marker", "first");
        var frame2 = mapper.createObjectNode().put("observedAt", "2026-12-20T10:00:02Z").put("marker", "second");
        service.telemetry(id, new RuntimeStudioService.TelemetryRequest(id, session.getResourceProject(), frame1));
        // Action submitted AFTER frame-1 and left PENDING: it post-dates the pinned frame.
        service.submit(id, new RuntimeStudioService.ActionRequest(UUID.randomUUID(), "STOP", "orders", null));
        service.telemetry(id, new RuntimeStudioService.TelemetryRequest(id, session.getResourceProject(), frame2));

        var pinned = service.capture(id, new RuntimeStudioService.CaptureRequest("Pinned before pending action", null,
                "2026-12-20T10:00:01Z", null, id + "-1"));
        assertEquals("first", pinned.path("telemetry").path("marker").asText());
        assertEquals(0, pinned.path("actions").size());
        assertEquals(1, session.getStudioControl().path("snapshots").size());

        var stale = assertThrows(BusinessException.class, () -> service.capture(id,
                new RuntimeStudioService.CaptureRequest("Expired frame", null, null, null, id + "-999")));
        assertTrue(stale.getMessage().contains("STUDIO_FRAME_EXPIRED"));
        assertEquals(1, session.getStudioControl().path("snapshots").size());
    }

    @Test void videoCaptureStoresStartAndEndFrameMarkers() {
        var hub = new StudioTelemetryHub(mapper);
        org.springframework.test.util.ReflectionTestUtils.setField(service, "telemetryHub", hub);
        session.setSourceSnapshot(SourceSnapshot.builder().id(UUID.randomUUID()).build());
        service.telemetry(id, new RuntimeStudioService.TelemetryRequest(id, session.getResourceProject(),
                mapper.createObjectNode().put("observedAt", "2026-12-20T10:00:01Z")));
        service.telemetry(id, new RuntimeStudioService.TelemetryRequest(id, session.getResourceProject(),
                mapper.createObjectNode().put("observedAt", "2026-12-20T10:00:05Z")));
        var captured = service.capture(id, new RuntimeStudioService.CaptureRequest("Recorded clip", null,
                "2026-12-20T10:00:05Z", null, id + "-2",
                "2026-12-20T10:00:01Z", "2026-12-20T10:00:05Z", id + "-1", id + "-2"));
        assertEquals(id + "-2", captured.path("frameId").asText());
        assertEquals(id + "-1", captured.path("videoFirstFrameId").asText());
        assertEquals(id + "-2", captured.path("videoLastFrameId").asText());
        assertEquals("2026-12-20T10:00:01Z", captured.path("videoFirstObservedAt").asText());
        assertEquals("2026-12-20T10:00:05Z", captured.path("videoLastObservedAt").asText());
    }

    @Test void pauseResumeAndThrottleCpuValidateParametersAndAcknowledgeCleanly() {
        // THROTTLE_CPU requires cpuPercent; PAUSE forbids cpuPercent
        assertThrows(BusinessException.class, () -> service.submit(id,
                new RuntimeStudioService.ActionRequest(UUID.randomUUID(), "THROTTLE_CPU", "orders", null, null)));
        assertThrows(BusinessException.class, () -> service.submit(id,
                new RuntimeStudioService.ActionRequest(UUID.randomUUID(), "PAUSE", "orders", null, 50)));

        UUID throttleId = UUID.randomUUID();
        service.submit(id, new RuntimeStudioService.ActionRequest(throttleId, "THROTTLE_CPU", "orders", null, 25));
        var cmd = service.poll(id, session.getResourceProject());
        assertEquals(25, cmd.path("command").path("cpuPercent").asInt());
        var throttleResult = mapper.createObjectNode().put("confirmed", true).put("action", "THROTTLE_CPU")
                .put("service", "orders").put("replicasBefore", 1).put("replicasAfter", 1);
        throttleResult.putObject("metricsAfter").put("cpuPercent", 25);
        service.acknowledge(id, new RuntimeStudioService.AckRequest(throttleId, id, session.getResourceProject(), "CONFIRMED", throttleResult));

        UUID pauseId = UUID.randomUUID();
        service.submit(id, new RuntimeStudioService.ActionRequest(pauseId, "PAUSE", "orders", null));
        service.poll(id, session.getResourceProject());
        var pauseResult = mapper.createObjectNode().put("confirmed", true).put("action", "PAUSE")
                .put("service", "orders").put("replicasBefore", 1).put("replicasAfter", 0);
        service.acknowledge(id, new RuntimeStudioService.AckRequest(pauseId, id, session.getResourceProject(), "CONFIRMED", pauseResult));

        UUID resumeId = UUID.randomUUID();
        service.submit(id, new RuntimeStudioService.ActionRequest(resumeId, "RESUME", "orders", null));
        service.poll(id, session.getResourceProject());
        var resumeResult = mapper.createObjectNode().put("confirmed", true).put("action", "RESUME")
                .put("service", "orders").put("replicasBefore", 0).put("replicasAfter", 1);
        service.acknowledge(id, new RuntimeStudioService.AckRequest(resumeId, id, session.getResourceProject(), "CONFIRMED", resumeResult));

        assertEquals(3, session.getStudioControl().path("actions").size());
    }

    @Test void setLoadValidatesTargetRpsAndPredictionLocksBeforeChangeAndFreezesIntoSnapshot() {
        // SET_LOAD requires targetRps; STOP forbids targetRps
        assertThrows(BusinessException.class, () -> service.submit(id,
                new RuntimeStudioService.ActionRequest(UUID.randomUUID(), "SET_LOAD", "orders", null, null, null)));
        assertThrows(BusinessException.class, () -> service.submit(id,
                new RuntimeStudioService.ActionRequest(UUID.randomUUID(), "STOP", "orders", null, null, 20)));

        // Configure exercise criteria on the session
        ((com.fasterxml.jackson.databind.node.ObjectNode) session.getScenarioConfig())
                .putObject("exerciseCriteria")
                .put("exerciseType", "CHANGE_IMPACT")
                .put("predictionRequired", true)
                .put("minImpactF1", 0.7);
        session.setSourceSnapshot(SourceSnapshot.builder().id(UUID.randomUUID()).build());

        // Lock prediction before any change
        var afterPredict = service.submitPrediction(id,
                new RuntimeStudioService.PredictionRequest(java.util.List.of("orders"), "Load test impact"));
        assertTrue(afterPredict.path("prediction").path("predictedServices").isArray());
        assertEquals("orders", afterPredict.path("prediction").path("predictedServices").get(0).asText());

        // Second prediction attempt is rejected (immutable once locked)
        assertThrows(BusinessException.class, () -> service.submitPrediction(id,
                new RuntimeStudioService.PredictionRequest(java.util.List.of("orders"), "Changed my mind")));

        // Submit and acknowledge SET_LOAD = 25 RPS
        UUID loadId = UUID.randomUUID();
        service.submit(id, new RuntimeStudioService.ActionRequest(loadId, "SET_LOAD", "orders", null, null, 25));
        var cmd = service.poll(id, session.getResourceProject());
        assertEquals(25, cmd.path("command").path("targetRps").asInt());
        var loadResult = mapper.createObjectNode().put("confirmed", true).put("action", "SET_LOAD")
                .put("service", "orders").put("replicasBefore", 1).put("replicasAfter", 1);
        loadResult.putObject("metricsBefore").put("targetRps", 5);
        loadResult.putObject("metricsAfter").put("targetRps", 25);
        service.acknowledge(id, new RuntimeStudioService.AckRequest(loadId, id, session.getResourceProject(), "CONFIRMED", loadResult));

        // Publish telemetry and verify capture freezes prediction + exerciseEvaluation
        var telem = mapper.createObjectNode().put("observedAt", "2026-11-21T10:00:20Z");
        telem.putArray("services").addObject().put("service", "orders").put("replicas", 1).put("runningReplicas", 1);
        service.telemetry(id, new RuntimeStudioService.TelemetryRequest(id, session.getResourceProject(), telem));

        var state = service.state(id);
        assertTrue(state.has("exerciseEvaluation"));
        assertTrue(state.path("exerciseEvaluation").path("predictionLocked").asBoolean());

        var captured = service.capture(id, new RuntimeStudioService.CaptureRequest("Captured load test", null, "2026-11-21T10:00:20Z"));
        assertTrue(captured.has("prediction"));
        assertTrue(captured.has("exerciseEvaluation"));
        assertFalse(captured.path("digest").asText().isBlank());
    }

    @Test void setEnvAndSwapVersionEnforceSecurityBoundariesAndAcknowledgeCleanly() {
        // Reserved OTEL_* key rejected; unpinned image rejected
        assertThrows(BusinessException.class, () -> service.submit(id,
                new RuntimeStudioService.ActionRequest(UUID.randomUUID(), "SET_ENV", "orders", null, null, null, "OTEL_EXPORTER_OTLP_ENDPOINT", "http://evil", null)));
        assertThrows(BusinessException.class, () -> service.submit(id,
                new RuntimeStudioService.ActionRequest(UUID.randomUUID(), "SWAP_VERSION", "orders", null, null, null, null, null, "orders:latest")));

        UUID envId = UUID.randomUUID();
        service.submit(id, new RuntimeStudioService.ActionRequest(envId, "SET_ENV", "orders", null, null, null, "FEATURE_TIMEOUT_MS", "500", null));
        var cmd1 = service.poll(id, session.getResourceProject());
        assertEquals("FEATURE_TIMEOUT_MS", cmd1.path("command").path("envKey").asText());
        var envResult = mapper.createObjectNode().put("confirmed", true).put("action", "SET_ENV")
                .put("service", "orders").put("replicasBefore", 1).put("replicasAfter", 1);
        envResult.putObject("metricsAfter").put("envKey", "FEATURE_TIMEOUT_MS").put("envValue", "500");
        service.acknowledge(id, new RuntimeStudioService.AckRequest(envId, id, session.getResourceProject(), "CONFIRMED", envResult));

        String pinnedV2 = "orders@sha256:" + "b".repeat(64);
        UUID swapId = UUID.randomUUID();
        service.submit(id, new RuntimeStudioService.ActionRequest(swapId, "SWAP_VERSION", "orders", null, null, null, null, null, pinnedV2));
        var cmd2 = service.poll(id, session.getResourceProject());
        assertEquals(pinnedV2, cmd2.path("command").path("targetImage").asText());
        var swapResult = mapper.createObjectNode().put("confirmed", true).put("action", "SWAP_VERSION")
                .put("service", "orders").put("replicasBefore", 1).put("replicasAfter", 1);
        swapResult.putObject("metricsAfter").put("image", pinnedV2);
        service.acknowledge(id, new RuntimeStudioService.AckRequest(swapId, id, session.getResourceProject(), "CONFIRMED", swapResult));

        assertEquals(2, session.getStudioControl().path("actions").size());
    }

    @Test
    void publishSessionStateAndTelemetryWithExecutionStatusNotifyHubCleanly() {
        var hub = mock(StudioTelemetryHub.class);
        org.springframework.test.util.ReflectionTestUtils.setField(service, "telemetryHub", hub);
        when(hub.publish(eq(id), any(), anyString(), eq(false), eq("RUNNING"))).thenReturn(false);

        // Runner callbacks have no user JWT; publishSessionState must never invoke transactional AccessPolicyService.
        var studentRole = com.mavis.common.entity.Role.builder().code("STUDENT").build();
        session.setTriggeredBy(com.mavis.common.entity.User.builder().id(UUID.randomUUID()).role(studentRole).build());
        ((ObjectNode) session.getScenarioConfig()).putObject("exerciseCriteria")
                .put("exerciseType", "CHANGE_IMPACT").put("minImpactF1", 0.7);

        service.publishSessionState(session);
        verify(access, never()).requireCurrentActiveUser();
        verify(hub).notifyState(eq(id), argThat(node ->
                "RUNNING".equals(node.path("executionStatus").asText())
                        && !node.has("exerciseEvaluation")
                        && !node.path("exerciseCriteria").has("minImpactF1")));

        var frame = mapper.createObjectNode().put("observedAt", "2026-11-21T08:00:00Z");
        frame.putArray("services");
        service.telemetry(id, new RuntimeStudioService.TelemetryRequest(id, session.getResourceProject(), frame));
        verify(hub).publish(eq(id), any(), anyString(), eq(false), eq("RUNNING"));
    }

    @Test
    void labAllowedActionsEnforcedServerSideWithConnectDisconnectControllerException() throws Exception {
        session.setConfirmedServiceMappings(Map.of(
                "orders", UUID.randomUUID().toString(),
                "payment", UUID.randomUUID().toString(),
                "orders-payment-route", UUID.randomUUID().toString()));
        var config = (ObjectNode) session.getScenarioConfig();
        config.set("profile", mapper.readTree("""
          {"studioTopology":{"version":1,
            "blocks":[
              {"service":"orders","label":"Orders","canScale":true},
              {"service":"payment","label":"Payment","canScale":false}
            ],
            "connections":[
              {"from":"orders","to":"payment","controllerService":"orders-payment-route","protocol":"HTTP"}
            ]}}
          """));
        var allowed = config.putArray("allowedActions");
        allowed.add("START").add("STOP").add("SCALE");

        var forbidden = assertThrows(BusinessException.class, () -> service.submit(id,
                new RuntimeStudioService.ActionRequest(UUID.randomUUID(), "THROTTLE_CPU", "orders", null, 25, null)));
        assertEquals(com.mavis.common.exception.ErrorCode.FORBIDDEN, forbidden.getErrorCode());
        assertEquals("STUDIO_ACTION_NOT_ALLOWED", forbidden.getStableCode());

        var ok = service.submit(id, new RuntimeStudioService.ActionRequest(UUID.randomUUID(), "STOP", "orders", null));
        assertEquals(1, ok.path("actions").size());

        // CONNECT / DISCONNECT permit START / STOP on a connection controller even when START / STOP are not listed
        session.setStudioControl(mapper.createObjectNode());
        var connAllowed = config.putArray("allowedActions");
        connAllowed.add("CONNECT").add("DISCONNECT");

        assertThrows(BusinessException.class, () -> service.submit(id,
                new RuntimeStudioService.ActionRequest(UUID.randomUUID(), "STOP", "orders", null)));

        var disconnectOk = service.submit(id, new RuntimeStudioService.ActionRequest(
                UUID.randomUUID(), "STOP", "orders-payment-route", null));
        assertEquals(1, disconnectOk.path("actions").size());
    }

    @Test
    void studentViewerRedactsEvaluationOutageSpoilersAndBlocksOtherUsersSessions() throws Exception {
        UUID studentId = UUID.randomUUID();
        var studentRole = com.mavis.common.entity.Role.builder().code("STUDENT").build();
        var studentUser = com.mavis.common.entity.User.builder().id(studentId).role(studentRole).build();
        var otherUser = com.mavis.common.entity.User.builder().id(UUID.randomUUID()).role(studentRole).build();
        session.setTriggeredBy(studentUser);
        session.setSourceSnapshot(SourceSnapshot.builder().id(UUID.randomUUID()).build());
        session.setConfirmedServiceMappings(Map.of("orders", UUID.randomUUID().toString(), "payment", UUID.randomUUID().toString()));
        var config = (ObjectNode) session.getScenarioConfig();
        config.set("profile", mapper.readTree("""
          {"studioTopology":{"version":1,
            "blocks":[
              {"service":"orders","label":"Orders","canScale":true,"initiallyStopped":false},
              {"service":"payment","label":"Payment","canScale":false,"initiallyStopped":true}
            ],"connections":[]}}
          """));
        var criteria = config.putObject("exerciseCriteria");
        criteria.put("exerciseType", "CIRCUIT_BREAKER").put("minImpactF1", 0.7);
        criteria.putObject("targetChangeAction").put("action", "START").put("service", "payment");
        criteria.putArray("rules").addObject().put("metric", "errorRate");

        when(access.requireCurrentActiveUser()).thenReturn(studentUser);
        var state = service.state(id);
        assertFalse(state.has("exerciseEvaluation"));
        assertFalse(state.path("exerciseCriteria").has("rules"));
        assertFalse(state.path("exerciseCriteria").has("minImpactF1"));
        assertFalse(state.path("exerciseCriteria").has("targetChangeAction"));
        assertFalse(state.path("topology").path("blocks").get(1).path("initiallyStopped").asBoolean());

        var telem = mapper.createObjectNode().put("observedAt", "2026-11-26T10:00:00Z");
        telem.putArray("services").addObject().put("service", "orders").put("replicas", 1).put("runningReplicas", 1);
        service.telemetry(id, new RuntimeStudioService.TelemetryRequest(id, session.getResourceProject(), telem));

        var captured = service.capture(id, new RuntimeStudioService.CaptureRequest("Student obs", null, "2026-11-26T10:00:00Z"));
        assertFalse(captured.has("exerciseEvaluation"));
        UUID snapId = UUID.fromString(captured.path("id").asText());
        assertFalse(service.snapshot(id, snapId).has("exerciseEvaluation"));

        // Different student cannot read this session
        when(access.requireCurrentActiveUser()).thenReturn(otherUser);
        var forbidden = assertThrows(BusinessException.class, () -> service.state(id));
        assertEquals(com.mavis.common.exception.ErrorCode.FORBIDDEN, forbidden.getErrorCode());
    }

    @Test
    void sseBroadcastSeparatesStudentRedactedAndLecturerFullPayloadsAndLeaseExpirySavesEvaluation() throws Exception {
        StudioTelemetryHub hub = spy(new StudioTelemetryHub(mapper));
        org.springframework.test.util.ReflectionTestUtils.setField(service, "telemetryHub", hub);
        try {
            var studentUser = com.mavis.common.entity.User.builder()
                    .id(UUID.randomUUID())
                    .role(com.mavis.common.entity.Role.builder().code("STUDENT").build())
                    .build();
            var lecturerUser = com.mavis.common.entity.User.builder()
                    .id(UUID.randomUUID())
                    .role(com.mavis.common.entity.Role.builder().code("LECTURER").build())
                    .build();
            session.setTriggeredBy(studentUser);
            var criteria = ((ObjectNode) session.getScenarioConfig()).putObject("exerciseCriteria");
            criteria.put("exerciseType", "CIRCUIT_BREAKER");
            criteria.putObject("targetChangeAction").put("action", "START").put("service", "orders");
            criteria.putArray("rules").addObject().put("metric", "errorRate");

            when(access.requireCurrentActiveUser()).thenReturn(studentUser);
            service.subscribeStream(id);
            when(access.requireCurrentActiveUser()).thenReturn(lecturerUser);
            service.subscribeStream(id);

            service.publishSessionState(session);
            var studentCap = org.mockito.ArgumentCaptor.forClass(com.fasterxml.jackson.databind.JsonNode.class);
            var fullCap = org.mockito.ArgumentCaptor.forClass(com.fasterxml.jackson.databind.JsonNode.class);
            verify(hub).notifyState(eq(id), studentCap.capture(), fullCap.capture());
            assertFalse(studentCap.getValue().has("exerciseEvaluation"));
            assertTrue(fullCap.getValue().has("exerciseEvaluation"));

            // Lease auto-finish computes finalExerciseEvaluation before hub.clear()
            hub.publish(id, mapper.createObjectNode().put("observedAt", "2026-11-27T00:00:00Z"), "r0", true);
            service.ensureFinalEvaluationBeforeClear(session);
            assertTrue(session.getStudioControl().hasNonNull("finalExerciseEvaluation"));
        } finally {
            org.springframework.test.util.ReflectionTestUtils.setField(service, "telemetryHub", null);
        }
    }

    @Test
    void studentReceiptStripsNestedEvaluationsAndPollExpiresStaleRunningAction() throws Exception {
        var studentRole = com.mavis.common.entity.Role.builder().code("STUDENT").build();
        var studentUser = com.mavis.common.entity.User.builder().id(UUID.randomUUID()).role(studentRole).build();
        session.setTriggeredBy(studentUser);
        session.setSourceSnapshot(SourceSnapshot.builder().id(UUID.randomUUID()).build());

        ObjectNode receiptJson = mapper.createObjectNode().put("digest", "sha256:test");
        receiptJson.putObject("exerciseEvaluation").put("passed", true);
        receiptJson.putArray("snapshots").addObject().put("id", "s1")
                .putObject("finalExerciseEvaluation").put("autoScorePercent", 100);
        session.setRunnerReceiptJson(receiptJson);
        session.setReceiptDigest("sha256:test");
        when(access.requireCurrentActiveUser()).thenReturn(studentUser);
        var studentReceipt = service.receipt(id);
        assertFalse(studentReceipt.toString().contains("exerciseEvaluation"));
        assertFalse(studentReceipt.toString().contains("finalExerciseEvaluation"));

        session.setRunnerReceiptJson(null);
        session.setReceiptDigest(null);
        ObjectNode control = mapper.createObjectNode().put("finishRequested", false);
        control.putArray("actions").addObject()
                .put("actionId", UUID.randomUUID().toString())
                .put("action", "STOP")
                .put("service", "orders")
                .put("status", "RUNNING")
                .put("requestedAt", java.time.OffsetDateTime.now().minusMinutes(10).toString());
        session.setStudioControl(control);

        var pollRes = service.poll(id, session.getResourceProject());
        assertFalse(pollRes.has("command"), "Stale RUNNING action must be expired instead of re-dispatched");
        assertEquals("INTERRUPTED", session.getStudioControl().withArray("actions").get(0).path("status").asText());
    }

    @Test
    void enforcesStudentActionBudgetAndBlindModeRedaction() {
        var studentRole = com.mavis.common.entity.Role.builder().code("STUDENT").build();
        var studentUser = com.mavis.common.entity.User.builder().id(UUID.randomUUID()).role(studentRole).build();
        session.setTriggeredBy(studentUser);
        when(access.requireCurrentActiveUser()).thenReturn(studentUser);

        ObjectNode scenario = (ObjectNode) session.getScenarioConfig();
        ObjectNode criteria = scenario.putObject("exerciseCriteria");
        criteria.put("exerciseType", "CUSTOM");
        criteria.put("blindMode", true);
        criteria.put("predictionRequired", false);
        criteria.put("maxActions", 2);
        criteria.putObject("targetChangeAction").put("action", "START").put("service", "orders");
        criteria.putArray("rules").addObject().put("metric", "ERROR_RATE").put("threshold", 0);
        ObjectNode initialState = scenario.putObject("initialState");
        initialState.putArray("stoppedServices").add("orders");
        initialState.putObject("cpuLimits").put("pricing", 25);

        // First 2 actions succeed within budget
        var first = service.submit(id, new RuntimeStudioService.ActionRequest(UUID.randomUUID(), "STOP", "orders", null));
        assertEquals(1, first.path("actionsUsed").asInt());
        assertEquals(2, first.path("maxActions").asInt());
        assertFalse(first.path("exerciseCriteria").has("targetChangeAction"), "Blind mode must hide culprit targetChangeAction");
        assertFalse(first.path("exerciseCriteria").has("rules"), "Blind mode must hide detailed grading rules");
        assertTrue(first.path("exerciseCriteria").path("blindMode").asBoolean());

        // Mark action 1 as FAILED -> failed actions must NOT consume the student's action budget
        ((ObjectNode) session.getStudioControl().withArray("actions").get(0)).put("status", "FAILED");
        var second = service.submit(id, new RuntimeStudioService.ActionRequest(UUID.randomUUID(), "START", "orders", null));
        assertEquals(1, second.path("actionsUsed").asInt());
        ((ObjectNode) session.getStudioControl().withArray("actions").get(1)).put("status", "CONFIRMED");

        var third = service.submit(id, new RuntimeStudioService.ActionRequest(UUID.randomUUID(), "SCALE", "orders", 2));
        assertEquals(2, third.path("actionsUsed").asInt());
        ((ObjectNode) session.getStudioControl().withArray("actions").get(2)).put("status", "CONFIRMED");

        // 3rd non-failed action exceeds maxActions=2 -> 409 CONFLICT
        BusinessException budgetEx = assertThrows(BusinessException.class, () ->
                service.submit(id, new RuntimeStudioService.ActionRequest(UUID.randomUUID(), "STOP", "orders", null)));
        assertEquals(com.mavis.common.exception.ErrorCode.CONFLICT, budgetEx.getErrorCode());
        assertTrue(budgetEx.getMessage().contains("Action budget exhausted (2/2)"));

        // SET_LOAD is free: allowed even after maxActions is exhausted and does not increment actionsUsed
        var loadAction = service.submit(id, new RuntimeStudioService.ActionRequest(UUID.randomUUID(), "SET_LOAD", "orders", null, null, 30));
        assertEquals(2, loadAction.path("actionsUsed").asInt());
        ((ObjectNode) session.getStudioControl().withArray("actions").get(3)).put("status", "CONFIRMED");
        assertEquals(2, service.state(id).path("actionsUsed").asInt());
    }

    @Test
    void enforcesClusterResourceQuotaAndRefundsOnScaleDown() {
        var studentRole = com.mavis.common.entity.Role.builder().code("STUDENT").build();
        var studentUser = com.mavis.common.entity.User.builder().id(UUID.randomUUID()).role(studentRole).build();
        session.setTriggeredBy(studentUser);
        session.setConfirmedServiceMappings(Map.of(
                "orders", UUID.randomUUID().toString(),
                "payments", UUID.randomUUID().toString()));
        when(access.requireCurrentActiveUser()).thenReturn(studentUser);

        ObjectNode scenario = (ObjectNode) session.getScenarioConfig();
        ObjectNode criteria = scenario.putObject("exerciseCriteria");
        criteria.put("maxExtraReplicas", 1);
        criteria.put("maxActions", 10);

        // Scale orders 1x -> 2x consumes +1/+1 extra pod
        var s1 = service.submit(id, new RuntimeStudioService.ActionRequest(UUID.randomUUID(), "SCALE", "orders", 2));
        assertEquals(1, s1.path("extraPodsUsed").asInt());
        assertEquals(1, s1.path("maxExtraReplicas").asInt());
        ((ObjectNode) session.getStudioControl().withArray("actions").get(0)).put("status", "CONFIRMED");

        // Trying to scale orders to 3x (+2 > +1) or payments to 2x (+2 > +1) is blocked with STUDIO_RESOURCE_QUOTA_EXCEEDED
        BusinessException quotaEx1 = assertThrows(BusinessException.class, () ->
                service.submit(id, new RuntimeStudioService.ActionRequest(UUID.randomUUID(), "SCALE", "orders", 3)));
        assertEquals(com.mavis.common.exception.ErrorCode.CONFLICT, quotaEx1.getErrorCode());
        assertEquals("STUDIO_RESOURCE_QUOTA_EXCEEDED", quotaEx1.getStableCode());

        BusinessException quotaEx2 = assertThrows(BusinessException.class, () ->
                service.submit(id, new RuntimeStudioService.ActionRequest(UUID.randomUUID(), "SCALE", "payments", 2)));
        assertEquals("STUDIO_RESOURCE_QUOTA_EXCEEDED", quotaEx2.getStableCode());

        // Stopping payments (0x) must NOT grant an extra pod slot to cheat quota on orders
        service.submit(id, new RuntimeStudioService.ActionRequest(UUID.randomUUID(), "STOP", "payments", null));
        ((ObjectNode) session.getStudioControl().withArray("actions").get(1)).put("status", "CONFIRMED");
        BusinessException antiCheatEx = assertThrows(BusinessException.class, () ->
                service.submit(id, new RuntimeStudioService.ActionRequest(UUID.randomUUID(), "SCALE", "orders", 3)));
        assertEquals("STUDIO_RESOURCE_QUOTA_EXCEEDED", antiCheatEx.getStableCode());

        // Scaling orders back down to 1x is always allowed and refunds the extra pod (0/+1)
        var sDown = service.submit(id, new RuntimeStudioService.ActionRequest(UUID.randomUUID(), "SCALE", "orders", 1));
        assertEquals(0, sDown.path("extraPodsUsed").asInt());
        ((ObjectNode) session.getStudioControl().withArray("actions").get(2)).put("status", "CONFIRMED");

        // Now payments can claim the refunded +1 extra pod slot
        var sPay = service.submit(id, new RuntimeStudioService.ActionRequest(UUID.randomUUID(), "SCALE", "payments", 2));
        assertEquals(1, sPay.path("extraPodsUsed").asInt());
    }

    @Test
    void pollAutoDispatchesInitialCpuLimitsViaStandardThrottleAndHidesSystemSetupFromViewAndBudget() {
        var studentRole = com.mavis.common.entity.Role.builder().code("STUDENT").build();
        var studentUser = com.mavis.common.entity.User.builder().id(UUID.randomUUID()).role(studentRole).build();
        session.setTriggeredBy(studentUser);
        when(access.requireCurrentActiveUser()).thenReturn(studentUser);

        ObjectNode scenario = (ObjectNode) session.getScenarioConfig();
        scenario.putObject("exerciseCriteria").put("blindMode", true).put("maxActions", 4);
        ObjectNode initialState = scenario.putObject("initialState");
        initialState.putArray("stoppedServices");
        initialState.putObject("cpuLimits").put("orders", 25);

        // First poll dispatches THROTTLE_CPU without leaking systemSetup flag to Runner
        var poll1 = service.poll(id, session.getResourceProject());
        assertEquals("THROTTLE_CPU", poll1.path("command").path("action").asText());
        assertEquals("orders", poll1.path("command").path("service").asText());
        assertEquals(25, poll1.path("command").path("cpuPercent").asInt());
        assertFalse(poll1.path("command").has("systemSetup"));

        // Acknowledge system setup throttle as CONFIRMED
        UUID setupActionId = UUID.fromString(poll1.path("command").path("actionId").asText());
        ObjectNode ackResult = mapper.createObjectNode()
                .put("confirmed", true).put("action", "THROTTLE_CPU").put("service", "orders")
                .put("replicasBefore", 1).put("replicasAfter", 1);
        ackResult.putObject("metricsAfter").put("cpuPercent", 25);
        service.acknowledge(id, new RuntimeStudioService.AckRequest(setupActionId, id, session.getResourceProject(), "CONFIRMED", ackResult));

        // Subsequent poll sees no more pending CPU traps
        var poll2 = service.poll(id, session.getResourceProject());
        assertFalse(poll2.has("command"));

        // Telemetry frame published while CPU limit is active exposes live container cpuQuotaPercent without leaking systemSetup actions
        ObjectNode rawTel = mapper.createObjectNode().put("observedAt", "2026-11-28T01:00:00Z");
        rawTel.putArray("services").addObject().put("service", "orders").put("replicas", 1).put("runningReplicas", 1);
        service.telemetry(id, new RuntimeStudioService.TelemetryRequest(id, session.getResourceProject(), rawTel));

        // Student view hides systemSetup action, keeps actionsUsed=0, exposes real cgroup cpuQuotaPercent, allows submitPrediction, and finish() still demands a real student action
        var state = service.state(id);
        assertEquals(0, state.path("actions").size());
        assertEquals(0, state.path("actionsUsed").asInt());
        assertFalse(state.has("appliedInitialCpuLimits"));
        assertEquals(25, state.path("telemetry").path("services").get(0).path("cpuQuotaPercent").asInt());
        var predicted = service.submitPrediction(id, new RuntimeStudioService.PredictionRequest(java.util.List.of("orders"), "CPU bottleneck"));
        assertEquals("orders", predicted.path("prediction").path("predictedServices").get(0).asText());
        assertThrows(BusinessException.class, () -> service.finish(id));
    }

    @Test
    void userActionQueuesBehindRunningInitialCpuSetupAndIsDispatchedAfterIt() {
        var studentRole = com.mavis.common.entity.Role.builder().code("STUDENT").build();
        var studentUser = com.mavis.common.entity.User.builder().id(UUID.randomUUID()).role(studentRole).build();
        session.setTriggeredBy(studentUser);
        when(access.requireCurrentActiveUser()).thenReturn(studentUser);

        ObjectNode scenario = (ObjectNode) session.getScenarioConfig();
        scenario.putObject("exerciseCriteria").put("blindMode", true).put("maxActions", 4);
        ObjectNode initialState = scenario.putObject("initialState");
        initialState.putArray("stoppedServices");
        initialState.putObject("cpuLimits").put("orders", 25);

        // The Runner is busy applying the automatic initial CPU limit (systemSetup THROTTLE_CPU).
        var poll1 = service.poll(id, session.getResourceProject());
        UUID setupId = UUID.fromString(poll1.path("command").path("actionId").asText());
        assertEquals("THROTTLE_CPU", poll1.path("command").path("action").asText());

        // A student action arriving during that hidden setup action must queue, not hit STUDIO_ACTION_IN_PROGRESS.
        UUID scaleId = UUID.randomUUID();
        service.submit(id, new RuntimeStudioService.ActionRequest(scaleId, "SCALE", "orders", 2));
        var state = service.state(id);
        assertEquals(1, state.path("actions").size(), "systemSetup must stay hidden; only the queued student action is shown");
        assertEquals(scaleId.toString(), state.path("actions").get(0).path("actionId").asText());
        assertEquals("PENDING", state.path("actions").get(0).path("status").asText());

        // The Worker still receives the running setup action first, then the queued SCALE on the next poll.
        var poll2 = service.poll(id, session.getResourceProject());
        assertEquals(setupId.toString(), poll2.path("command").path("actionId").asText());
        ObjectNode ackResult = mapper.createObjectNode()
                .put("confirmed", true).put("action", "THROTTLE_CPU").put("service", "orders")
                .put("replicasBefore", 1).put("replicasAfter", 1);
        ackResult.putObject("metricsAfter").put("cpuPercent", 25);
        service.acknowledge(id, new RuntimeStudioService.AckRequest(setupId, id, session.getResourceProject(), "CONFIRMED", ackResult));
        var poll3 = service.poll(id, session.getResourceProject());
        assertEquals(scaleId.toString(), poll3.path("command").path("actionId").asText());
        assertEquals("SCALE", poll3.path("command").path("action").asText());
        assertEquals(2, poll3.path("command").path("replicas").asInt());
    }

    @Test
    void studentActionSubmittedBeforeFirstSetupPollStillRunsAfterInitialCpuSetup() {
        var studentRole = com.mavis.common.entity.Role.builder().code("STUDENT").build();
        var studentUser = com.mavis.common.entity.User.builder().id(UUID.randomUUID()).role(studentRole).build();
        session.setTriggeredBy(studentUser);
        when(access.requireCurrentActiveUser()).thenReturn(studentUser);

        ObjectNode scenario = (ObjectNode) session.getScenarioConfig();
        scenario.putObject("exerciseCriteria").put("blindMode", true).put("maxActions", 4);
        ObjectNode initialState = scenario.putObject("initialState");
        initialState.putArray("stoppedServices");
        initialState.putObject("cpuLimits").put("orders", 25);

        // Fast first click: the user action is accepted before any poll has seeded the initial CPU setup.
        UUID scaleId = UUID.randomUUID();
        service.submit(id, new RuntimeStudioService.ActionRequest(scaleId, "SCALE", "orders", 2));

        // The next poll still seeds and dispatches the automatic setup first, preserving setup-before-action order.
        var poll1 = service.poll(id, session.getResourceProject());
        assertEquals("THROTTLE_CPU", poll1.path("command").path("action").asText());
        assertEquals("orders", poll1.path("command").path("service").asText());
        assertEquals(25, poll1.path("command").path("cpuPercent").asInt());
        UUID setupId = UUID.fromString(poll1.path("command").path("actionId").asText());
        ObjectNode ackResult = mapper.createObjectNode()
                .put("confirmed", true).put("action", "THROTTLE_CPU").put("service", "orders")
                .put("replicasBefore", 1).put("replicasAfter", 1);
        ackResult.putObject("metricsAfter").put("cpuPercent", 25);
        service.acknowledge(id, new RuntimeStudioService.AckRequest(setupId, id, session.getResourceProject(), "CONFIRMED", ackResult));

        // The queued student action is claimed only afterwards.
        var poll2 = service.poll(id, session.getResourceProject());
        assertEquals(scaleId.toString(), poll2.path("command").path("actionId").asText());
        assertEquals("SCALE", poll2.path("command").path("action").asText());
        assertEquals(2, poll2.path("command").path("replicas").asInt());
    }

    @Test
    void pollDoesNotSeedInitialCpuSetupWhileAUserActionIsRunning() {
        var studentRole = com.mavis.common.entity.Role.builder().code("STUDENT").build();
        var studentUser = com.mavis.common.entity.User.builder().id(UUID.randomUUID()).role(studentRole).build();
        session.setTriggeredBy(studentUser);
        when(access.requireCurrentActiveUser()).thenReturn(studentUser);
        ObjectNode scenario = (ObjectNode) session.getScenarioConfig();
        scenario.putObject("exerciseCriteria").put("blindMode", true).put("maxActions", 4);

        UUID scaleId = UUID.randomUUID();
        service.submit(id, new RuntimeStudioService.ActionRequest(scaleId, "SCALE", "orders", 2));
        var poll1 = service.poll(id, session.getResourceProject());
        assertEquals(scaleId.toString(), poll1.path("command").path("actionId").asText());

        // Initial CPU config appears only after the user action is already RUNNING (legacy/partial state).
        ObjectNode initialState = scenario.putObject("initialState");
        initialState.putArray("stoppedServices");
        initialState.putObject("cpuLimits").put("orders", 25);

        // A RUNNING user action must never be replaced by a newly seeded setup command.
        var poll2 = service.poll(id, session.getResourceProject());
        assertEquals(scaleId.toString(), poll2.path("command").path("actionId").asText());
        assertEquals("SCALE", poll2.path("command").path("action").asText());
    }

    @Test
    void changeImpactEnforcesTargetScopeCompleteTargetsAndStructuredTiers() {
        var studentUser = com.mavis.common.entity.User.builder()
                .id(UUID.randomUUID())
                .role(com.mavis.common.entity.Role.builder().code("STUDENT").build())
                .build();
        when(access.requireCurrentActiveUser()).thenReturn(studentUser);
        session.setTriggeredBy(studentUser);
        session.setConfirmedServiceMappings(Map.of(
                "api-gateway", UUID.randomUUID().toString(),
                "orders", UUID.randomUUID().toString(),
                "catalog", UUID.randomUUID().toString(),
                "payment", UUID.randomUUID().toString()));
        ObjectNode criteria = ((ObjectNode) session.getScenarioConfig()).putObject("exerciseCriteria");
        criteria.put("exerciseType", "CHANGE_IMPACT").put("predictionRequired", true).put("minImpactF1", 0.7);
        var targets = criteria.putArray("targetChangeActions");
        targets.addObject().put("action", "STOP").put("service", "catalog");
        targets.addObject().put("action", "PAUSE").put("service", "payment");

        // Structured Hop 1 / Hop 2+ tiers persist cleanly
        var predView = service.submitPrediction(id, new RuntimeStudioService.PredictionRequest(
                java.util.List.of("orders", "api-gateway"),
                "Direct orders then gateway",
                java.util.List.of("orders"),
                java.util.List.of("api-gateway")));
        assertEquals("orders", predView.path("prediction").path("directServices").get(0).asText());
        assertEquals("api-gateway", predView.path("prediction").path("cascadingServices").get(0).asText());

        // Student cannot fault an unrelated service outside prescribed Change Impact targets
        var scopeEx = assertThrows(BusinessException.class, () -> service.submit(id,
                new RuntimeStudioService.ActionRequest(UUID.randomUUID(), "STOP", "orders", null)));
        assertEquals("STUDIO_TARGET_SCOPE_RESTRICTED", scopeEx.getStableCode());

        // Executing only 1 of 2 targets cannot finish Studio
        UUID stopId = UUID.randomUUID();
        service.submit(id, new RuntimeStudioService.ActionRequest(stopId, "STOP", "catalog", null));
        service.poll(id, session.getResourceProject());
        service.acknowledge(id, new RuntimeStudioService.AckRequest(stopId, id, session.getResourceProject(), "CONFIRMED",
                mapper.createObjectNode().put("confirmed", true).put("action", "STOP").put("service", "catalog").put("replicasBefore", 1).put("replicasAfter", 0)));
        var incompleteEx = assertThrows(BusinessException.class, () -> service.finish(id));
        assertEquals("INCOMPLETE_SCENARIO", incompleteEx.getStableCode());
        assertTrue(incompleteEx.getMessage().contains("PAUSE payment"));

        // Executing 2nd target unlocks finish()
        UUID pauseId = UUID.randomUUID();
        service.submit(id, new RuntimeStudioService.ActionRequest(pauseId, "PAUSE", "payment", null));
        service.poll(id, session.getResourceProject());
        service.acknowledge(id, new RuntimeStudioService.AckRequest(pauseId, id, session.getResourceProject(), "CONFIRMED",
                mapper.createObjectNode().put("confirmed", true).put("action", "PAUSE").put("service", "payment").put("replicasBefore", 1).put("replicasAfter", 0)));
        var finished = service.finish(id);
        assertTrue(finished.path("finishRequested").asBoolean());
    }

    @Test
    void scaleUnderLoadEnforcesLoadFloorExposesMinLoadAndHidesScaleShortcutForStudent() {
        var studentUser = com.mavis.common.entity.User.builder()
                .id(UUID.randomUUID())
                .role(com.mavis.common.entity.Role.builder().code("STUDENT").build())
                .build();
        when(access.requireCurrentActiveUser()).thenReturn(studentUser);
        session.setTriggeredBy(studentUser);
        ((ObjectNode) session.getScenarioConfig()).putObject("initialState").put("initialLoadRps", 30);
        ObjectNode criteria = ((ObjectNode) session.getScenarioConfig()).putObject("exerciseCriteria");
        criteria.put("exerciseType", "SCALE_UNDER_LOAD").put("maxErrorRatePercent", 5).put("maxActions", 3).put("maxExtraReplicas", 2);
        criteria.putObject("targetChangeAction").put("action", "SCALE").put("service", "orders").put("replicas", 2);
        criteria.putArray("minReplicas").addObject().put("service", "orders").put("count", 2);

        // View exposes minLoadRps and strips 1-click targetChangeAction shortcut for students
        var state = service.state(id);
        assertEquals(30, state.path("minLoadRps").asInt());
        assertTrue(state.path("exerciseCriteria").path("targetChangeAction").isMissingNode());
        assertEquals(1, state.path("exerciseCriteria").path("minReplicas").size());

        // Student cannot cheat by dropping traffic below lab's 30 RPS load floor
        var floorEx = assertThrows(BusinessException.class, () -> service.submit(id,
                new RuntimeStudioService.ActionRequest(UUID.randomUUID(), "SET_LOAD", "orders", null, null, 1)));
        assertEquals("STUDIO_LOAD_FLOOR_RESTRICTED", floorEx.getStableCode());

        // Raising load above floor (>= 30 RPS) is permitted and stays free of change budget
        var okLoad = service.submit(id,
                new RuntimeStudioService.ActionRequest(UUID.randomUUID(), "SET_LOAD", "orders", null, null, 50));
        assertEquals(0, okLoad.path("actionsUsed").asInt());
    }

    @Test
    void outageRecoveryBlindModeMasksZeroReplicasAndStatsUntilDiagnosisLockedAndEnforcesSettleWindow() throws Exception {
        StudioTelemetryHub hub = spy(new StudioTelemetryHub(mapper));
        org.springframework.test.util.ReflectionTestUtils.setField(service, "telemetryHub", hub);
        try {
            var studentUser = com.mavis.common.entity.User.builder()
                    .id(UUID.randomUUID())
                    .role(com.mavis.common.entity.Role.builder().code("STUDENT").build())
                    .build();
            var lecturerUser = com.mavis.common.entity.User.builder()
                    .id(UUID.randomUUID())
                    .role(com.mavis.common.entity.Role.builder().code("LECTURER").build())
                    .build();
            session.setTriggeredBy(studentUser);
            session.setConfirmedServiceMappings(Map.of(
                    "orders", UUID.randomUUID().toString(),
                    "payment", UUID.randomUUID().toString()));
            ((ObjectNode) session.getScenarioConfig()).putObject("initialState")
                    .putArray("stoppedServices").add("payment");
            ((ObjectNode) session.getScenarioConfig()).putObject("exerciseCriteria")
                    .put("exerciseType", "CIRCUIT_BREAKER")
                    .put("blindMode", true)
                    .put("predictionRequired", true)
                    .put("predictionMode", "ROOT_CAUSE")
                    .put("maxErrorRatePercent", 0);

            ObjectNode telem = mapper.createObjectNode().put("observedAt", "2026-12-05T10:00:00Z");
            var svcs = telem.putArray("services");
            var ordersSvc = svcs.addObject().put("service", "orders").put("replicas", 1).put("runningReplicas", 1)
                    .put("logs", "Connection refused calling payment:8082");
            ordersSvc.putArray("stats").addObject().put("container", "orders-1").put("cpu", "8.4%").put("memory", "140MiB / 512MiB");
            var paymentSvc = svcs.addObject().put("service", "payment").put("replicas", 1).put("runningReplicas", 0)
                    .put("logs", "Shutdown completed");
            paymentSvc.putArray("stats");
            service.telemetry(id, new RuntimeStudioService.TelemetryRequest(id, session.getResourceProject(), telem));

            // Before locking diagnosis: student sees masked uniform replicas>=1 & empty stats (no 0x/RAM spoiler), logs intact
            when(access.requireCurrentActiveUser()).thenReturn(studentUser);
            var blindView = service.state(id);
            var blindServices = blindView.path("telemetry").path("services");
            assertEquals(1, blindServices.get(0).path("runningReplicas").asInt());
            assertEquals(0, blindServices.get(0).path("stats").size());
            assertEquals(1, blindServices.get(1).path("runningReplicas").asInt());
            assertEquals(0, blindServices.get(1).path("stats").size());
            assertTrue(blindServices.get(0).path("logs").asText().contains("Connection refused"));

            // Lecturer still sees real unmasked 0x and stats
            when(access.requireCurrentActiveUser()).thenReturn(lecturerUser);
            var lecturerView = service.state(id);
            assertEquals(0, lecturerView.path("telemetry").path("services").get(1).path("runningReplicas").asInt());
            assertEquals(1, lecturerView.path("telemetry").path("services").get(0).path("stats").size());

            // Student locks root-cause diagnosis -> real 0x state & stats immediately unlock
            when(access.requireCurrentActiveUser()).thenReturn(studentUser);
            var unlockedView = service.submitPrediction(id, new RuntimeStudioService.PredictionRequest(
                    java.util.List.of("payment"), "order-service logs Connection refused to payment"));
            assertEquals(0, unlockedView.path("telemetry").path("services").get(1).path("runningReplicas").asInt());
            assertEquals(1, unlockedView.path("telemetry").path("services").get(0).path("stats").size());

            // START payment and try finishing immediately (<4s) -> OBSERVATION_WINDOW_ACTIVE
            UUID startId = UUID.randomUUID();
            service.submit(id, new RuntimeStudioService.ActionRequest(startId, "START", "payment", null));
            service.poll(id, session.getResourceProject());
            service.acknowledge(id, new RuntimeStudioService.AckRequest(startId, id, session.getResourceProject(), "CONFIRMED",
                    mapper.createObjectNode().put("confirmed", true).put("action", "START").put("service", "payment")
                            .put("replicasBefore", 0).put("replicasAfter", 1)));
            var settleEx = assertThrows(BusinessException.class, () -> service.finish(id));
            assertEquals("OBSERVATION_WINDOW_ACTIVE", settleEx.getStableCode());
        } finally {
            org.springframework.test.util.ReflectionTestUtils.setField(service, "telemetryHub", null);
        }
    }

    @Test
    void cpuDegradationBlindModeMasksCpuQuotaAndStatsUntilDiagnosisLockedAndEnforcesSettleWindow() {
        var hub = new StudioTelemetryHub(mapper);
        org.springframework.test.util.ReflectionTestUtils.setField(service, "telemetryHub", hub);
        try {
            var studentRole = com.mavis.common.entity.Role.builder().code("STUDENT").build();
            var studentUser = com.mavis.common.entity.User.builder().id(UUID.randomUUID()).role(studentRole).build();
            session.setTriggeredBy(studentUser);
            session.setConfirmedServiceMappings(Map.of(
                    "order-service", UUID.randomUUID().toString(),
                    "payment", UUID.randomUUID().toString()));
            ((ObjectNode) session.getScenarioConfig()).putObject("exerciseCriteria")
                    .put("exerciseType", "CONFIG_REGRESSION")
                    .put("blindMode", true)
                    .put("predictionRequired", true)
                    .put("predictionMode", "ROOT_CAUSE")
                    .put("maxP95Ms", 500);
            ObjectNode initState = ((ObjectNode) session.getScenarioConfig()).putObject("initialState").put("initialLoadRps", 15);
            initState.putObject("cpuLimits").put("payment", 10);

            ObjectNode frame = mapper.createObjectNode().put("observedAt", "2026-12-05T11:00:00Z");
            var svcs = frame.putArray("services");
            ObjectNode orderSvc = svcs.addObject().put("service", "order-service").put("replicas", 1).put("runningReplicas", 1).put("cpuQuotaPercent", 100);
            orderSvc.putArray("stats").addObject().put("cpu", "6.1%").put("memory", "120MiB / 512MiB");
            ObjectNode paySvc = svcs.addObject().put("service", "payment").put("replicas", 1).put("runningReplicas", 1).put("cpuQuotaPercent", 10);
            paySvc.putArray("stats").addObject().put("cpu", "5.0%").put("memory", "125MiB / 512MiB");
            service.telemetry(id, new RuntimeStudioService.TelemetryRequest(id, session.getResourceProject(), frame));

            // Before locking diagnosis: student view must mask cpuQuotaPercent and stats uniformly
            when(access.requireCurrentActiveUser()).thenReturn(studentUser);
            var blindView = service.state(id);
            var blindServices = blindView.path("telemetry").path("services");
            assertFalse(blindServices.get(1).has("cpuQuotaPercent"));
            assertEquals(0, blindServices.get(1).path("stats").size());

            // Lock root-cause diagnosis -> real cpuQuotaPercent=10 and stats immediately unlock
            var unlockedView = service.submitPrediction(id, new RuntimeStudioService.PredictionRequest(
                    java.util.List.of("payment"), "Trace waterfall shows payment span spiking to 820ms"));
            assertEquals(10, unlockedView.path("telemetry").path("services").get(1).path("cpuQuotaPercent").asInt());
            assertEquals(1, unlockedView.path("telemetry").path("services").get(1).path("stats").size());

            // Restore CPU to 100% and try finishing immediately (<4s) -> OBSERVATION_WINDOW_ACTIVE
            UUID cpuActId = UUID.randomUUID();
            service.submit(id, new RuntimeStudioService.ActionRequest(cpuActId, "THROTTLE_CPU", "payment", null, 100));
            // The initial CPU setup is still pending: the next poll must dispatch it before the user action.
            var setupPoll = service.poll(id, session.getResourceProject());
            assertEquals("THROTTLE_CPU", setupPoll.path("command").path("action").asText());
            assertEquals("payment", setupPoll.path("command").path("service").asText());
            assertEquals(10, setupPoll.path("command").path("cpuPercent").asInt());
            UUID setupId = UUID.fromString(setupPoll.path("command").path("actionId").asText());
            service.acknowledge(id, new RuntimeStudioService.AckRequest(setupId, id, session.getResourceProject(), "CONFIRMED",
                    mapper.createObjectNode().put("confirmed", true).put("action", "THROTTLE_CPU").put("service", "payment")
                            .put("replicasBefore", 1).put("replicasAfter", 1).set("metricsAfter", mapper.createObjectNode().put("cpuPercent", 10))));
            var cpuPoll = service.poll(id, session.getResourceProject());
            assertEquals(cpuActId.toString(), cpuPoll.path("command").path("actionId").asText());
            service.acknowledge(id, new RuntimeStudioService.AckRequest(cpuActId, id, session.getResourceProject(), "CONFIRMED",
                    mapper.createObjectNode().put("confirmed", true).put("action", "THROTTLE_CPU").put("service", "payment")
                            .put("replicasBefore", 1).put("replicasAfter", 1).set("metricsAfter", mapper.createObjectNode().put("cpuPercent", 100))));
            var settleEx = assertThrows(BusinessException.class, () -> service.finish(id));
            assertEquals("OBSERVATION_WINDOW_ACTIVE", settleEx.getStableCode());
        } finally {
            org.springframework.test.util.ReflectionTestUtils.setField(service, "telemetryHub", null);
        }
    }

    @Test
    void compoundExamEnforcesBlindMaskingAndFinishSettleWindow() {
        var hub = new StudioTelemetryHub(mapper);
        org.springframework.test.util.ReflectionTestUtils.setField(service, "telemetryHub", hub);
        try {
            var studentRole = com.mavis.common.entity.Role.builder().code("STUDENT").build();
            var studentUser = com.mavis.common.entity.User.builder().id(UUID.randomUUID()).role(studentRole).build();
            session.setTriggeredBy(studentUser);
            session.setConfirmedServiceMappings(Map.of(
                    "order-service", UUID.randomUUID().toString(),
                    "payment", UUID.randomUUID().toString(),
                    "cart", UUID.randomUUID().toString()));
            ((ObjectNode) session.getScenarioConfig()).putObject("exerciseCriteria")
                    .put("exerciseType", "CUSTOM")
                    .put("blindMode", true)
                    .put("predictionRequired", true)
                    .put("predictionMode", "ROOT_CAUSE")
                    .put("maxP95Ms", 500);
            ObjectNode initState = ((ObjectNode) session.getScenarioConfig()).putObject("initialState").put("initialLoadRps", 15);
            initState.putArray("stoppedServices").add("cart");
            initState.putObject("cpuLimits").put("payment", 10);

            ObjectNode frame = mapper.createObjectNode().put("observedAt", "2026-12-06T02:20:00Z");
            var svcs = frame.putArray("services");
            svcs.addObject().put("service", "order-service").put("replicas", 1).put("runningReplicas", 1).put("cpuQuotaPercent", 100);
            svcs.addObject().put("service", "payment").put("replicas", 1).put("runningReplicas", 1).put("cpuQuotaPercent", 10);
            svcs.addObject().put("service", "cart").put("replicas", 1).put("runningReplicas", 0).put("cpuQuotaPercent", 100);
            service.telemetry(id, new RuntimeStudioService.TelemetryRequest(id, session.getResourceProject(), frame));

            when(access.requireCurrentActiveUser()).thenReturn(studentUser);
            var blindView = service.state(id);
            assertFalse(blindView.path("telemetry").path("services").get(1).has("cpuQuotaPercent"));
            assertEquals(1, blindView.path("telemetry").path("services").get(2).path("runningReplicas").asInt());

            var unlocked = service.submitPrediction(id, new RuntimeStudioService.PredictionRequest(
                    java.util.List.of("cart", "payment"), "cart down + payment throttled"));
            assertEquals(10, unlocked.path("telemetry").path("services").get(1).path("cpuQuotaPercent").asInt());
            assertEquals(0, unlocked.path("telemetry").path("services").get(2).path("runningReplicas").asInt());

            UUID scaleId = UUID.randomUUID();
            service.submit(id, new RuntimeStudioService.ActionRequest(scaleId, "SCALE", "order-service", 2));
            // Pending initial CPU setup must be applied before the queued user action.
            var setupPoll = service.poll(id, session.getResourceProject());
            assertEquals("THROTTLE_CPU", setupPoll.path("command").path("action").asText());
            assertEquals("payment", setupPoll.path("command").path("service").asText());
            assertEquals(10, setupPoll.path("command").path("cpuPercent").asInt());
            UUID setupId = UUID.fromString(setupPoll.path("command").path("actionId").asText());
            service.acknowledge(id, new RuntimeStudioService.AckRequest(setupId, id, session.getResourceProject(), "CONFIRMED",
                    mapper.createObjectNode().put("confirmed", true).put("action", "THROTTLE_CPU").put("service", "payment")
                            .put("replicasBefore", 1).put("replicasAfter", 1).set("metricsAfter", mapper.createObjectNode().put("cpuPercent", 10))));
            var scalePoll = service.poll(id, session.getResourceProject());
            assertEquals(scaleId.toString(), scalePoll.path("command").path("actionId").asText());
            service.acknowledge(id, new RuntimeStudioService.AckRequest(scaleId, id, session.getResourceProject(), "CONFIRMED",
                    mapper.createObjectNode().put("confirmed", true).put("action", "SCALE").put("service", "order-service")
                            .put("replicasBefore", 1).put("replicasAfter", 2)));
            var settleEx = assertThrows(BusinessException.class, () -> service.finish(id));
            assertEquals("OBSERVATION_WINDOW_ACTIVE", settleEx.getStableCode());
            assertNotNull(settleEx.getDetails());
            assertTrue(settleEx.getDetails().containsKey("retryAfterSeconds"));
        } finally {
            org.springframework.test.util.ReflectionTestUtils.setField(service, "telemetryHub", null);
        }
    }

    @Test void emitsStableErrorCodesForStudioStatesAndPersistsAckDiagnostics() {
        var scaleEx = assertThrows(BusinessException.class, () -> service.submit(id,
                new RuntimeStudioService.ActionRequest(UUID.randomUUID(), "SCALE", "orders", 5)));
        assertEquals("REPLICA_BOUNDS_EXCEEDED", scaleEx.getStableCode());

        session.setSourceSnapshot(SourceSnapshot.builder().id(UUID.randomUUID()).build());
        var notReadyEx = assertThrows(BusinessException.class, () -> service.capture(id,
                new RuntimeStudioService.CaptureRequest("No telemetry yet", null, null)));
        assertEquals("STUDIO_TELEMETRY_NOT_READY", notReadyEx.getStableCode());

        UUID actionId = UUID.randomUUID();
        service.submit(id, new RuntimeStudioService.ActionRequest(actionId, "SCALE", "orders", 2));
        var busyActionEx = assertThrows(BusinessException.class, () -> service.submit(id,
                new RuntimeStudioService.ActionRequest(UUID.randomUUID(), "STOP", "orders", null)));
        assertEquals("STUDIO_ACTION_IN_PROGRESS", busyActionEx.getStableCode());

        service.poll(id, session.getResourceProject());
        var acked = service.acknowledge(id, new RuntimeStudioService.AckRequest(
                actionId, id, session.getResourceProject(), "FAILED", null,
                "DOCKER_UP_OUT_OF_MEMORY", "Container exited with OOM"));
        assertEquals("FAILED", acked.path("status").asText());
        var actionNode = service.state(id).path("actions").get(0);
        assertEquals("DOCKER_UP_OUT_OF_MEMORY", actionNode.path("errorCode").asText());
        assertEquals("Container exited with OOM", actionNode.path("errorMessage").asText());

        session.setExecutionStatus("STOPPED");
        var stoppedEx = assertThrows(BusinessException.class, () -> service.submit(id,
                new RuntimeStudioService.ActionRequest(UUID.randomUUID(), "STOP", "orders", null)));
        assertEquals("STUDIO_SESSION_NOT_RUNNING", stoppedEx.getStableCode());
    }

    // B05: Runner lease expiry, sliding renewal and the explicit renewal endpoint.
    @Test void b05ExpiredLeaseIsRejectedAcrossStudioRunnerEndpointsWhileLegacyTokenBlankStillWorks() {
        String lease = "lease-current";
        String resource = session.getResourceProject();
        session.setRunnerOwnerId("worker-a");
        session.setRunnerLeaseToken(lease);
        session.setRunnerFenceToken(5L);
        session.setRunnerLeaseExpiresAt(java.time.OffsetDateTime.now().minusSeconds(1));
        var guarded = studioWith(realRunnerGuard(lease, "worker-a", "5"), null);

        assertOwnershipLost(() -> guarded.poll(id, resource));
        assertOwnershipLost(() -> guarded.telemetry(id,
                new RuntimeStudioService.TelemetryRequest(id, resource, mapper.createObjectNode())));
        assertOwnershipLost(() -> guarded.heartbeatAction(id,
                new RuntimeStudioService.ActionHeartbeatRequest(id, resource, UUID.randomUUID(), "EXECUTING")));
        assertOwnershipLost(() -> guarded.acknowledge(id,
                new RuntimeStudioService.AckRequest(UUID.randomUUID(), id, resource, "CONFIRMED", mapper.createObjectNode())));
        assertOwnershipLost(() -> guarded.renewRunnerLease(id,
                new RuntimeStudioService.RunnerLeaseRenewRequest(id, resource)));

        // Legacy sessions without a lease token stay compatible.
        session.setRunnerLeaseToken(null);
        session.setRunnerOwnerId(null);
        session.setRunnerFenceToken(0L);
        session.setRunnerLeaseExpiresAt(java.time.OffsetDateTime.now().minusSeconds(1));
        var legacy = studioWith(realRunnerGuard(null, null, null), null);
        assertDoesNotThrow(() -> legacy.poll(id, resource));
    }

    @Test void b05SlidingRenewalExtendsSoonExpiringLeaseOnHealthyTraffic() {
        var coordinator = newCoordinator();
        org.springframework.test.util.ReflectionTestUtils.setField(service, "queueCoordinator", coordinator);
        String resource = session.getResourceProject();
        session.setRunnerOwnerId("worker-a");
        session.setRunnerLeaseToken("lease-current");
        session.setRunnerFenceToken(5L);

        java.time.OffsetDateTime soon = java.time.OffsetDateTime.now().plusSeconds(2);
        session.setRunnerLeaseExpiresAt(soon);
        assertDoesNotThrow(() -> service.poll(id, resource));
        assertTrue(session.getRunnerLeaseExpiresAt().isAfter(soon.plusSeconds(30)), "poll must extend a lease within half TTL");

        UUID actionId = UUID.randomUUID();
        service.submit(id, new RuntimeStudioService.ActionRequest(actionId, "START", "orders", null));
        service.poll(id, resource);
        soon = java.time.OffsetDateTime.now().plusSeconds(2);
        session.setRunnerLeaseExpiresAt(soon);
        var hb = service.heartbeatAction(id,
                new RuntimeStudioService.ActionHeartbeatRequest(id, resource, actionId, "EXECUTING"));
        assertTrue(hb.path("accepted").asBoolean());
        assertTrue(session.getRunnerLeaseExpiresAt().isAfter(soon.plusSeconds(30)), "heartbeat must extend a lease within half TTL");

        soon = java.time.OffsetDateTime.now().plusSeconds(2);
        session.setRunnerLeaseExpiresAt(soon);
        service.telemetry(id, new RuntimeStudioService.TelemetryRequest(id, resource,
                mapper.createObjectNode().put("observedAt", "2026-12-20T00:00:00Z")));
        assertTrue(session.getRunnerLeaseExpiresAt().isAfter(soon.plusSeconds(30)), "telemetry must extend a lease within half TTL");

        soon = java.time.OffsetDateTime.now().plusSeconds(2);
        session.setRunnerLeaseExpiresAt(soon);
        service.cancelStatus(id, resource);
        assertTrue(session.getRunnerLeaseExpiresAt().isAfter(soon.plusSeconds(30)), "cancel-status must extend a lease within half TTL");

        when(runner.requireAckRunnerLease(session)).thenReturn(true);
        ObjectNode result = mapper.createObjectNode().put("confirmed", true).put("action", "START").put("service", "orders")
                .put("replicasBefore", 0).put("replicasAfter", 1);
        result.putObject("metricsBefore").put("runningReplicas", 0);
        result.putObject("metricsAfter").put("runningReplicas", 1);
        soon = java.time.OffsetDateTime.now().plusSeconds(2);
        session.setRunnerLeaseExpiresAt(soon);
        service.acknowledge(id, new RuntimeStudioService.AckRequest(actionId, id, resource, "CONFIRMED", result));
        assertTrue(session.getRunnerLeaseExpiresAt().isAfter(soon.plusSeconds(30)), "acknowledge must extend a lease within half TTL");
    }

    @Test void b05LeaseRenewalEndpointExtendsExpiryAndValidatesIdentityForOwnedNonInteractiveSession() {
        var coordinator = newCoordinator();
        session.setScenarioConfig(mapper.createObjectNode()); // non-interactive Runner session
        session.setRunnerOwnerId("worker-a");
        session.setRunnerLeaseToken("lease-current");
        session.setRunnerFenceToken(5L);
        java.time.OffsetDateTime soon = java.time.OffsetDateTime.now().plusSeconds(2);
        session.setRunnerLeaseExpiresAt(soon);
        String resource = session.getResourceProject();

        var guarded = studioWith(realRunnerGuard("lease-current", "worker-a", "5"), coordinator);
        var renewed = guarded.renewRunnerLease(id,
                new RuntimeStudioService.RunnerLeaseRenewRequest(id, resource));
        assertEquals(id.toString(), renewed.path("sessionId").asText());
        assertEquals(resource, renewed.path("resourceProject").asText());
        assertEquals(5L, renewed.path("runnerFenceToken").asLong());
        assertTrue(java.time.OffsetDateTime.parse(renewed.path("leaseExpiresAt").asText()).isAfter(soon.plusSeconds(30)));
        assertTrue(session.getRunnerLeaseExpiresAt().isAfter(soon.plusSeconds(30)));
        assertEquals("lease-current", session.getRunnerLeaseToken());
        assertEquals("worker-a", session.getRunnerOwnerId());
        assertEquals(5L, session.getRunnerFenceToken());

        java.time.OffsetDateTime unchanged = session.getRunnerLeaseExpiresAt();
        var wrongOwner = studioWith(realRunnerGuard("lease-current", "other-worker", "5"), coordinator);
        assertOwnershipLost(() -> wrongOwner.renewRunnerLease(id,
                new RuntimeStudioService.RunnerLeaseRenewRequest(id, resource)));
        var wrongFence = studioWith(realRunnerGuard("lease-current", "worker-a", "6"), coordinator);
        assertOwnershipLost(() -> wrongFence.renewRunnerLease(id,
                new RuntimeStudioService.RunnerLeaseRenewRequest(id, resource)));
        var rotatedOldToken = studioWith(realRunnerGuard("lease-old", "worker-a", "5"), coordinator);
        assertOwnershipLost(() -> rotatedOldToken.renewRunnerLease(id,
                new RuntimeStudioService.RunnerLeaseRenewRequest(id, resource)));
        assertEquals(unchanged, session.getRunnerLeaseExpiresAt());

        var mismatch = assertThrows(BusinessException.class, () -> guarded.renewRunnerLease(id,
                new RuntimeStudioService.RunnerLeaseRenewRequest(UUID.randomUUID(), resource)));
        assertEquals(com.mavis.common.exception.ErrorCode.CONFLICT, mismatch.getErrorCode());

        // Old v1 Runners that omit Owner/Fence headers may still renew with the current lease token.
        java.time.OffsetDateTime beforeOldRunner = java.time.OffsetDateTime.now().plusSeconds(2);
        session.setRunnerLeaseExpiresAt(beforeOldRunner);
        var oldRunner = studioWith(realRunnerGuard("lease-current", null, null), coordinator);
        var again = oldRunner.renewRunnerLease(id, new RuntimeStudioService.RunnerLeaseRenewRequest(id, resource));
        assertTrue(java.time.OffsetDateTime.parse(again.path("leaseExpiresAt").asText()).isAfter(beforeOldRunner.plusSeconds(30)));
        assertEquals("lease-current", session.getRunnerLeaseToken());
        assertEquals(5L, session.getRunnerFenceToken());
    }

    // E02 round 5: cleanup-authorization metadata must work for managed non-interactive sessions, without weakening
    // the interactive-only business guard on Studio APIs.
    @Test void e02_1NonInteractiveExpiredLease_AuthorizesAndPreservesExistingMetadata() {
        session.setScenarioConfig(mapper.createObjectNode()); // explicitly non-interactive
        session.setExecutionStatus("RUNNING");
        session.setCompletedAt(null);
        session.setRunnerOwnerId("worker-a");
        session.setRunnerLeaseToken("lease-a");
        session.setRunnerFenceToken(7L);
        session.setRunnerLeaseExpiresAt(java.time.OffsetDateTime.now().minusSeconds(5));
        ObjectNode metadata = mapper.createObjectNode().put("retentionProbe", "keep-me");
        metadata.putObject("custom").put("version", 3);
        session.setStudioControl(metadata);
        var maintenance = studioWith(realRunnerGuard(null, null, null), newCoordinator());

        var result = maintenance.authorizeCleanup(id, new RuntimeStudioService.CleanupAuthorizationRequest(id,
                session.getResourceProject(), "worker-a", 7L, null));
        assertTrue(result.path("authorized").asBoolean());
        assertEquals("LEASE_EXPIRED", result.path("reason").asText());
        assertTrue(result.path("cleanupFenced").asBoolean());
        assertEquals("keep-me", session.getStudioControl().path("retentionProbe").asText());
        assertEquals(3, session.getStudioControl().path("custom").path("version").asInt());
        assertTrue(session.getStudioControl().path("cleanupAuthorization").isObject());
    }

    @Test void e02_2NonInteractiveActiveLease_RefusesWithoutThrowingOrChangingMetadata() {
        session.setScenarioConfig(mapper.createObjectNode());
        session.setExecutionStatus("RUNNING");
        session.setCompletedAt(null);
        session.setRunnerOwnerId("worker-a");
        session.setRunnerLeaseToken("lease-a");
        session.setRunnerFenceToken(7L);
        session.setRunnerLeaseExpiresAt(java.time.OffsetDateTime.now().plusSeconds(60));
        ObjectNode metadata = mapper.createObjectNode().put("retentionProbe", "keep-me");
        session.setStudioControl(metadata);
        var maintenance = studioWith(realRunnerGuard(null, null, null), newCoordinator());

        var result = maintenance.authorizeCleanup(id, new RuntimeStudioService.CleanupAuthorizationRequest(id,
                session.getResourceProject(), "worker-b", 8L, null));
        assertFalse(result.path("authorized").asBoolean());
        assertEquals("OTHER_OWNER_LEASE_ACTIVE", result.path("reason").asText());
        assertEquals("keep-me", session.getStudioControl().path("retentionProbe").asText());
        assertFalse(session.getStudioControl().has("cleanupAuthorization"));
        assertEquals("RUNNING", session.getExecutionStatus());
    }

    @Test void e02_3NonInteractiveTerminalSession_AuthorizesWithoutInteractiveGuard() {
        session.setScenarioConfig(mapper.createObjectNode());
        session.setExecutionStatus("COMPLETED");
        session.setCompletedAt(java.time.OffsetDateTime.now());
        session.setRunnerOwnerId("worker-a");
        session.setRunnerLeaseToken("lease-a");
        session.setRunnerFenceToken(7L);
        session.setRunnerLeaseExpiresAt(java.time.OffsetDateTime.now().plusSeconds(60));
        session.setStudioControl(mapper.createObjectNode().put("retentionProbe", "keep-me"));
        var maintenance = studioWith(realRunnerGuard(null, null, null), newCoordinator());

        var result = maintenance.authorizeCleanup(id, new RuntimeStudioService.CleanupAuthorizationRequest(id,
                session.getResourceProject(), "worker-b", 8L, null));
        assertTrue(result.path("authorized").asBoolean());
        assertEquals("SESSION_TERMINAL", result.path("reason").asText());
        assertEquals("keep-me", session.getStudioControl().path("retentionProbe").asText());
        assertTrue(session.getStudioControl().path("cleanupAuthorization").isObject());
        assertEquals("COMPLETED", session.getExecutionStatus());
    }

    @Test void e02_4InteractiveStudioCleanupStillWorksAndInteractiveGuardRemains() {
        session.setExecutionStatus("RUNNING");
        session.setCompletedAt(null);
        session.setRunnerOwnerId("worker-a");
        session.setRunnerLeaseToken("lease-a");
        session.setRunnerFenceToken(9L);
        session.setRunnerLeaseExpiresAt(java.time.OffsetDateTime.now().minusSeconds(5));
        var maintenance = studioWith(realRunnerGuard(null, null, null), newCoordinator());

        var authorized = maintenance.authorizeCleanup(id, new RuntimeStudioService.CleanupAuthorizationRequest(id,
                session.getResourceProject(), "worker-a", 9L, null));
        assertTrue(authorized.path("authorized").asBoolean());
        assertEquals("LEASE_EXPIRED", authorized.path("reason").asText());
        assertTrue(session.getStudioControl().path("cleanupAuthorization").isObject());

        // Cleanup metadata is allowed, but the interactive-only Studio API guard is still enforced.
        session.setScenarioConfig(mapper.createObjectNode().put("interactiveStudio", false));
        var guard = assertThrows(BusinessException.class, () -> service.finish(id));
        assertEquals(com.mavis.common.exception.ErrorCode.CONFLICT, guard.getErrorCode());
        assertTrue(guard.getMessage().contains("does not support interactive Studio"));
    }

    @Test void e03_CleanupFenceSurvivesRepeatedAuthorizationAndBlocksLeaseUntilRecovery() {
        session.setScenarioConfig(mapper.createObjectNode().put("interactiveStudio", true));
        session.setExecutionStatus("RUNNING");
        session.setCompletedAt(null);
        session.setRunnerOwnerId("worker-a");
        session.setRunnerLeaseToken("lease-a");
        session.setRunnerFenceToken(11L);
        session.setRunnerLeaseExpiresAt(java.time.OffsetDateTime.now().minusSeconds(5));
        var coordinator = newCoordinator();
        var firstService = studioWith(realRunnerGuard(null, null, null), coordinator);
        var request = new RuntimeStudioService.CleanupAuthorizationRequest(id, session.getResourceProject(), "worker-a", 11L, null);

        var first = firstService.authorizeCleanup(id, request);
        assertTrue(first.path("authorized").asBoolean());
        String authorizedAt = session.getStudioControl().path("cleanupAuthorization").path("authorizedAt").asText();
        assertFalse(authorizedAt.isBlank());

        // Backend restart/retry: a fresh service instance sees the persisted fence and authorizes the idempotent retry.
        var restartedService = new RuntimeStudioService(sessions, access, labs, realRunnerGuard(null, null, null), mapper);
        var second = restartedService.authorizeCleanup(id, request);
        assertTrue(second.path("authorized").asBoolean());
        assertEquals("LEASE_EXPIRED", second.path("reason").asText());
        assertEquals(authorizedAt, session.getStudioControl().path("cleanupAuthorization").path("authorizedAt").asText());
        assertNull(newCoordinator().issueRunnerLease(id, "worker-new"));
        assertEquals("lease-a", session.getRunnerLeaseToken());
    }

    // Final patch round 5: ACK ownership while a lease is active; maintenance outbox and committed results stay consistent.
    @Test void finalPatchActiveLeaseHeaderlessMaintenanceAckSamePinnedGenerationAndCommittedConsistency() {
        var coordinator = newCoordinator();
        String resource = session.getResourceProject();
        session.setRunnerOwnerId("worker-a");
        session.setRunnerLeaseToken("lease-a");
        session.setRunnerFenceToken(5L);
        session.setRunnerLeaseExpiresAt(java.time.OffsetDateTime.now().plusSeconds(60));
        UUID actionId = UUID.randomUUID();
        service.submit(id, new RuntimeStudioService.ActionRequest(actionId, "START", "orders", null));
        service.poll(id, resource);
        java.time.OffsetDateTime expiration = session.getRunnerLeaseExpiresAt();
        assertEquals(5L, findAction(actionId).path("runnerFenceToken").asLong());
        ObjectNode result = confirmedStartResult();
        var maintenance = studioWith(realRunnerGuard(null, null, null), coordinator);

        var acked = maintenance.acknowledge(id, new RuntimeStudioService.AckRequest(actionId, id, resource, "CONFIRMED", result));
        assertEquals("CONFIRMED", acked.path("status").asText());
        assertEquals(expiration, session.getRunnerLeaseExpiresAt());
        String completedAt = findAction(actionId).path("completedAt").asText();

        var replay = maintenance.acknowledge(id, new RuntimeStudioService.AckRequest(actionId, id, resource, "CONFIRMED", result));
        assertEquals("CONFIRMED", replay.path("status").asText());
        var conflict = assertThrows(BusinessException.class, () -> maintenance.acknowledge(id,
                new RuntimeStudioService.AckRequest(actionId, id, resource, "CONFIRMED", confirmedStartResult().put("replicasAfter", 2))));
        assertEquals(com.mavis.common.exception.ErrorCode.CONFLICT, conflict.getErrorCode());
        assertEquals("CONFIRMED", findAction(actionId).path("status").asText());
        assertEquals(1, findAction(actionId).path("result").path("replicasAfter").asInt());
        assertEquals(completedAt, findAction(actionId).path("completedAt").asText());
    }

    @Test void finalPatchActiveLeaseHeaderlessLegacyUnpinnedAckRejectedButOwnerHeaderStillWorks() {
        String resource = session.getResourceProject();
        UUID actionId = UUID.randomUUID();
        service.submit(id, new RuntimeStudioService.ActionRequest(actionId, "START", "orders", null));
        service.poll(id, resource); // dispatched before any lease: legacy unpinned action
        assertFalse(findAction(actionId).hasNonNull("runnerFenceToken"));
        session.setRunnerOwnerId("worker-a");
        session.setRunnerLeaseToken("lease-a");
        session.setRunnerFenceToken(5L);
        session.setRunnerLeaseExpiresAt(java.time.OffsetDateTime.now().plusSeconds(60));
        ObjectNode result = confirmedStartResult();
        var maintenance = studioWith(realRunnerGuard(null, null, null), newCoordinator());

        var rejected = assertThrows(BusinessException.class, () -> maintenance.acknowledge(id,
                new RuntimeStudioService.AckRequest(actionId, id, resource, "CONFIRMED", result)));
        assertEquals(com.mavis.common.exception.ErrorCode.CONFLICT, rejected.getErrorCode());
        assertEquals("STALE_ACTION_GENERATION", rejected.getStableCode());
        assertEquals("RUNNING", findAction(actionId).path("status").asText());
        assertTrue(findAction(actionId).path("result").isMissingNode() || findAction(actionId).path("result").isNull());

        // A valid current lease header remains compatible for a legacy unpinned action.
        var owner = studioWith(realRunnerGuard("lease-a", "worker-a", "5"), newCoordinator());
        var acked = owner.acknowledge(id, new RuntimeStudioService.AckRequest(actionId, id, resource, "CONFIRMED", result));
        assertEquals("CONFIRMED", acked.path("status").asText());
        assertEquals("CONFIRMED", findAction(actionId).path("status").asText());
    }

    // E01 round 5: unresolved ACTION_RECOVERY_REQUIRED must be consistent across Finish/Submit/Capture/Poll.
    @Test void e01_1ConfirmedPlusRecoveryRequired_FinishIsRejectedWithoutEvaluation() {
        var recoveryId = PrepareConfirmedAndRecoveryAction();
        ((ObjectNode) session.getScenarioConfig()).putObject("exerciseCriteria").put("exerciseType", "CHANGE_IMPACT");
        var ex = assertThrows(BusinessException.class, () -> service.finish(id));
        assertEquals(com.mavis.common.exception.ErrorCode.CONFLICT, ex.getErrorCode());
        assertEquals("STUDIO_ACTION_RECOVERY_REQUIRED", ex.getStableCode());
        assertFalse(session.getStudioControl().path("finishRequested").asBoolean());
        assertFalse(session.getStudioControl().has("finalExerciseEvaluation"));
        assertFalse(session.getStudioControl().has("snapshots"));
        assertEquals("INTERRUPTED", findAction(recoveryId).path("status").asText());
        assertEquals("ACTION_RECOVERY_REQUIRED", findAction(recoveryId).path("errorCode").asText());
        assertEquals("RUNNING", session.getExecutionStatus());
    }

    @Test void e01_2SubmitWhileRecoveryRequired_IsRejectedWithoutAddingAction() {
        PrepareConfirmedAndRecoveryAction();
        int before = session.getStudioControl().withArray("actions").size();
        var ex = assertThrows(BusinessException.class, () -> service.submit(id,
                new RuntimeStudioService.ActionRequest(UUID.randomUUID(), "START", "orders", null)));
        assertEquals(com.mavis.common.exception.ErrorCode.CONFLICT, ex.getErrorCode());
        assertEquals("STUDIO_ACTION_RECOVERY_REQUIRED", ex.getStableCode());
        assertEquals(before, session.getStudioControl().withArray("actions").size());
    }

    @Test void e01_4PollWhileRecoveryRequired_ReturnsNoCommandAndNotFinish() {
        var recoveryId = PrepareConfirmedAndRecoveryAction();
        var poll = studioWith(realRunnerGuard("lease-b", "worker-b", "102"), newCoordinator())
                .poll(id, session.getResourceProject());
        assertFalse(poll.path("finishRequested").asBoolean());
        assertFalse(poll.path("cancelRequested").asBoolean());
        assertFalse(poll.hasNonNull("command"));
        assertEquals("INTERRUPTED", findAction(recoveryId).path("status").asText());
        assertEquals("ACTION_RECOVERY_REQUIRED", findAction(recoveryId).path("errorCode").asText());
        assertFalse(session.getStudioControl().path("finishRequested").asBoolean());
    }

    @Test void e01_5RecoveryAfterFinishRequest_WithdrawsFinishAndBlocksBothFinishAndSubmit() {
        var actionId = UUID.randomUUID();
        String resource = session.getResourceProject();
        service.submit(id, new RuntimeStudioService.ActionRequest(actionId, "START", "orders", null));
        service.poll(id, resource);
        service.acknowledge(id, new RuntimeStudioService.AckRequest(actionId, id, resource, "CONFIRMED", confirmedStartResult()));
        service.finish(id);
        assertTrue(session.getStudioControl().path("finishRequested").asBoolean());
        ((ObjectNode) session.getStudioControl()).putObject("finalExerciseEvaluation").put("autoScorePercent", 0);
        String recoveryId = UUID.randomUUID().toString();
        ObjectNode recovery = ((ObjectNode) session.getStudioControl()).withArray("actions").addObject()
                .put("actionId", recoveryId).put("action", "START").put("service", "orders")
                .put("status", "INTERRUPTED").put("errorCode", "ACTION_RECOVERY_REQUIRED")
                .put("errorMessage", "stale generation; outcome unknown")
                .put("requestedAt", java.time.OffsetDateTime.now().toString())
                .put("completedAt", java.time.OffsetDateTime.now().toString());

        // Even before poll withdraws the old finish request, a repeated Finish/Submit must return the stable error.
        var finishBeforePoll = assertThrows(BusinessException.class, () -> service.finish(id));
        assertEquals("STUDIO_ACTION_RECOVERY_REQUIRED", finishBeforePoll.getStableCode());
        var stateBeforePoll = service.state(id);
        assertFalse(stateBeforePoll.path("finishRequested").asBoolean()); // read-only view is already consistent
        assertFalse(stateBeforePoll.has("finalExerciseEvaluation"));
        assertTrue(session.getStudioControl().path("finishRequested").asBoolean()); // persisted flag cleared on next poll

        var poll = service.poll(id, resource);
        assertFalse(poll.path("finishRequested").asBoolean());
        assertFalse(poll.hasNonNull("command"));
        assertFalse(session.getStudioControl().path("finishRequested").asBoolean());
        assertFalse(session.getStudioControl().has("finalExerciseEvaluation"));
        assertEquals("INTERRUPTED", findAction(UUID.fromString(recoveryId)).path("status").asText());

        var finishAfterPoll = assertThrows(BusinessException.class, () -> service.finish(id));
        assertEquals("STUDIO_ACTION_RECOVERY_REQUIRED", finishAfterPoll.getStableCode());
        var submitAfterPoll = assertThrows(BusinessException.class, () -> service.submit(id,
                new RuntimeStudioService.ActionRequest(UUID.randomUUID(), "STOP", "orders", null)));
        assertEquals("STUDIO_ACTION_RECOVERY_REQUIRED", submitAfterPoll.getStableCode());
    }

    @Test void e01_6CaptureIsRejectedDuringRecovery_StateAndTelemetryStillWork() {
        var recoveryId = PrepareConfirmedAndRecoveryAction();
        ((ObjectNode) session.getScenarioConfig()).putObject("exerciseCriteria").put("exerciseType", "CHANGE_IMPACT");

        var capture = assertThrows(BusinessException.class, () -> service.capture(id,
                new RuntimeStudioService.CaptureRequest("evidence while outcome unknown")));
        assertEquals(com.mavis.common.exception.ErrorCode.CONFLICT, capture.getErrorCode());
        assertEquals("STUDIO_ACTION_RECOVERY_REQUIRED", capture.getStableCode());
        assertFalse(session.getStudioControl().has("snapshots"));
        assertFalse(session.getStudioControl().has("finalExerciseEvaluation"));

        var state = service.state(id);
        assertEquals("INTERRUPTED", state.path("actions").get(1).path("status").asText());
        var recoveryNode = state.path("actions").findValues("errorCode").stream()
                .anyMatch(n -> "ACTION_RECOVERY_REQUIRED".equals(n.asText()));
        assertTrue(recoveryNode);

        var telemetry = mapper.createObjectNode().put("observedAt", java.time.OffsetDateTime.now().toString());
        telemetry.putObject("metrics").put("errorRate", 0.0);
        var ackTelemetry = service.telemetry(id, new RuntimeStudioService.TelemetryRequest(id, session.getResourceProject(), telemetry));
        assertEquals(id.toString(), ackTelemetry.path("sessionId").asText());
        assertEquals("INTERRUPTED", findAction(recoveryId).path("status").asText());
        assertEquals("ACTION_RECOVERY_REQUIRED", findAction(recoveryId).path("errorCode").asText());
    }

    private UUID PrepareConfirmedAndRecoveryAction()
    {
        String resource = session.getResourceProject();
        session.setExecutionStatus("RUNNING");
        session.setCompletedAt(null);
        session.setRunnerOwnerId("worker-a");
        session.setRunnerLeaseToken("lease-a");
        session.setRunnerFenceToken(101L);
        session.setRunnerLeaseExpiresAt(java.time.OffsetDateTime.now().plusSeconds(60));
        var coordinator = newCoordinator();
        UUID confirmedId = UUID.randomUUID();
        service.submit(id, new RuntimeStudioService.ActionRequest(confirmedId, "START", "orders", null));
        service.poll(id, resource);
        studioWith(realRunnerGuard("lease-a", "worker-a", "101"), coordinator)
                .acknowledge(id, new RuntimeStudioService.AckRequest(confirmedId, id, resource, "CONFIRMED", confirmedStartResult()));
        assertEquals("CONFIRMED", findAction(confirmedId).path("status").asText());

        UUID recoveryId = UUID.randomUUID();
        service.submit(id, new RuntimeStudioService.ActionRequest(recoveryId, "START", "orders", null));
        service.poll(id, resource);
        session.setRunnerOwnerId("worker-b");
        session.setRunnerLeaseToken("lease-b");
        session.setRunnerFenceToken(102L);
        session.setRunnerLeaseExpiresAt(java.time.OffsetDateTime.now().plusSeconds(60));
        var recoveryPoll = studioWith(realRunnerGuard("lease-b", "worker-b", "102"), coordinator).poll(id, resource);
        assertFalse(recoveryPoll.hasNonNull("command"));
        assertEquals("INTERRUPTED", findAction(recoveryId).path("status").asText());
        assertEquals("ACTION_RECOVERY_REQUIRED", findAction(recoveryId).path("errorCode").asText());
        return recoveryId;
    }

    // D02/D04 round 4: stale execution generation must never reach Docker; cleanup authorization fences reallocation.
    @Test void d02StaleGenerationPollDoesNotDispatchOrRepinAndMarksRecovery() {
        var coordinator = newCoordinator();
        String resource = session.getResourceProject();
        session.setRunnerOwnerId("worker-a");
        session.setRunnerLeaseToken("lease-a");
        session.setRunnerFenceToken(101L);
        session.setRunnerLeaseExpiresAt(java.time.OffsetDateTime.now().plusSeconds(60));
        UUID actionId = UUID.randomUUID();
        service.submit(id, new RuntimeStudioService.ActionRequest(actionId, "START", "orders", null));
        var first = service.poll(id, resource);
        assertTrue(first.hasNonNull("command"));
        assertEquals(101L, findAction(actionId).path("runnerFenceToken").asLong());
        assertFalse(findAction(actionId).hasNonNull("lastHeartbeatAt"));

        session.setRunnerOwnerId("worker-b");
        session.setRunnerLeaseToken("lease-b");
        session.setRunnerFenceToken(102L);
        var newRunner = studioWith(realRunnerGuard("lease-b", "worker-b", "102"), coordinator);
        var stalePoll = newRunner.poll(id, resource);
        assertFalse(stalePoll.hasNonNull("command"));
        assertFalse(stalePoll.path("finishRequested").asBoolean());
        assertFalse(stalePoll.path("cancelRequested").asBoolean());
        var recovered = findAction(actionId);
        assertEquals("INTERRUPTED", recovered.path("status").asText());
        assertEquals("ACTION_RECOVERY_REQUIRED", recovered.path("errorCode").asText());
        assertEquals(101L, recovered.path("runnerFenceToken").asLong());
        assertEquals("worker-a", recovered.path("runnerOwnerId").asText());
        assertTrue(recovered.hasNonNull("completedAt"));
        assertFalse(recovered.path("status").asText().equals("FAILED"));
        assertFalse(recovered.path("status").asText().equals("CONFIRMED"));

        // A second poll (new Runner without any local journal) still cannot receive or repin the old action.
        var second = newRunner.poll(id, resource);
        assertFalse(second.hasNonNull("command"));
        assertEquals(101L, findAction(actionId).path("runnerFenceToken").asLong());
        assertEquals("ACTION_RECOVERY_REQUIRED", findAction(actionId).path("errorCode").asText());
    }

    @Test void d02StaleGenerationHeartbeatDoesNotRenewLastHeartbeatOrRepin() {
        var coordinator = newCoordinator();
        String resource = session.getResourceProject();
        session.setRunnerOwnerId("worker-a");
        session.setRunnerLeaseToken("lease-a");
        session.setRunnerFenceToken(101L);
        session.setRunnerLeaseExpiresAt(java.time.OffsetDateTime.now().plusSeconds(60));
        UUID actionId = UUID.randomUUID();
        service.submit(id, new RuntimeStudioService.ActionRequest(actionId, "START", "orders", null));
        service.poll(id, resource);
        assertEquals("RUNNING", findAction(actionId).path("status").asText());
        assertFalse(findAction(actionId).hasNonNull("lastHeartbeatAt"));

        session.setRunnerOwnerId("worker-b");
        session.setRunnerLeaseToken("lease-b");
        session.setRunnerFenceToken(102L);
        var newRunner = studioWith(realRunnerGuard("lease-b", "worker-b", "102"), coordinator);
        var heartbeat = newRunner.heartbeatAction(id, new RuntimeStudioService.ActionHeartbeatRequest(id, resource, actionId, "EXECUTING"));
        assertFalse(heartbeat.path("accepted").asBoolean());
        assertEquals("INTERRUPTED", heartbeat.path("actionStatus").asText());
        assertTrue(heartbeat.path("cancelRequested").asBoolean());
        assertEquals("ACTION_RECOVERY_REQUIRED", heartbeat.path("errorCode").asText());
        var recovered = findAction(actionId);
        assertEquals("INTERRUPTED", recovered.path("status").asText());
        assertEquals("ACTION_RECOVERY_REQUIRED", recovered.path("errorCode").asText());
        assertFalse(recovered.hasNonNull("lastHeartbeatAt"));
        assertFalse(recovered.hasNonNull("startedAt"));
        assertEquals(101L, recovered.path("runnerFenceToken").asLong());
        assertEquals("worker-a", recovered.path("runnerOwnerId").asText());

        // Heartbeat after reconciliation must still be rejected without refreshing liveness.
        var again = newRunner.heartbeatAction(id, new RuntimeStudioService.ActionHeartbeatRequest(id, resource, actionId, "ACK_PENDING"));
        assertFalse(again.path("accepted").asBoolean());
        assertTrue(again.path("cancelRequested").asBoolean());
        assertFalse(findAction(actionId).hasNonNull("lastHeartbeatAt"));
    }

    @Test void d02MatchingGenerationPollAndHeartbeatContinueNormally() {
        var coordinator = newCoordinator();
        String resource = session.getResourceProject();
        session.setRunnerOwnerId("worker-a");
        session.setRunnerLeaseToken("lease-a");
        session.setRunnerFenceToken(101L);
        session.setRunnerLeaseExpiresAt(java.time.OffsetDateTime.now().plusSeconds(60));
        UUID actionId = UUID.randomUUID();
        service.submit(id, new RuntimeStudioService.ActionRequest(actionId, "START", "orders", null));
        var owner = studioWith(realRunnerGuard("lease-a", "worker-a", "101"), coordinator);
        var poll = owner.poll(id, resource);
        assertTrue(poll.hasNonNull("command"));
        assertEquals(101L, findAction(actionId).path("runnerFenceToken").asLong());
        var heartbeat = owner.heartbeatAction(id, new RuntimeStudioService.ActionHeartbeatRequest(id, resource, actionId, "EXECUTING"));
        assertTrue(heartbeat.path("accepted").asBoolean());
        assertEquals("RUNNING", heartbeat.path("actionStatus").asText());
        assertFalse(heartbeat.path("cancelRequested").asBoolean());
        assertEquals("RUNNING", findAction(actionId).path("status").asText());
        assertTrue(findAction(actionId).hasNonNull("startedAt"));
        assertTrue(findAction(actionId).hasNonNull("lastHeartbeatAt"));
        assertEquals(101L, findAction(actionId).path("runnerFenceToken").asLong());
    }

    @Test void d02LegacyUnpinnedActionKeepsPollAndAckCompatibilityWithoutRepin() {
        String resource = session.getResourceProject();
        UUID actionId = UUID.randomUUID();
        service.submit(id, new RuntimeStudioService.ActionRequest(actionId, "START", "orders", null));
        service.poll(id, resource);
        var legacy = findAction(actionId);
        assertEquals("RUNNING", legacy.path("status").asText());
        assertFalse(legacy.hasNonNull("runnerFenceToken"));

        session.setRunnerOwnerId("worker-a");
        session.setRunnerLeaseToken("lease-a");
        session.setRunnerFenceToken(101L);
        session.setRunnerLeaseExpiresAt(java.time.OffsetDateTime.now().plusSeconds(60));
        var owner = studioWith(realRunnerGuard("lease-a", "worker-a", "101"), newCoordinator());
        var poll = owner.poll(id, resource);
        assertTrue(poll.hasNonNull("command"));
        assertFalse(findAction(actionId).hasNonNull("runnerFenceToken"));
        var heartbeat = owner.heartbeatAction(id, new RuntimeStudioService.ActionHeartbeatRequest(id, resource, actionId, "EXECUTING"));
        assertTrue(heartbeat.path("accepted").asBoolean());
        var acked = owner.acknowledge(id, new RuntimeStudioService.AckRequest(actionId, id, resource, "CONFIRMED", confirmedStartResult()));
        assertEquals("CONFIRMED", acked.path("status").asText());
    }

    @Test void d02CommittedAckIdempotencySurvivesOwnershipRotation() {
        var coordinator = newCoordinator();
        String resource = session.getResourceProject();
        session.setRunnerOwnerId("worker-a");
        session.setRunnerLeaseToken("lease-a");
        session.setRunnerFenceToken(101L);
        session.setRunnerLeaseExpiresAt(java.time.OffsetDateTime.now().plusSeconds(60));
        UUID actionId = UUID.randomUUID();
        service.submit(id, new RuntimeStudioService.ActionRequest(actionId, "START", "orders", null));
        service.poll(id, resource);
        ObjectNode result = confirmedStartResult();
        studioWith(realRunnerGuard("lease-a", "worker-a", "101"), coordinator)
                .acknowledge(id, new RuntimeStudioService.AckRequest(actionId, id, resource, "CONFIRMED", result));
        String completedAt = findAction(actionId).path("completedAt").asText();

        session.setRunnerOwnerId("worker-b");
        session.setRunnerLeaseToken("lease-b");
        session.setRunnerFenceToken(102L);
        var newOwner = studioWith(realRunnerGuard("lease-b", "worker-b", "102"), coordinator);
        var same = newOwner.acknowledge(id, new RuntimeStudioService.AckRequest(actionId, id, resource, "CONFIRMED", result));
        assertEquals("CONFIRMED", same.path("status").asText());
        assertEquals(completedAt, findAction(actionId).path("completedAt").asText());
        var conflict = assertThrows(BusinessException.class, () -> newOwner.acknowledge(id,
                new RuntimeStudioService.AckRequest(actionId, id, resource, "FAILED", null)));
        assertEquals(com.mavis.common.exception.ErrorCode.CONFLICT, conflict.getErrorCode());
        assertEquals("CONFIRMED", findAction(actionId).path("status").asText());
        assertEquals(completedAt, findAction(actionId).path("completedAt").asText());
    }

    @Test void d04CleanupAuthorizationFencesNewLeasesAndQueuedClaims() {
        var coordinator = newCoordinator();
        String resource = session.getResourceProject();
        session.setExecutionStatus("RUNNING");
        session.setCompletedAt(null);
        session.setRunnerOwnerId(null);
        session.setRunnerLeaseToken(null);
        session.setRunnerFenceToken(null);
        var maintenance = studioWith(realRunnerGuard(null, null, null), coordinator);

        var authorized = maintenance.authorizeCleanup(id, new RuntimeStudioService.CleanupAuthorizationRequest(id, resource,
                null, null, null));
        assertTrue(authorized.path("authorized").asBoolean());
        assertEquals("NO_ACTIVE_LEASE", authorized.path("reason").asText());
        assertTrue(authorized.path("cleanupFenced").asBoolean());
        assertTrue(session.getStudioControl().path("cleanupAuthorization").isObject());
        assertFalse(session.getStudioControl().path("cleanupAuthorization").path("authorizedAt").asText().isBlank());
        assertNull(coordinator.issueRunnerLease(id, "worker-new"));
        assertNull(session.getRunnerLeaseToken());

        // A queued session authorized for cleanup leaves the claimable QUEUED state entirely.
        session.setExecutionStatus("QUEUED");
        session.setStudioControl(null);
        var queued = maintenance.authorizeCleanup(id, new RuntimeStudioService.CleanupAuthorizationRequest(id, resource,
                null, null, null));
        assertTrue(queued.path("authorized").asBoolean());
        assertEquals("CLEANUP_PENDING", session.getExecutionStatus());
        assertNull(coordinator.issueRunnerLease(id, "worker-new"));
    }

    // C05: ownership generation, committed-result immutability and headerless maintenance ACK reconciliation.
    @Test void c05StaleGenerationOutboxAckIsRejectedAndPreservesPendingAction() {
        var coordinator = newCoordinator();
        String resource = session.getResourceProject();
        session.setRunnerOwnerId("worker-a");
        session.setRunnerLeaseToken("lease-a");
        session.setRunnerFenceToken(1L);
        session.setRunnerLeaseExpiresAt(java.time.OffsetDateTime.now().plusSeconds(60));
        UUID actionId = UUID.randomUUID();
        service.submit(id, new RuntimeStudioService.ActionRequest(actionId, "START", "orders", null));
        service.poll(id, resource);
        var actionBefore = findAction(actionId);
        assertEquals("RUNNING", actionBefore.path("status").asText());
        assertEquals(1L, actionBefore.path("runnerFenceToken").asLong());
        assertEquals("worker-a", actionBefore.path("runnerOwnerId").asText());

        // Ownership rotated to worker-b while the old Runner's ACK_PENDING journal still exists.
        session.setRunnerOwnerId("worker-b");
        session.setRunnerLeaseToken("lease-b");
        session.setRunnerFenceToken(2L);
        session.setRunnerLeaseExpiresAt(java.time.OffsetDateTime.now().plusSeconds(60));
        ObjectNode result = confirmedStartResult();
        var maintenance = studioWith(realRunnerGuard(null, null, null), coordinator);
        var stale = assertThrows(BusinessException.class, () -> maintenance.acknowledge(id,
                new RuntimeStudioService.AckRequest(actionId, id, resource, "CONFIRMED", result)));
        assertEquals(com.mavis.common.exception.ErrorCode.CONFLICT, stale.getErrorCode());
        assertEquals("STALE_ACTION_GENERATION", stale.getStableCode());
        assertEquals("RUNNING", findAction(actionId).path("status").asText());
        assertTrue(findAction(actionId).path("result").isMissingNode() || findAction(actionId).path("result").isNull());

        var newOwner = studioWith(realRunnerGuard("lease-b", "worker-b", "2"), coordinator);
        var staleHeader = assertThrows(BusinessException.class, () -> newOwner.acknowledge(id,
                new RuntimeStudioService.AckRequest(actionId, id, resource, "CONFIRMED", result)));
        assertEquals("STALE_ACTION_GENERATION", staleHeader.getStableCode());
        assertEquals("RUNNING", findAction(actionId).path("status").asText());
    }

    @Test void c05CommittedResultCannotBeOverwrittenByLateGenerationAndSameResultIsIdempotent() {
        var coordinator = newCoordinator();
        String resource = session.getResourceProject();
        session.setRunnerOwnerId("worker-a");
        session.setRunnerLeaseToken("lease-a");
        session.setRunnerFenceToken(1L);
        session.setRunnerLeaseExpiresAt(java.time.OffsetDateTime.now().plusSeconds(60));
        UUID actionId = UUID.randomUUID();
        service.submit(id, new RuntimeStudioService.ActionRequest(actionId, "START", "orders", null));
        service.poll(id, resource);
        ObjectNode result = confirmedStartResult();
        var ownerA = studioWith(realRunnerGuard("lease-a", "worker-a", "1"), coordinator);
        ownerA.acknowledge(id, new RuntimeStudioService.AckRequest(actionId, id, resource, "CONFIRMED", result));
        String completedAt = findAction(actionId).path("completedAt").asText();
        assertEquals("CONFIRMED", findAction(actionId).path("status").asText());

        session.setRunnerOwnerId("worker-b");
        session.setRunnerLeaseToken("lease-b");
        session.setRunnerFenceToken(2L);
        session.setRunnerLeaseExpiresAt(java.time.OffsetDateTime.now().plusSeconds(60));
        ObjectNode different = confirmedStartResult().put("replicasAfter", 2);
        var maintenance = studioWith(realRunnerGuard(null, null, null), coordinator);
        var overwrite = assertThrows(BusinessException.class, () -> maintenance.acknowledge(id,
                new RuntimeStudioService.AckRequest(actionId, id, resource, "CONFIRMED", different)));
        assertEquals(com.mavis.common.exception.ErrorCode.CONFLICT, overwrite.getErrorCode());
        assertEquals("CONFIRMED", findAction(actionId).path("status").asText());
        assertEquals(1, findAction(actionId).path("result").path("replicasAfter").asInt());
        assertEquals(completedAt, findAction(actionId).path("completedAt").asText());

        var same = maintenance.acknowledge(id, new RuntimeStudioService.AckRequest(actionId, id, resource, "CONFIRMED", result));
        assertEquals("CONFIRMED", same.path("status").asText());
        assertEquals(completedAt, findAction(actionId).path("completedAt").asText());
        assertEquals(1, findAction(actionId).path("result").path("replicasAfter").asInt());
    }

    @Test void c05OutboxAckRequiresSameExecutionGenerationAndTerminalSessionIsProtected() {
        var coordinator = newCoordinator();
        String resource = session.getResourceProject();
        session.setRunnerOwnerId("worker-a");
        session.setRunnerLeaseToken("lease-a");
        session.setRunnerFenceToken(4L);
        session.setRunnerLeaseExpiresAt(java.time.OffsetDateTime.now().plusSeconds(60));
        UUID actionId = UUID.randomUUID();
        service.submit(id, new RuntimeStudioService.ActionRequest(actionId, "START", "orders", null));
        service.poll(id, resource);
        ObjectNode result = confirmedStartResult();

        // Same generation, lease later expires: maintenance may replay the stored outcome.
        session.setRunnerLeaseExpiresAt(java.time.OffsetDateTime.now().minusSeconds(5));
        var maintenance = studioWith(realRunnerGuard(null, null, null), coordinator);
        var acked = maintenance.acknowledge(id, new RuntimeStudioService.AckRequest(actionId, id, resource, "CONFIRMED", result));
        assertEquals("CONFIRMED", acked.path("status").asText());
        assertEquals("CONFIRMED", findAction(actionId).path("status").asText());

        // Another pending action under an active lease cannot be mutated from a headerless outbox once
        // its session became terminal.
        UUID pendingId = UUID.randomUUID();
        session.setExecutionStatus("RUNNING");
        session.setCompletedAt(null);
        session.setRunnerLeaseExpiresAt(java.time.OffsetDateTime.now().plusSeconds(60));
        service.submit(id, new RuntimeStudioService.ActionRequest(pendingId, "START", "orders", null));
        service.poll(id, resource);
        session.setCompletedAt(java.time.OffsetDateTime.now());
        var terminal = assertThrows(BusinessException.class, () -> maintenance.acknowledge(id,
                new RuntimeStudioService.AckRequest(pendingId, id, resource, "CONFIRMED", confirmedStartResult())));
        assertEquals("SESSION_STATE_CONFLICT", terminal.getStableCode());
        assertEquals("RUNNING", findAction(pendingId).path("status").asText());
    }

    @Test void c05CleanupAuthorizationHonorsActiveOwnerGenerationAndAllowsExpiryOrTerminal() {
        var coordinator = newCoordinator();
        String resource = session.getResourceProject();
        session.setExecutionStatus("RUNNING");
        session.setCompletedAt(null);
        session.setRunnerOwnerId("worker-a");
        session.setRunnerLeaseToken("lease-a");
        session.setRunnerFenceToken(7L);
        session.setRunnerLeaseExpiresAt(java.time.OffsetDateTime.now().plusSeconds(60));
        var maintenance = studioWith(realRunnerGuard(null, null, null), coordinator);
        String hash = sha256Hex("lease-a");

        var sameActive = maintenance.authorizeCleanup(id, new RuntimeStudioService.CleanupAuthorizationRequest(id, resource,
                "worker-a", 7L, hash));
        assertFalse(sameActive.path("authorized").asBoolean());
        assertEquals("LEASE_ACTIVE_SAME_GENERATION", sameActive.path("reason").asText());
        assertTrue(sameActive.path("leaseActive").asBoolean());

        var otherActive = maintenance.authorizeCleanup(id, new RuntimeStudioService.CleanupAuthorizationRequest(id, resource,
                "worker-b", 8L, sha256Hex("lease-b")));
        assertFalse(otherActive.path("authorized").asBoolean());
        assertEquals("OTHER_OWNER_LEASE_ACTIVE", otherActive.path("reason").asText());

        session.setRunnerLeaseExpiresAt(java.time.OffsetDateTime.now().minusSeconds(5));
        var expired = maintenance.authorizeCleanup(id, new RuntimeStudioService.CleanupAuthorizationRequest(id, resource,
                "worker-a", 7L, hash));
        assertTrue(expired.path("authorized").asBoolean());
        assertEquals("LEASE_EXPIRED", expired.path("reason").asText());
        assertFalse(expired.path("leaseActive").asBoolean());

        session.setRunnerLeaseExpiresAt(java.time.OffsetDateTime.now().plusSeconds(60));
        session.setExecutionStatus("COMPLETED");
        session.setCompletedAt(java.time.OffsetDateTime.now());
        var terminal = maintenance.authorizeCleanup(id, new RuntimeStudioService.CleanupAuthorizationRequest(id, resource,
                "worker-b", 8L, sha256Hex("lease-b")));
        assertTrue(terminal.path("authorized").asBoolean());
        assertEquals("SESSION_TERMINAL", terminal.path("reason").asText());
    }

    private JsonNode findAction(UUID actionId) {
        var actions = session.getStudioControl().path("actions");
        for (JsonNode node : actions) if (actionId.toString().equals(node.path("actionId").asText())) return node;
        throw new AssertionError("Action not found: " + actionId);
    }

    private ObjectNode confirmedStartResult() {
        ObjectNode result = mapper.createObjectNode().put("confirmed", true).put("action", "START").put("service", "orders")
                .put("replicasBefore", 0).put("replicasAfter", 1);
        result.putObject("metricsBefore").put("runningReplicas", 0);
        result.putObject("metricsAfter").put("runningReplicas", 1);
        return result;
    }

    private static String sha256Hex(String value) {
        try {
            return java.util.HexFormat.of().formatHex(java.security.MessageDigest.getInstance("SHA-256")
                    .digest(value.getBytes(java.nio.charset.StandardCharsets.UTF_8)));
        } catch (java.security.NoSuchAlgorithmException impossible) {
            throw new IllegalStateException(impossible);
        }
    }

    @Test void b05OwnershipProbeWorksForNonInteractiveOwnedSessionAndRejectsExpiredLease() {
        var coordinator = newCoordinator();
        session.setScenarioConfig(mapper.createObjectNode()); // non-interactive Runner session
        String resource = session.getResourceProject();
        session.setRunnerOwnerId("worker-a");
        session.setRunnerLeaseToken("lease-current");
        session.setRunnerFenceToken(5L);
        java.time.OffsetDateTime soon = java.time.OffsetDateTime.now().plusSeconds(2);
        session.setRunnerLeaseExpiresAt(soon);
        var guarded = studioWith(realRunnerGuard("lease-current", "worker-a", "5"), coordinator);

        var owned = guarded.verifyRunnerOwnership(id, resource);
        assertTrue(owned.path("owned").asBoolean());
        assertEquals(id.toString(), owned.path("sessionId").asText());
        assertEquals(resource, owned.path("resourceProject").asText());
        assertTrue(session.getRunnerLeaseExpiresAt().isAfter(soon.plusSeconds(30)));

        java.time.OffsetDateTime expired = java.time.OffsetDateTime.now().minusSeconds(5);
        session.setRunnerLeaseExpiresAt(expired);
        assertOwnershipLost(() -> guarded.verifyRunnerOwnership(id, resource));
        var mismatch = assertThrows(BusinessException.class, () -> studioWith(realRunnerGuard("lease-current", "worker-a", "5"), coordinator)
                .verifyRunnerOwnership(id, "mavisrun-ffffffffffffffffffffffffffffffff"));
        assertEquals(com.mavis.common.exception.ErrorCode.CONFLICT, mismatch.getErrorCode());
    }

    @Test void b05NoLeaseMaintenanceAckSucceedsWhileStaleLeaseHeaderIsRejected() {
        String resource = session.getResourceProject();
        UUID actionId = UUID.randomUUID();
        service.submit(id, new RuntimeStudioService.ActionRequest(actionId, "START", "orders", null));
        service.poll(id, resource);
        // The Runner held a lease that has since expired.
        session.setRunnerOwnerId("worker-a");
        session.setRunnerLeaseToken("lease-current");
        session.setRunnerFenceToken(5L);
        java.time.OffsetDateTime expired = java.time.OffsetDateTime.now().minusSeconds(5);
        session.setRunnerLeaseExpiresAt(expired);
        ObjectNode result = mapper.createObjectNode().put("confirmed", true).put("action", "START").put("service", "orders")
                .put("replicasBefore", 0).put("replicasAfter", 1);
        result.putObject("metricsBefore").put("runningReplicas", 0);
        result.putObject("metricsAfter").put("runningReplicas", 1);

        // A stale lease header on ACK is still rejected as ownership lost.
        var staleLease = studioWith(realRunnerGuard("lease-current", "worker-a", "5"), newCoordinator());
        assertOwnershipLost(() -> staleLease.acknowledge(id,
                new RuntimeStudioService.AckRequest(actionId, id, resource, "CONFIRMED", result)));

        // Worker ACK_PENDING outbox replay after restart uses the base client without a lease header.
        var maintenance = studioWith(realRunnerGuard(null, null, null), newCoordinator());
        var acked = maintenance.acknowledge(id,
                new RuntimeStudioService.AckRequest(actionId, id, resource, "CONFIRMED", result));
        assertEquals("CONFIRMED", acked.path("status").asText());
        assertEquals("CONFIRMED", ((ObjectNode) session.getStudioControl()).withArray("actions").get(0).path("status").asText());
        assertEquals(expired, session.getRunnerLeaseExpiresAt());
    }

    @Test void stateExposesTraceLifecycleFieldsAndReadOnlyCapacitySnapshot() {
        session.setExecutionStatus("RUNNING");
        session.setTraceStatus("PARTIAL");
        session.setEvidenceStatus("AVAILABLE");
        session.setTraceQuality("Partial");
        session.setMappingStatus("Mapped");
        ObjectNode receipt = mapper.createObjectNode();
        receipt.putObject("outcome").putObject("trace").putArray("spans").addObject().put("spanId", "s1");
        session.setRunnerReceiptJson(receipt);

        var capacityRepo = mock(RuntimeSessionRepository.class);
        var coordinator = new RuntimeQueueCoordinator(capacityRepo,
                mock(com.mavis.analyzer.runtime.service.impl.RuntimeRunnerDispatcher.class), mapper);
        org.springframework.test.util.ReflectionTestUtils.setField(coordinator, "maxActiveStudioSessions", 2);
        org.springframework.test.util.ReflectionTestUtils.setField(coordinator, "maxQueuedStudioSessions", 30);
        when(capacityRepo.countActiveNonSimulated(any())).thenReturn(1L);
        when(capacityRepo.countByExecutionStatusIn(java.util.List.of("QUEUED"))).thenReturn(4L);
        var oldest = RuntimeSession.builder().executionStatus("QUEUED")
                .createdAt(java.time.OffsetDateTime.now(java.time.ZoneOffset.UTC).minusSeconds(25)).build();
        when(capacityRepo.findByExecutionStatusAndCancelRequestedAtIsNullOrderByCreatedAtAsc("QUEUED"))
                .thenReturn(java.util.List.of(oldest));
        org.springframework.test.util.ReflectionTestUtils.setField(service, "queueCoordinator", coordinator);

        JsonNode state = service.state(id);
        assertEquals("PARTIAL", state.path("traceStatus").asText());
        assertEquals("AVAILABLE", state.path("evidenceStatus").asText());
        assertEquals("Partial", state.path("traceQuality").asText());
        assertEquals("Mapped", state.path("mappingStatus").asText());
        assertEquals(1, state.path("capturedSpanCount").asInt());
        JsonNode capacity = state.path("capacity");
        assertTrue(capacity.isObject());
        assertEquals(1L, capacity.path("activeSessions").asLong());
        assertEquals(2, capacity.path("maxActiveSessions").asInt());
        assertEquals(1L, capacity.path("availableSlots").asLong());
        assertEquals(4L, capacity.path("queuedSessions").asLong());
        assertEquals(30, capacity.path("maxQueuedSessions").asInt());
        assertTrue(capacity.path("oldestWaitSeconds").asLong() >= 24L);
        assertEquals("CAPPED", capacity.path("allocationMode").asText());
        assertFalse(capacity.path("atCapacity").asBoolean());
        assertFalse(capacity.path("queueFull").asBoolean());
    }

    private RuntimeQueueCoordinator newCoordinator() {
        return new RuntimeQueueCoordinator(sessions,
                mock(com.mavis.analyzer.runtime.service.impl.RuntimeRunnerDispatcher.class), mapper);
    }

    private RuntimeStudioService studioWith(RunnerServiceAuthGuard guard, RuntimeQueueCoordinator coordinator) {
        var guarded = new RuntimeStudioService(sessions, access, labs, guard, mapper);
        org.springframework.test.util.ReflectionTestUtils.setField(guarded, "queueCoordinator", coordinator);
        return guarded;
    }

    private static RunnerServiceAuthGuard realRunnerGuard(String lease, String owner, String fence) {
        var guard = new RunnerServiceAuthGuard(mock(AccessPolicyService.class));
        var request = new org.springframework.mock.web.MockHttpServletRequest();
        org.springframework.test.util.ReflectionTestUtils.setField(guard, "httpServletRequest", request);
        org.springframework.test.util.ReflectionTestUtils.setField(guard, "runnerServiceKey", "fixture-key");
        request.addHeader("X-Mavis-Runner-Key", "fixture-key");
        if (lease != null) request.addHeader("X-Mavis-Runner-Lease", lease);
        if (owner != null) request.addHeader("X-Mavis-Runner-Owner", owner);
        if (fence != null) request.addHeader("X-Mavis-Runner-Fence", fence);
        return guard;
    }

    private static void assertOwnershipLost(org.junit.jupiter.api.function.Executable call) {
        var ex = assertThrows(BusinessException.class, call);
        assertEquals(com.mavis.common.exception.ErrorCode.CONFLICT, ex.getErrorCode());
        assertEquals("RUNNER_OWNERSHIP_LOST", ex.getStableCode());
    }
    @Test void captureByObservedAtPinsThatExactFrameAndNeverFallsBackToLatest() {
        var hub = new StudioTelemetryHub(mapper);
        org.springframework.test.util.ReflectionTestUtils.setField(service, "telemetryHub", hub);
        session.setSourceSnapshot(SourceSnapshot.builder().id(UUID.randomUUID()).build());
        var frame1 = mapper.createObjectNode().put("observedAt", "2026-12-20T10:00:01Z").put("marker", "first");
        var frame2 = mapper.createObjectNode().put("observedAt", "2026-12-20T10:00:02Z").put("marker", "second");
        service.telemetry(id, new RuntimeStudioService.TelemetryRequest(id, session.getResourceProject(), frame1));
        service.telemetry(id, new RuntimeStudioService.TelemetryRequest(id, session.getResourceProject(), frame2));

        var pinned = service.capture(id, new RuntimeStudioService.CaptureRequest("Pinned by timestamp only", null,
                "2026-12-20T10:00:01Z"));
        assertEquals("first", pinned.path("telemetry").path("marker").asText());
        assertEquals("2026-12-20T10:00:01Z", pinned.path("telemetry").path("observedAt").asText());
        assertEquals(id + "-1", pinned.path("frameId").asText());
        // Capturing an older frame must not roll the durable telemetry head backwards.
        assertEquals("second", session.getStudioControl().path("telemetry").path("marker").asText());

        var stale = assertThrows(BusinessException.class, () -> service.capture(id,
                new RuntimeStudioService.CaptureRequest("Expired observation", null, "2026-12-20T09:59:59Z")));
        assertTrue(stale.getMessage().contains("STUDIO_FRAME_EXPIRED"));
        assertEquals(1, session.getStudioControl().path("snapshots").size());
    }

    @Test void studentBlindCaptureMasksReplicaAndResourceSpoilersInEvidenceAndReads() throws Exception {
        var hub = new StudioTelemetryHub(mapper);
        org.springframework.test.util.ReflectionTestUtils.setField(service, "telemetryHub", hub);
        var studentUser = com.mavis.common.entity.User.builder()
                .id(UUID.randomUUID())
                .role(com.mavis.common.entity.Role.builder().code("STUDENT").build())
                .build();
        session.setTriggeredBy(studentUser);
        session.setSourceSnapshot(SourceSnapshot.builder().id(UUID.randomUUID()).build());
        var criteria = ((ObjectNode) session.getScenarioConfig()).putObject("exerciseCriteria");
        criteria.put("exerciseType", "CIRCUIT_BREAKER").put("predictionRequired", true).put("blindMode", true);
        when(access.requireCurrentActiveUser()).thenReturn(studentUser);

        var fullFrame = mapper.createObjectNode().put("observedAt", "2026-12-20T11:00:00Z");
        var hiddenOrders = fullFrame.putArray("services").addObject()
                .put("service", "orders").put("replicas", 1).put("runningReplicas", 0).put("cpuQuotaPercent", 25);
        hiddenOrders.putArray("stats").addObject()
                .put("containerId", "orders-1").put("cpu", "90%").put("memory", "256MiB");
        fullFrame.putObject("probe").put("errorRatePercent", 100);
        service.telemetry(id, new RuntimeStudioService.TelemetryRequest(id, session.getResourceProject(), fullFrame));

        var captured = service.capture(id, new RuntimeStudioService.CaptureRequest("Student blind observation", null,
                "2026-12-20T11:00:00Z"));
        var capturedOrders = captured.path("telemetry").path("services").get(0);
        assertEquals(1, capturedOrders.path("replicas").asInt());
        assertEquals(1, capturedOrders.path("runningReplicas").asInt());
        assertFalse(capturedOrders.has("cpuQuotaPercent"));
        assertTrue(capturedOrders.path("stats").isEmpty());
        assertTrue(captured.path("studentBlindMasked").asBoolean());
        assertFalse(captured.has("exerciseEvaluation"));

        // A student may still observe error rates while blind; hidden fault configuration stays redacted.
        assertEquals(100, captured.path("telemetry").path("probe").path("errorRatePercent").asInt());

        // Unlock the blind phase, then read the saved snapshot again: the historical capture stays masked.
        ((ObjectNode) session.getStudioControl()).putObject("prediction").putArray("predictedServices").add("orders");
        var reread = service.snapshot(id, UUID.fromString(captured.path("id").asText()));
        var rereadOrders = reread.path("telemetry").path("services").get(0);
        assertEquals(1, rereadOrders.path("runningReplicas").asInt());
        assertFalse(rereadOrders.has("cpuQuotaPercent"));
        assertFalse(reread.has("exerciseEvaluation"));
        assertEquals(25, session.getStudioControl().path("telemetry").path("services").get(0).path("cpuQuotaPercent").asInt());
    }

    @Test void snapshotVideoMetadataMustProveAReadableBoundedDurationForWebmAndMp4() {
        ObjectNode control = mapper.createObjectNode();
        control.putObject("telemetry").put("observedAt", "2026-11-23T00:00:00Z");
        session.setStudioControl(control);
        session.setSourceSnapshot(SourceSnapshot.builder().id(UUID.randomUUID()).build());

        String shortWebm = "data:video/webm;base64," + java.util.Base64.getEncoder().encodeToString(webmClip(1500.0));
        String shortMp4 = "data:video/mp4;base64," + java.util.Base64.getEncoder().encodeToString(mp4Clip(1500));
        String toleratedWebm = "data:video/webm;base64," + java.util.Base64.getEncoder().encodeToString(webmClip(21_900.0));
        assertDoesNotThrow(() -> service.capture(id, new RuntimeStudioService.CaptureRequest("Short WebM", null,
                "2026-11-23T00:00:00Z", shortWebm)));
        assertDoesNotThrow(() -> service.capture(id, new RuntimeStudioService.CaptureRequest("Short MP4", null,
                "2026-11-23T00:00:00Z", shortMp4)));
        assertDoesNotThrow(() -> service.capture(id, new RuntimeStudioService.CaptureRequest("20s client cap + encoder overhead", null,
                "2026-11-23T00:00:00Z", toleratedWebm)));

        String longWebm = "data:video/webm;base64," + java.util.Base64.getEncoder().encodeToString(webmClip(23_000.0));
        String longMp4 = "data:video/mp4;base64," + java.util.Base64.getEncoder().encodeToString(mp4Clip(23_000));
        String missingDuration = "data:video/webm;base64," + java.util.Base64.getEncoder().encodeToString(webmClip(null));
        for (String bad : java.util.List.of(longWebm, longMp4, missingDuration)) {
            var rejected = assertThrows(BusinessException.class, () -> service.capture(id,
                    new RuntimeStudioService.CaptureRequest("Unverifiable or overlong clip", null,
                            "2026-11-23T00:00:00Z", bad)));
            assertEquals(com.mavis.common.exception.ErrorCode.BAD_REQUEST, rejected.getErrorCode());
        }
        assertEquals(3, session.getStudioControl().path("snapshots").size());
    }

    private static byte[] ebmlVint(int width, long value) {
        long encoded = (1L << (7 * width)) | value;
        byte[] out = new byte[width];
        for (int i = width - 1; i >= 0; i--) { out[i] = (byte) (encoded & 0xFF); encoded >>>= 8; }
        return out;
    }

    private static byte[] joinBytes(byte[]... parts) {
        var out = new ByteArrayOutputStream();
        for (byte[] part : parts) out.writeBytes(part);
        return out.toByteArray();
    }

    /** Minimal well-formed EBML: header, unknown-size Segment, Info{TimecodeScale[,Duration]}. */
    private static byte[] webmClip(Double durationMs) {
        var info = new ByteArrayOutputStream();
        info.writeBytes(new byte[]{0x2A, (byte) 0xD7, (byte) 0xB1, (byte) 0x83, 0x0F, 0x42, 0x40});
        if (durationMs != null) {
            info.writeBytes(new byte[]{0x44, (byte) 0x89, (byte) 0x88});
            info.writeBytes(ByteBuffer.allocate(8).putDouble(durationMs).array());
        }
        return joinBytes(
                new byte[]{0x1A, 0x45, (byte) 0xDF, (byte) 0xA3, (byte) 0x80},
                new byte[]{0x18, 0x53, (byte) 0x80, 0x67, 0x01, (byte) 0xFF, (byte) 0xFF, (byte) 0xFF,
                        (byte) 0xFF, (byte) 0xFF, (byte) 0xFF, (byte) 0xFF},
                new byte[]{0x15, 0x49, (byte) 0xA9, 0x66}, ebmlVint(1, info.size()), info.toByteArray());
    }

    private static byte[] mp4Box(String type, byte[] payload) {
        byte[] out = new byte[8 + payload.length];
        ByteBuffer.wrap(out).putInt(out.length).put(type.getBytes(StandardCharsets.US_ASCII));
        System.arraycopy(payload, 0, out, 8, payload.length);
        return out;
    }

    /** Minimal MP4 with ftyp + moov/mvhd (timescale 1000) for server-side duration verification tests. */
    private static byte[] mp4Clip(long durationMs) {
        byte[] ftyp = mp4Box("ftyp", joinBytes("isom".getBytes(StandardCharsets.US_ASCII),
                new byte[]{0, 0, 0, 0}, "isom".getBytes(StandardCharsets.US_ASCII)));
        // Chrome/Safari MediaRecorder commonly emit mvhd version 1 (64-bit times).
        byte[] mvhd = mp4Box("mvhd", ByteBuffer.allocate(32).putInt(1 << 24).putLong(0).putLong(0)
                .putInt(1000).putLong(durationMs).array());
        return joinBytes(ftyp, mp4Box("moov", mvhd));
    }

}
