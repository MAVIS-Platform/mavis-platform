package com.mavis.analyzer.runtime.service;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.mavis.analyzer.runtime.security.RunnerServiceAuthGuard;
import com.mavis.common.entity.Project;
import com.mavis.common.entity.RuntimeSession;
import com.mavis.common.entity.SourceSnapshot;
import com.mavis.common.exception.BusinessException;
import com.mavis.common.repository.RuntimeSessionRepository;
import com.mavis.common.security.AccessPolicyService;
import com.mavis.common.security.CourseLabPolicy;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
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

        // Valid WebM video clip is accepted, persisted with hasVideo=true, and stripped from lightweight state summary
        byte[] validWebmBytes = new byte[] {
            0x1A, 0x45, (byte) 0xDF, (byte) 0xA3, 0x01, 0x00, 0x00, 0x00,
            0x42, (byte) 0x86, (byte) 0x81, 0x01, 0x42, (byte) 0xF7, (byte) 0x81, 0x01
        };
        String validWebm = "data:video/webm;base64," + java.util.Base64.getEncoder().encodeToString(validWebmBytes);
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
            service.poll(id, session.getResourceProject());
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
            service.poll(id, session.getResourceProject());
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
}
