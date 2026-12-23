package com.mavis.analyzer.runtime.service;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.mavis.analyzer.runtime.security.RunnerServiceAuthGuard;
import com.mavis.common.entity.RuntimeSession;
import com.mavis.common.exception.BusinessException;
import com.mavis.common.exception.ErrorCode;
import com.mavis.common.repository.RuntimeSessionRepository;
import com.mavis.common.security.AccessPolicyService;
import com.mavis.common.security.CourseLabPolicy;
import jakarta.validation.constraints.*;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import java.time.OffsetDateTime;
import java.util.Locale;
import java.util.Set;
import java.util.UUID;

@Service
@RequiredArgsConstructor
public class RuntimeStudioService {
    /** Client stops at 20s; +2s tolerates encoder rounding while still blocking elongated uploads. */
    private static final double STUDIO_VIDEO_MAX_SECONDS = 22.0;
    private final RuntimeSessionRepository sessions;
    private final AccessPolicyService access;
    private final CourseLabPolicy labs;
    private final RunnerServiceAuthGuard runner;
    private final ObjectMapper mapper;

    @org.springframework.beans.factory.annotation.Autowired(required = false)
    @org.springframework.context.annotation.Lazy
    private com.mavis.analyzer.runtime.service.impl.RuntimeQueueCoordinator queueCoordinator;

    @org.springframework.beans.factory.annotation.Autowired(required = false)
    private StudioTelemetryHub telemetryHub;

    @org.springframework.beans.factory.annotation.Autowired(required = false)
    private jakarta.persistence.EntityManager entityManager;

    @org.springframework.beans.factory.annotation.Value("${mavis.runtime.studio-max-session-seconds:3600}")
    private int studioMaxSessionSeconds = 3600;

    @org.springframework.beans.factory.annotation.Value("${mavis.runtime.runner-lease-seconds:120}")
    private long runnerLeaseSeconds = 120;

    public record ActionRequest(@NotNull UUID actionId,
                                @NotNull @Pattern(regexp="START|STOP|SCALE|PAUSE|RESUME|THROTTLE_CPU|SET_LOAD|SET_ENV|SWAP_VERSION") String action,
                                @NotBlank @Size(max=128) String service,
                                Integer replicas,
                                @Min(10) @Max(100) Integer cpuPercent,
                                @Min(1) @Max(50) Integer targetRps,
                                @Size(max=64) String envKey,
                                @Size(max=256) String envValue,
                                @Size(max=256) String targetImage) {
        public ActionRequest(UUID actionId, String action, String service, Integer replicas) {
            this(actionId, action, service, replicas, null, null, null, null, null);
        }
        public ActionRequest(UUID actionId, String action, String service, Integer replicas, Integer cpuPercent) {
            this(actionId, action, service, replicas, cpuPercent, null, null, null, null);
        }
        public ActionRequest(UUID actionId, String action, String service, Integer replicas, Integer cpuPercent, Integer targetRps) {
            this(actionId, action, service, replicas, cpuPercent, targetRps, null, null, null);
        }
    }
    public record PredictionRequest(
            @NotEmpty @Size(max = 20) java.util.List<@NotBlank @Size(max = 128) String> predictedServices,
            @Size(max = 2000) String rationale,
            @Size(max = 20) java.util.List<@NotBlank @Size(max = 128) String> directServices,
            @Size(max = 20) java.util.List<@NotBlank @Size(max = 128) String> cascadingServices) {
        public PredictionRequest(java.util.List<String> predictedServices, String rationale) {
            this(predictedServices, rationale, null, null);
        }
    }
    public record AckRequest(@NotNull UUID actionId, @NotNull UUID sessionId, @NotBlank String resourceProject,
                             @NotNull @Pattern(regexp="CONFIRMED|FAILED") String status, JsonNode result,
                             @Size(max=128) String errorCode, @Size(max=500) String errorMessage) {
        public AckRequest(UUID actionId, UUID sessionId, String resourceProject, String status, JsonNode result) {
            this(actionId, sessionId, resourceProject, status, result, null, null);
        }
    }
    public record ActionHeartbeatRequest(@NotNull UUID sessionId, @NotBlank String resourceProject,
                                         @NotNull UUID actionId, @Pattern(regexp="EXECUTING|ACK_PENDING") String phase) {}
    public record TelemetryRequest(@NotNull UUID sessionId, @NotBlank String resourceProject,
                                   @NotNull JsonNode telemetry) {}
    public record RunnerLeaseRenewRequest(@NotNull UUID sessionId, @NotBlank String resourceProject) {}
    public record CleanupAuthorizationRequest(@NotNull UUID sessionId, @NotBlank String resourceProject,
                                              @Size(max=128) String ownerId, Long fenceToken,
                                              @Size(max=64) String leaseTokenHash) {}
    public record CaptureRequest(@NotBlank @Size(max=4000) String explanation,
        @Size(max=450000) String imageData, @Size(max=100) String observedAt,
        @Size(max=5000000) String videoData, @Size(max=128) String frameId,
        @Size(max=100) String videoFirstObservedAt, @Size(max=100) String videoLastObservedAt,
        @Size(max=128) String videoFirstFrameId, @Size(max=128) String videoLastFrameId) {
        public CaptureRequest(String explanation) {this(explanation,null,null,null,null,null,null,null,null);}
        public CaptureRequest(String explanation, String imageData, String observedAt) {this(explanation,imageData,observedAt,null,null,null,null,null,null);}
        public CaptureRequest(String explanation, String imageData, String observedAt, String videoData) {this(explanation,imageData,observedAt,videoData,null,null,null,null,null);}
        public CaptureRequest(String explanation, String imageData, String observedAt, String videoData, String frameId) {this(explanation,imageData,observedAt,videoData,frameId,null,null,null,null);}
    }
    @Transactional(readOnly = true)
    public JsonNode receipt(UUID id) {
        RuntimeSession session=sessions.findById(id).orElseThrow(()->error(ErrorCode.NOT_FOUND,"Runtime session not found."));
        requireSessionReadAccess(session);
        ObjectNode control=control(session);
        if(session.getRunnerReceiptJson()==null) throw error(ErrorCode.NOT_FOUND,"Runner receipt has not been committed.");
        ObjectNode result=mapper.createObjectNode().put("sessionId",id.toString()).put("digest",session.getReceiptDigest());
        result.set("signature",control.path("receiptSignature"));
        result.set("receipt",session.getRunnerReceiptJson().deepCopy());
        if (isStudentActor()) {
            stripEvaluationFieldsRecursively(result);
        }
        return result;
    }
    @Transactional(readOnly = true)
    public JsonNode snapshot(UUID id, UUID snapshotId) {
        RuntimeSession session=sessions.findById(id).orElseThrow(()->error(ErrorCode.NOT_FOUND,"Runtime session not found."));
        requireSessionReadAccess(session);
        boolean student = isStudentActor();
        for(JsonNode snapshot:control(session).withArray("snapshots"))
            if(snapshotId.toString().equals(snapshot.path("id").asText())) {
                if (student && (snapshot.isObject() || snapshot.isArray())) {
                    JsonNode copy = snapshot.deepCopy();
                    stripEvaluationFieldsRecursively(copy);
                    if (copy instanceof ObjectNode copyObject
                            && (copyObject.path("studentBlindMasked").asBoolean(false) || isStudentBlindConfigured(session))) {
                        JsonNode evidenceTelemetry = copyObject.get("telemetry");
                        if (evidenceTelemetry != null && evidenceTelemetry.isObject())
                            copyObject.set("telemetry", maskTelemetryForBlindStudent(evidenceTelemetry));
                    }
                    return copy;
                }
                return snapshot;
            }
        throw error(ErrorCode.NOT_FOUND,"Studio snapshot not found.");
    }

    @Transactional
    public JsonNode telemetry(UUID id, TelemetryRequest request) {
        runner.requireRunnerService();
        if (queueCoordinator != null) queueCoordinator.recordRunnerActivity(id);
        RuntimeSession session = sessions.findById(id)
                .orElseThrow(() -> error(ErrorCode.NOT_FOUND, "Runtime session not found."));
        runner.requireRunnerLease(session);
        if (!id.equals(request.sessionId()) || !request.resourceProject().equals(session.getResourceProject()))
            throw error(ErrorCode.CONFLICT, "Runner allocation mismatch.");
        renewLeaseIfNeeded(session);
        if (session.getCancelRequestedAt() != null || session.getRunnerReceiptJson() != null ||
            !("RUNNING".equals(session.getExecutionStatus()) || "ALLOCATED".equals(session.getExecutionStatus())))
            return mapper.createObjectNode().put("sessionId", id.toString()).put("resourceProject", request.resourceProject());
        if (!request.telemetry().isObject() || request.telemetry().toString().length() > 524288)
            throw error(ErrorCode.BAD_REQUEST, "Telemetry exceeds the session budget.");
        JsonNode redacted = com.mavis.analyzer.runtime.util.SecretRedactor.redactJson(request.telemetry());
        int actionRevision = session.getStudioControl() != null && session.getStudioControl().path("actions").isArray()
                ? session.getStudioControl().withArray("actions").size() : 0;
        if (redacted instanceof ObjectNode redactedObject) redactedObject.put("actionRevision", actionRevision);
        applyCpuQuotas(redacted, activeCpuQuotaByService(session.getStudioControl()));
        String nowIso = OffsetDateTime.now().toString();
        if (telemetryHub != null) {
            boolean forcePersist = !"RUNNING".equals(session.getExecutionStatus());
            boolean blindActive = isStudentBlindModeActive(session, session.getStudioControl());
            boolean shouldPersistDb = blindActive
                    ? telemetryHub.publish(id, redacted, maskTelemetryForBlindStudent(redacted), nowIso, forcePersist, session.getExecutionStatus())
                    : telemetryHub.publish(id, redacted, nowIso, forcePersist, session.getExecutionStatus());
            if (!shouldPersistDb) {
                return mapper.createObjectNode().put("sessionId", id.toString()).put("resourceProject", request.resourceProject());
            }
        }
        // Flush any outer test-tx changes, then detach the unlocked L1 entity before acquiring the row lock.
        if (entityManager != null) {
            entityManager.flush();
            entityManager.detach(session);
        }
        RuntimeSession lockedSession = locked(id);
        runner.requireRunnerLease(lockedSession);
        if (!request.resourceProject().equals(lockedSession.getResourceProject()))
            throw error(ErrorCode.CONFLICT, "Runner allocation mismatch.");
        if (lockedSession.getCancelRequestedAt() != null || lockedSession.getRunnerReceiptJson() != null ||
            !("RUNNING".equals(lockedSession.getExecutionStatus()) || "ALLOCATED".equals(lockedSession.getExecutionStatus())))
            return mapper.createObjectNode().put("sessionId", id.toString()).put("resourceProject", request.resourceProject());
        ObjectNode control = control(lockedSession);
        String previousObservedAt = control.path("telemetry").path("observedAt").asText("");
        control.set("telemetry", redacted);
        control.put("telemetryReceivedAt", nowIso);
        // Keep the last few frame ids: with 1-3s frames the UI's frame may lag slightly behind when the user clicks Capture.
        if (!previousObservedAt.isBlank()) {
            var recent = control.withArray("recentObservedAt");
            recent.add(previousObservedAt);
            while (recent.size() > 6) recent.remove(0);
        }
        save(lockedSession, control);
        if ("RUNNING".equals(lockedSession.getExecutionStatus())
                && (extractExerciseCriteria(lockedSession) != null || control.hasNonNull("prediction"))) {
            notifyStateAfterCommit(lockedSession);
        }
        return mapper.createObjectNode().put("sessionId", id.toString()).put("resourceProject", request.resourceProject());
    }

    @Transactional
    public JsonNode capture(UUID id, CaptureRequest request) {
        RuntimeSession session = locked(id);
        access.requireProjectWriteAccess(session.getProject());
        if (queueCoordinator != null) queueCoordinator.recordUiHeartbeat(id);
        ObjectNode control = control(session);
        expireStaleActions(control);
        if (hasActionRecoveryRequired(control)) throw actionRecoveryRequired(control);
        StudioTelemetryHub.SessionSnapshot liveSnapshot = telemetryHub != null ? telemetryHub.latest(id).orElse(null) : null;
        String requestedFrameId = request.frameId() != null && !request.frameId().isBlank() ? request.frameId() : null;
        String requestedObservedAt = request.observedAt() != null && !request.observedAt().isBlank() ? request.observedAt() : null;
        boolean pinnedByFrameId = requestedFrameId != null;
        boolean framePinned = false;
        JsonNode effectiveTelemetry = null;
        if (pinnedByFrameId) {
            // LIVE-05: bind capture/evaluation to the exact frame the client saw; expired frames must be recaptured.
            effectiveTelemetry = telemetryHub != null ? telemetryHub.pinnedFrame(id, requestedFrameId).orElse(null) : null;
            if (effectiveTelemetry == null) throw error(ErrorCode.CONFLICT, "STUDIO_FRAME_EXPIRED");
            framePinned = true;
        } else if (requestedObservedAt != null && telemetryHub != null) {
            // Older clients only send observedAt. Pin that exact frame instead of silently using a newer one.
            effectiveTelemetry = telemetryHub.pinnedFrameByObservedAt(id, requestedObservedAt).orElse(null);
            framePinned = effectiveTelemetry != null;
        }
        if (effectiveTelemetry == null) {
            JsonNode fallback = liveSnapshot != null ? liveSnapshot.latestTelemetry()
                    : (control.hasNonNull("telemetry") ? control.get("telemetry") : null);
            if (fallback != null && fallback.isObject()) {
                boolean noPinRequested = requestedObservedAt == null && !pinnedByFrameId;
                boolean sameObservedFrame = requestedObservedAt != null
                        && requestedObservedAt.equals(fallback.path("observedAt").asText());
                if (noPinRequested || sameObservedFrame) {
                    effectiveTelemetry = fallback;
                    framePinned = sameObservedFrame;
                }
            }
        }
        if (effectiveTelemetry == null || effectiveTelemetry.isNull()) {
            if (requestedObservedAt != null || pinnedByFrameId)
                throw error(ErrorCode.CONFLICT, "STUDIO_FRAME_EXPIRED");
            throw new BusinessException(ErrorCode.UNPROCESSABLE_ENTITY, "STUDIO_TELEMETRY_NOT_READY",
                    "Wait for observed telemetry before capturing evidence.");
        }
        if (requestedObservedAt != null && !requestedObservedAt.equals(effectiveTelemetry.path("observedAt").asText()))
            throw error(ErrorCode.CONFLICT, "STUDIO_FRAME_EXPIRED");
        // LIVE-05: slice actions at the pinned frame before any gate/evaluation so a still-running
        // action submitted AFTER the pinned frame cannot block or pollute this capture, and an
        // action that was pending at the pinned frame still blocks it.
        int pinnedRevision = framePinned ? effectiveTelemetry.path("actionRevision").asInt(-1) : -1;
        long pinnedSequence = framePinned ? effectiveTelemetry.path("sequence").asLong(-1) : -1;
        ObjectNode evidenceControl = control;
        if (framePinned && pinnedRevision >= 0) {
            evidenceControl = control.deepCopy();
            var slicedActions = evidenceControl.withArray("actions");
            while (slicedActions.size() > pinnedRevision) slicedActions.remove(slicedActions.size() - 1);
        }
        for(JsonNode action:evidenceControl.withArray("actions"))
            if(java.util.Set.of("PENDING","RUNNING").contains(action.path("status").asText()))
                throw new BusinessException(ErrorCode.CONFLICT, "STUDIO_ACTION_IN_PROGRESS",
                        "Wait for the action result before capturing evidence.");
        if (control.withArray("snapshots").size() >= 8)
            throw new BusinessException(ErrorCode.CONFLICT, "STUDIO_SNAPSHOT_LIMIT_REACHED",
                    "Snapshot limit reached.");
        // Persist the newest in-memory frame for resume/restart. Never roll the live head back to a pinned older frame.
        if (liveSnapshot != null && liveSnapshot.latestTelemetry() != null) {
            control.set("telemetry", liveSnapshot.latestTelemetry().deepCopy());
            if (liveSnapshot.receivedAt() != null) control.put("telemetryReceivedAt", liveSnapshot.receivedAt());
        }
        ObjectNode evidence = mapper.createObjectNode().put("id", UUID.randomUUID().toString())
            .put("sessionId", id.toString()).put("sourceSnapshotId", session.getSourceSnapshot().getId().toString())
            .put("modelVersionId", session.getModelVersion() == null ? "" : session.getModelVersion().getId().toString())
            .put("capturedAt", OffsetDateTime.now().toString()).put("explanation", request.explanation().trim());
        boolean blindMaskCapture = isStudentActor() && isStudentBlindModeActive(session, control);
        JsonNode evidenceTelemetry = blindMaskCapture ? maskTelemetryForBlindStudent(effectiveTelemetry) : effectiveTelemetry;
        evidence.set("telemetry", evidenceTelemetry.deepCopy());
        if (blindMaskCapture) evidence.put("studentBlindMasked", true);
        if (framePinned) {
            String resolvedFrameId = requestedFrameId != null ? requestedFrameId : effectiveTelemetry.path("frameId").asText("");
            if (!resolvedFrameId.isBlank()) evidence.put("frameId", resolvedFrameId);
        }
        if (request.videoFirstObservedAt() != null) evidence.put("videoFirstObservedAt", request.videoFirstObservedAt());
        if (request.videoLastObservedAt() != null) evidence.put("videoLastObservedAt", request.videoLastObservedAt());
        if (request.videoFirstFrameId() != null && !request.videoFirstFrameId().isBlank()) evidence.put("videoFirstFrameId", request.videoFirstFrameId());
        if (request.videoLastFrameId() != null && !request.videoLastFrameId().isBlank()) evidence.put("videoLastFrameId", request.videoLastFrameId());
        var userActions = mapper.createArrayNode();
        for (JsonNode act : evidenceControl.withArray("actions")) {
            if (!act.path("systemSetup").asBoolean(false)) userActions.add(act.deepCopy());
        }
        evidence.set("actions", userActions);
        JsonNode exerciseCriteria = extractExerciseCriteria(session);
        if (control.hasNonNull("prediction")) {
            evidence.set("prediction", control.get("prediction").deepCopy());
        }
        if (exerciseCriteria != null || evidenceControl.hasNonNull("prediction")) {
            java.util.List<JsonNode> history = liveSnapshot != null ? liveSnapshot.history() : java.util.List.of();
            if (framePinned && pinnedSequence >= 0) {
                history = history.stream().filter(f -> f.path("sequence").asLong(Long.MAX_VALUE) <= pinnedSequence).toList();
            }
            evidence.set("exerciseEvaluation",
                    StudioExerciseEvaluator.evaluate(mapper, exerciseCriteria, evidenceControl, effectiveTelemetry, history, extractInitialState(session)));
        }
        if(request.imageData()!=null) {
            try {
                validateSnapshotImage(request.imageData());
                evidence.put("imageData",request.imageData());
            } catch(IllegalArgumentException invalid) {throw error(ErrorCode.BAD_REQUEST,"Snapshot image must be a bounded PNG or WebP.");}
        }
        if (request.videoData() != null && !request.videoData().isBlank()) {
            try {
                validateSnapshotVideo(request.videoData());
                evidence.put("videoData", request.videoData());
                evidence.put("hasVideo", true);
            } catch (IllegalArgumentException invalid) {
                throw error(ErrorCode.BAD_REQUEST, "Recorded Studio video must be a readable WebM/MP4 clip with a duration within the limit.");
            }
        }
        try {
            evidence.put("digest", com.mavis.analyzer.runtime.utils.CanonicalReceiptDigestUtils.computeDigest(evidence));
        } catch (Exception failure) { throw error(ErrorCode.INTERNAL_SERVER_ERROR, "Could not freeze snapshot."); }
        control.withArray("snapshots").add(evidence);
        control.put("lastUiActivityAt", OffsetDateTime.now().toString());
        save(session, control);
        notifyStateAfterCommit(session);
        if (isStudentActor()) {
            ObjectNode copy = evidence.deepCopy();
            stripEvaluationFieldsRecursively(copy);
            return copy;
        }
        return evidence;
    }

    @Transactional(readOnly = true)
    public JsonNode state(UUID id) {
        RuntimeSession session = sessions.findById(id).orElseThrow(() -> error(ErrorCode.NOT_FOUND, "Runtime session not found."));
        requireSessionReadAccess(session);
        if (queueCoordinator != null) queueCoordinator.recordUiHeartbeat(id);
        return view(session);
    }

    /** Opens a real-time Server-Sent Events stream for live telemetry and action transitions. */
    @Transactional(readOnly = true)
    public org.springframework.web.servlet.mvc.method.annotation.SseEmitter subscribeStream(UUID id) {
        RuntimeSession session = sessions.findById(id).orElseThrow(() -> error(ErrorCode.NOT_FOUND, "Runtime session not found."));
        requireSessionReadAccess(session);
        if (queueCoordinator != null) queueCoordinator.recordUiHeartbeat(id);
        boolean redactForStudent = isStudentActor();
        JsonNode initial = view(session, redactForStudent);
        if (telemetryHub == null) {
            throw error(ErrorCode.INTERNAL_SERVER_ERROR, "Studio stream hub is unavailable.");
        }
        return telemetryHub.subscribe(id, initial, redactForStudent);
    }

    @Transactional
    public JsonNode submitPrediction(UUID id, PredictionRequest request) {
        RuntimeSession session = locked(id);
        access.requireProjectWriteAccess(session.getProject());
        if (queueCoordinator != null) queueCoordinator.recordUiHeartbeat(id);
        requireRunning(session);
        ObjectNode control = control(session);
        if (control.path("finishRequested").asBoolean()) throw error(ErrorCode.CONFLICT, "Studio is finishing.");
        boolean isRootCause = "ROOT_CAUSE".equalsIgnoreCase(
                session.getScenarioConfig() == null ? "" : session.getScenarioConfig().path("exerciseCriteria").path("predictionMode").asText(""));
        if (control.hasNonNull("prediction")) {
            throw error(ErrorCode.CONFLICT, isRootCause
                    ? "Root Cause diagnosis is already locked for this session."
                    : "Change Impact prediction is already locked for this session.");
        }
        for (JsonNode action : control.withArray("actions")) {
            if ("CONFIRMED".equals(action.path("status").asText()) && !action.path("systemSetup").asBoolean(false)) {
                throw error(ErrorCode.CONFLICT, isRootCause
                        ? "Lock your Root Cause diagnosis before applying a change."
                        : "Lock your Change Impact prediction before applying a change.");
            }
        }
        var allowedServices = session.getConfirmedServiceMappings() == null
                ? Set.<String>of()
                : session.getConfirmedServiceMappings().keySet();
        java.util.List<String> directClean = request.directServices() == null ? java.util.List.of()
                : request.directServices().stream()
                        .map(s -> s == null ? "" : s.trim())
                        .filter(s -> !s.isBlank())
                        .distinct()
                        .toList();
        java.util.List<String> cascadingClean = request.cascadingServices() == null ? java.util.List.of()
                : request.cascadingServices().stream()
                        .map(s -> s == null ? "" : s.trim())
                        .filter(s -> !s.isBlank() && !directClean.contains(s))
                        .distinct()
                        .toList();
        var merged = new java.util.LinkedHashSet<String>();
        for (String s : request.predictedServices()) {
            String trimmed = s == null ? "" : s.trim();
            if (!trimmed.isBlank()) merged.add(trimmed);
        }
        merged.addAll(directClean);
        merged.addAll(cascadingClean);
        java.util.List<String> cleaned = merged.stream().sorted().toList();
        if (cleaned.isEmpty()) {
            throw error(ErrorCode.BAD_REQUEST, "Select at least one service to predict.");
        }
        for (String svc : cleaned) {
            if (!allowedServices.contains(svc) || "mavis-collector".equals(svc)) {
                throw error(ErrorCode.BAD_REQUEST, "Predicted service is outside the confirmed session scope: " + svc);
            }
        }
        ObjectNode prediction = mapper.createObjectNode();
        var arr = prediction.putArray("predictedServices");
        cleaned.forEach(arr::add);
        if (!directClean.isEmpty()) {
            var directArr = prediction.putArray("directServices");
            directClean.forEach(directArr::add);
        }
        if (!cascadingClean.isEmpty()) {
            var cascadingArr = prediction.putArray("cascadingServices");
            cascadingClean.forEach(cascadingArr::add);
        }
        prediction.put("rationale", request.rationale() == null ? "" : request.rationale().trim());
        prediction.put("lockedAt", OffsetDateTime.now().toString());
        control.set("prediction", prediction);
        control.put("lastUiActivityAt", OffsetDateTime.now().toString());
        save(session, control);
        notifyStateAfterCommit(session);
        return view(session);
    }

    @Transactional
    public JsonNode submit(UUID id, ActionRequest request) {
        RuntimeSession session = locked(id);
        access.requireProjectWriteAccess(session.getProject());
        if (queueCoordinator != null) queueCoordinator.recordUiHeartbeat(id);
        labs.requireRuntimeReadiness(session.getProject());
        ObjectNode control = control(session);
        for (JsonNode action : control.withArray("actions")) {
            if (request.actionId().toString().equals(action.path("actionId").asText())) {
                if (!request.action().equals(action.path("action").asText()) ||
                    !request.service().equals(action.path("service").asText()) ||
                    (request.replicas() == null ? action.hasNonNull("replicas") : request.replicas() != action.path("replicas").asInt()) ||
                    (request.cpuPercent() == null ? action.hasNonNull("cpuPercent") : request.cpuPercent() != action.path("cpuPercent").asInt()) ||
                    (request.targetRps() == null ? action.hasNonNull("targetRps") : request.targetRps() != action.path("targetRps").asInt()) ||
                    !java.util.Objects.equals(request.envKey(), action.hasNonNull("envKey") ? action.path("envKey").asText() : null) ||
                    !java.util.Objects.equals(request.envValue(), action.hasNonNull("envValue") ? action.path("envValue").asText() : null) ||
                    !java.util.Objects.equals(request.targetImage(), action.hasNonNull("targetImage") ? action.path("targetImage").asText() : null))
                    throw error(ErrorCode.CONFLICT, "Action ID was already used for a different command.");
                return view(session);
            }
        }
        if (hasActionRecoveryRequired(control)) throw actionRecoveryRequired(control);
        requireRunning(session);
        var topology = PreparedStudioTopology.read(
            session.getScenarioConfig().path("profile"),
            session.getConfirmedServiceMappings() == null ? Set.of() : session.getConfirmedServiceMappings().keySet(), mapper);
        JsonNode allowedActionsNode = session.getScenarioConfig() == null ? null : session.getScenarioConfig().path("allowedActions");
        if (allowedActionsNode != null && allowedActionsNode.isArray() && !allowedActionsNode.isEmpty()) {
            Set<String> allowedSet = new java.util.HashSet<>();
            for (JsonNode entry : allowedActionsNode) {
                if (entry != null && entry.isTextual() && !entry.asText().isBlank()) {
                    allowedSet.add(entry.asText().trim().toUpperCase(Locale.ROOT));
                }
            }
            if (!allowedSet.isEmpty()) {
                String requestedAction = request.action().toUpperCase(Locale.ROOT);
                boolean permitted = allowedSet.contains(requestedAction);
                if (!permitted && topology != null) {
                    boolean isController = false;
                    for (var link : topology.path("connections")) {
                        if (request.service().equals(link.path("controllerService").asText())) {
                            isController = true;
                            break;
                        }
                    }
                    if (isController) {
                        permitted = ("START".equals(requestedAction) && allowedSet.contains("CONNECT"))
                                || ("STOP".equals(requestedAction) && allowedSet.contains("DISCONNECT"));
                    }
                }
                if (!permitted) {
                    throw new BusinessException(ErrorCode.FORBIDDEN, "STUDIO_ACTION_NOT_ALLOWED",
                            "This lab does not allow " + request.action() + ".");
                }
            }
        }
        if (topology != null) {
            boolean allowed = false;
            for (var block : topology.path("blocks"))
                allowed |= request.service().equals(block.path("service").asText()) &&
                    (!"SCALE".equals(request.action()) || block.path("canScale").asBoolean());
            for (var link : topology.path("connections"))
                allowed |= request.service().equals(link.path("controllerService").asText()) &&
                    !("SCALE".equals(request.action()) || "THROTTLE_CPU".equals(request.action()) || "SET_LOAD".equals(request.action())
                            || "SET_ENV".equals(request.action()) || "SWAP_VERSION".equals(request.action()));
            if (!allowed) throw error(ErrorCode.BAD_REQUEST, "Action is not enabled for this prepared block or connection.");
        }
        if (control.path("finishRequested").asBoolean())
            throw new BusinessException(ErrorCode.CONFLICT, "STUDIO_SESSION_NOT_RUNNING", "Studio is finishing.");
        if (isStudentActor()
                && session.getScenarioConfig() != null
                && session.getScenarioConfig().path("exerciseCriteria").path("predictionRequired").asBoolean(false)
                && !control.hasNonNull("prediction")) {
            String predMode = session.getScenarioConfig().path("exerciseCriteria").path("predictionMode").asText("BLAST_RADIUS");
            throw new BusinessException(ErrorCode.CONFLICT, "STUDIO_PREDICTION_REQUIRED",
                    "ROOT_CAUSE".equalsIgnoreCase(predMode)
                            ? "Lock your Root Cause diagnosis before running a Docker action."
                            : "Lock your Change Impact prediction before running a Docker action.");
        }
        // On Change Impact labs, restrict student fault/recovery commands to prescribed target services so unrelated faults cannot pollute ground-truth F1.
        if (isStudentActor() && Set.of("PAUSE", "STOP", "RESUME", "START").contains(request.action().toUpperCase(Locale.ROOT))) {
            var prescribedTargets = collectChangeImpactTargets(extractExerciseCriteria(session));
            if (!prescribedTargets.isEmpty()) {
                var targetServices = prescribedTargets.stream().map(t -> t.path("service").asText("").trim()).collect(java.util.stream.Collectors.toSet());
                if (!targetServices.contains(request.service())) {
                    throw new BusinessException(ErrorCode.FORBIDDEN, "STUDIO_TARGET_SCOPE_RESTRICTED",
                            "On Change Impact labs, run fault/recovery actions only on prescribed target service(s): "
                                    + String.join(", ", targetServices))
                            .withDetails(java.util.Map.of("targetServices", targetServices));
                }
            }
        }
        expireStaleActions(control);
        // SET_LOAD only adjusts probe traffic to observe bottlenecks; keep it free of the change budget (global 32-action cap still applies).
        boolean isLoadAction = "SET_LOAD".equalsIgnoreCase(request.action());
        int configuredBudget = session.getScenarioConfig() != null
                ? session.getScenarioConfig().path("exerciseCriteria").path("maxActions").asInt(0)
                : 0;
        if (!isLoadAction) {
            int effectiveBudget = (isStudentActor() && configuredBudget >= 1 && configuredBudget <= 32)
                    ? configuredBudget
                    : 32;
            int usedBudget = countBudgetActions(control);
            if (usedBudget >= effectiveBudget) {
                throw new BusinessException(ErrorCode.CONFLICT, "STUDIO_ACTION_BUDGET_EXCEEDED",
                        "Action budget exhausted (" + usedBudget + "/" + effectiveBudget + ").")
                        .withDetails(java.util.Map.of("used", usedBudget, "limit", effectiveBudget));
            }
        }
        if (control.withArray("actions").size() >= 32)
            throw new BusinessException(ErrorCode.CONFLICT, "STUDIO_ACTION_BUDGET_EXCEEDED", "Studio action limit reached.");
        for (JsonNode action : control.withArray("actions")) {
            // Automatic initial-CPU setup is dispatched by the Runner through the same action queue.
            // It is hidden from the student action list, so it must not present as a dead-end 409: allow
            // one user action to queue behind it. The Worker still executes sequentially (RUNNING setup
            // command first, then the PENDING user action on a later poll).
            if (action.path("systemSetup").asBoolean(false)) continue;
            if ("PENDING".equals(action.path("status").asText()) || "RUNNING".equals(action.path("status").asText()))
                throw new BusinessException(ErrorCode.CONFLICT, "STUDIO_ACTION_IN_PROGRESS", "Wait for the current action to complete.");
        }
        if (session.getConfirmedServiceMappings() == null || !session.getConfirmedServiceMappings().containsKey(request.service()) ||
            "mavis-collector".equals(request.service()))
            throw error(ErrorCode.BAD_REQUEST, "Service is outside the confirmed session scope.");
        if (("SCALE".equals(request.action())) != (request.replicas() != null))
            throw error(ErrorCode.BAD_REQUEST, "Replicas are required only for SCALE.");
        if ("SCALE".equals(request.action()) && (request.replicas() < 1 || request.replicas() > 3))
            throw new BusinessException(ErrorCode.BAD_REQUEST, "REPLICA_BOUNDS_EXCEEDED", "Replicas must be between 1 and 3.");
        if ("SCALE".equals(request.action()) && isStudentActor()) {
            Integer maxExtraReplicas = extractMaxExtraReplicas(extractExerciseCriteria(session));
            if (maxExtraReplicas != null) {
                JsonNode liveTelemetry = telemetryHub != null
                        ? telemetryHub.latest(session.getId()).map(StudioTelemetryHub.SessionSnapshot::latestTelemetry).orElse(null)
                        : null;
                var currentReplicas = currentReplicasByService(control, liveTelemetry);
                int otherExtra = 0;
                for (var entry : currentReplicas.entrySet()) {
                    if (!request.service().equals(entry.getKey())) {
                        otherExtra += Math.max(0, entry.getValue() - 1);
                    }
                }
                int currentExtra = otherExtra + Math.max(0, currentReplicas.getOrDefault(request.service(), 1) - 1);
                int projectedExtra = otherExtra + Math.max(0, request.replicas() - 1);
                // Always allow scaling down (reducing or keeping extra pods) so students can refund pods back to the pool.
                if (projectedExtra > currentExtra && projectedExtra > maxExtraReplicas) {
                    throw new BusinessException(ErrorCode.CONFLICT, "STUDIO_RESOURCE_QUOTA_EXCEEDED",
                            "Cluster resource quota exceeded (+" + projectedExtra + "/+" + maxExtraReplicas
                                    + " extra pods). Scale another service down to 1x first.");
                }
            }
        }
        if (("THROTTLE_CPU".equals(request.action())) != (request.cpuPercent() != null))
            throw error(ErrorCode.BAD_REQUEST, "cpuPercent (10-100) is required only for THROTTLE_CPU.");
        if (("SET_LOAD".equals(request.action())) != (request.targetRps() != null))
            throw error(ErrorCode.BAD_REQUEST, "targetRps (1-50) is required only for SET_LOAD.");
        if ("SET_LOAD".equals(request.action()) && isStudentActor()) {
            Integer minLoadRps = extractMinLoadRps(session);
            if (minLoadRps != null && request.targetRps() < minLoadRps) {
                throw new BusinessException(ErrorCode.FORBIDDEN, "STUDIO_LOAD_FLOOR_RESTRICTED",
                        "Load cannot be lowered below the lab's required traffic floor (" + minLoadRps + " RPS).")
                        .withDetails(java.util.Map.of("minLoadRps", minLoadRps));
            }
        }
        if (("SET_ENV".equals(request.action())) != (request.envKey() != null || request.envValue() != null))
            throw error(ErrorCode.BAD_REQUEST, "envKey and envValue are required only for SET_ENV.");
        if ("SET_ENV".equals(request.action())) {
            String k = request.envKey() == null ? "" : request.envKey().trim();
            if (!k.matches("^[A-Z][A-Z0-9_]{0,63}$") || "PATH".equals(k)
                    || java.util.List.of("OTEL_", "JAVA_", "JDK_", "DOTNET_", "CORECLR_", "LD_", "MAVIS_").stream().anyMatch(k::startsWith)
                    || request.envValue() == null || request.envValue().contains("\n") || request.envValue().contains("\r") || request.envValue().contains("\0")) {
                throw error(ErrorCode.BAD_REQUEST, "Invalid or reserved environment variable override.");
            }
            JsonNode allow = session.getScenarioConfig().path("profile").path("allowedEnvKeys").path(request.service());
            if (allow.isArray() && !allow.isEmpty()) {
                boolean listed = false;
                for (JsonNode entry : allow) listed |= k.equals(entry.asText(""));
                if (!listed) throw error(ErrorCode.BAD_REQUEST, "Environment variable is not in the lecturer allowlist for this service.");
            }
        }
        if (("SWAP_VERSION".equals(request.action())) != (request.targetImage() != null))
            throw error(ErrorCode.BAD_REQUEST, "targetImage is required only for SWAP_VERSION.");
        if ("SWAP_VERSION".equals(request.action())) {
            String img = request.targetImage() == null ? "" : request.targetImage().trim();
            if (!(img.startsWith("sha256:") || img.contains("@sha256:"))) {
                throw error(ErrorCode.BAD_REQUEST, "SWAP_VERSION requires a digest-pinned image reference.");
            }
        }
        ObjectNode action = mapper.valueToTree(request);
        action.put("requestedAt", OffsetDateTime.now().toString());
        if (control.path("simulatedSandbox").asBoolean(false)) {
            int before = currentSimulatedReplicas(control, request.service());
            int after = switch (request.action()) {
                case "STOP", "PAUSE" -> 0;
                case "START", "RESUME" -> Math.max(1, before == 0 ? 1 : before);
                case "SCALE" -> request.replicas() == null ? 1 : request.replicas();
                case "THROTTLE_CPU", "SET_LOAD", "SET_ENV", "SWAP_VERSION" -> before;
                default -> before;
            };
            if ((Set.of("STOP", "PAUSE").contains(request.action()) && before == 0)
                    || (Set.of("START", "RESUME").contains(request.action()) && before > 0)
                    || ("THROTTLE_CPU".equals(request.action()) && before == 0)
                    || ("SCALE".equals(request.action()) && before == after)) {
                throw error(ErrorCode.CONFLICT, "Service already in requested replica state.");
            }
            int prevRps = Math.max(1, control.path("simulatedProbeRps").asInt(5));
            int nextRps = "SET_LOAD".equals(request.action()) && request.targetRps() != null ? request.targetRps() : prevRps;
            control.put("simulatedProbeRps", nextRps);
            double throttleFactor = "THROTTLE_CPU".equals(request.action()) && request.cpuPercent() != null
                    ? 100.0 / Math.max(10, request.cpuPercent())
                    : 1.0;
            double loadFactor = 1.0 + Math.max(0, nextRps - 5) * 0.03;
            ObjectNode result = mapper.createObjectNode()
                    .put("action", request.action())
                    .put("service", request.service())
                    .put("replicasBefore", before)
                    .put("replicasAfter", after)
                    .put("confirmed", true);
            ObjectNode metricsBefore = result.putObject("metricsBefore")
                    .put("runningReplicas", before)
                    .put("errorRate", before == 0 ? 1.0 : 0.0)
                    .put("errorRatePercent", before == 0 ? 100.0 : 0.0)
                    .put("requestCount", 3)
                    .put("p95LatencyMs", before == 0 ? 0.0 : Math.max(12.0, 48.0 / Math.max(1, before)));
            if ("SET_LOAD".equals(request.action())) {
                metricsBefore.put("targetRps", prevRps);
            }
            ObjectNode metricsAfter = result.putObject("metricsAfter")
                    .put("runningReplicas", after)
                    .put("errorRate", after == 0 ? 1.0 : 0.0)
                    .put("errorRatePercent", after == 0 ? 100.0 : 0.0)
                    .put("requestCount", 3)
                    .put("p95LatencyMs", after == 0 ? 0.0 : Math.max(12.0, (48.0 / Math.max(1, after)) * throttleFactor * loadFactor));
            if (request.cpuPercent() != null) {
                metricsAfter.put("cpuPercent", request.cpuPercent());
            }
            if (request.targetRps() != null) {
                metricsAfter.put("targetRps", request.targetRps());
            }
            action.put("status", "CONFIRMED");
            action.put("completedAt", OffsetDateTime.now().toString());
            action.set("result", result);
            control.withArray("actions").add(action);
            applySimulatedTelemetryUpdate(session, control, request.service(), after);
            save(session, control);
            notifyStateAfterCommit(session);
            return view(session);
        }
        action.put("status", "PENDING");
        control.withArray("actions").add(action);
        control.put("lastUiActivityAt", OffsetDateTime.now().toString());
        save(session, control);
        notifyStateAfterCommit(session);
        return view(session);
    }

    @Transactional
    public JsonNode bootstrapSimulatedSandbox(UUID id) {
        RuntimeSession session = locked(id);
        access.requireProjectWriteAccess(session.getProject());
        String exec = session.getExecutionStatus() == null ? "NOT_STARTED" : session.getExecutionStatus().toUpperCase(Locale.ROOT);
        if (Set.of("COMPLETED", "FAILED", "CANCELLED", "TIMED_OUT", "TIMEDOUT", "TIMEOUT").contains(exec)) {
            throw error(ErrorCode.CONFLICT, "Studio session has already finished.");
        }
        ObjectNode control = control(session);
        if ("RUNNING".equals(exec) && control.hasNonNull("telemetry") && !control.path("simulatedSandbox").asBoolean(false)) {
            return view(session);
        }
        if (!control.path("simulatedSandbox").asBoolean(false)
                && Set.of("ALLOCATED", "RUNNING", "CANCELLING").contains(exec)) {
            throw error(ErrorCode.CONFLICT, "The Runner owns this session. Wait for telemetry or cancel it before starting a simulation.");
        }
        session.setScenarioStatus("APPROVED");
        session.setExecutionStatus("RUNNING");
        if (session.getStartedAt() == null) {
            session.setStartedAt(OffsetDateTime.now());
        }
        control.put("simulatedSandbox", true);
        if (!control.hasNonNull("telemetry")) {
            initializeSimulatedTelemetry(session, control);
        }
        save(session, control);
        notifyStateAfterCommit(session);
        return view(session);
    }

    @Transactional
    public JsonNode finish(UUID id) {
        RuntimeSession session = locked(id);
        access.requireProjectWriteAccess(session.getProject());
        ObjectNode control = control(session);
        if (hasActionRecoveryRequired(control)) throw actionRecoveryRequired(control);
        if (!control.path("finishRequested").asBoolean()) {
            requireRunning(session);
            expireStaleActions(control);
            boolean confirmed = false;
            for (JsonNode action : control.withArray("actions")) {
                if (Set.of("PENDING", "RUNNING").contains(action.path("status").asText()))
                    throw new BusinessException(ErrorCode.CONFLICT, "STUDIO_ACTION_IN_PROGRESS",
                            "Wait for the current action before finishing.");
                if (!action.path("systemSetup").asBoolean(false)) {
                    confirmed |= "CONFIRMED".equals(action.path("status").asText());
                }
            }
            if (!confirmed) throw new BusinessException(ErrorCode.UNPROCESSABLE_ENTITY, "INCOMPLETE_SCENARIO",
                    "Perform a confirmed action before saving Studio evidence. Cancel the session to discard it.");
            JsonNode exerciseCriteria = extractExerciseCriteria(session);
            // On Change Impact labs with prescribed target actions, require all target actions to be executed before sealing.
            var requiredTargets = collectChangeImpactTargets(exerciseCriteria);
            if (!requiredTargets.isEmpty()) {
                java.util.List<String> missingTargets = new java.util.ArrayList<>();
                java.time.Instant latestTargetCompletedAt = null;
                for (JsonNode spec : requiredTargets) {
                    String wantAct = spec.path("action").asText("").trim().toUpperCase(Locale.ROOT);
                    String wantSvc = spec.path("service").asText("").trim();
                    JsonNode matched = null;
                    for (JsonNode act : control.withArray("actions")) {
                        if (!act.path("systemSetup").asBoolean(false)
                                && "CONFIRMED".equals(act.path("status").asText())
                                && (wantAct.isBlank() || wantAct.equalsIgnoreCase(act.path("action").asText("")))
                                && wantSvc.equals(act.path("service").asText(""))) {
                            matched = act;
                            break;
                        }
                    }
                    if (matched == null) {
                        missingTargets.add((wantAct.isBlank() ? "" : wantAct + " ") + wantSvc);
                    } else {
                        String rawTs = matched.path("completedAt").asText(matched.path("requestedAt").asText(""));
                        try {
                            if (!rawTs.isBlank()) {
                                java.time.Instant ts = OffsetDateTime.parse(rawTs).toInstant();
                                if (latestTargetCompletedAt == null || ts.isAfter(latestTargetCompletedAt)) {
                                    latestTargetCompletedAt = ts;
                                }
                            }
                        } catch (Exception ignored) {}
                    }
                }
                if (!missingTargets.isEmpty()) {
                    int doneCount = requiredTargets.size() - missingTargets.size();
                    throw new BusinessException(ErrorCode.UNPROCESSABLE_ENTITY, "INCOMPLETE_SCENARIO",
                            "Execute all required target actions before finishing (" + doneCount + "/" + requiredTargets.size()
                                    + "): missing " + String.join(", ", missingTargets) + ".");
                }
                long elapsedObservationSec = (!control.path("simulatedSandbox").asBoolean(false)
                        && telemetryHub != null
                        && latestTargetCompletedAt != null)
                        ? java.time.Duration.between(latestTargetCompletedAt, java.time.Instant.now()).getSeconds()
                        : 4L;
                if (elapsedObservationSec < 4) {
                    long remainingSeconds = Math.max(1L, 4L - Math.max(0L, elapsedObservationSec));
                    throw new BusinessException(ErrorCode.CONFLICT, "OBSERVATION_WINDOW_ACTIVE",
                            "Wait a few seconds for live telemetry to capture error propagation before finishing Studio.")
                            .withDetails(java.util.Map.of("retryAfterSeconds", remainingSeconds));
                }
            } else if (exerciseCriteria != null
                    && Set.of("SCALE_UNDER_LOAD", "CIRCUIT_BREAKER", "CONFIG_REGRESSION", "CUSTOM").contains(
                            exerciseCriteria.path("exerciseType").asText("").trim().toUpperCase(Locale.ROOT))
                    && !control.path("simulatedSandbox").asBoolean(false)
                    && telemetryHub != null) {
                // Ensure post-scale/load, post-recovery, post-CPU-restore, or compound remediation telemetry settles before sealing evaluation.
                String exKind = exerciseCriteria.path("exerciseType").asText("").trim().toUpperCase(Locale.ROOT);
                boolean isOutage = "CIRCUIT_BREAKER".equals(exKind);
                boolean isCpu = "CONFIG_REGRESSION".equals(exKind);
                boolean isCustom = "CUSTOM".equals(exKind);
                Set<String> settleActions = isCustom ? Set.of("START", "RESUME", "THROTTLE_CPU", "SCALE", "SET_LOAD")
                        : isOutage ? Set.of("START", "RESUME")
                        : (isCpu ? Set.of("THROTTLE_CPU", "SET_LOAD") : Set.of("SCALE", "SET_LOAD"));
                java.time.Instant latestSettleAt = null;
                for (JsonNode act : control.withArray("actions")) {
                    if (act.path("systemSetup").asBoolean(false) || !"CONFIRMED".equals(act.path("status").asText())) continue;
                    String actKind = act.path("action").asText("").trim().toUpperCase(Locale.ROOT);
                    if (!settleActions.contains(actKind)) continue;
                    String rawTs = act.path("completedAt").asText(act.path("requestedAt").asText(""));
                    try {
                        if (!rawTs.isBlank()) {
                            java.time.Instant ts = OffsetDateTime.parse(rawTs).toInstant();
                            if (latestSettleAt == null || ts.isAfter(latestSettleAt)) {
                                latestSettleAt = ts;
                            }
                        }
                    } catch (Exception ignored) {}
                }
                long elapsedSettleSec = latestSettleAt != null
                        ? java.time.Duration.between(latestSettleAt, java.time.Instant.now()).getSeconds()
                        : 4L;
                if (latestSettleAt != null && elapsedSettleSec < 4) {
                    long remainingSeconds = Math.max(1L, 4L - Math.max(0L, elapsedSettleSec));
                    throw new BusinessException(ErrorCode.CONFLICT, "OBSERVATION_WINDOW_ACTIVE",
                            isCustom
                                    ? "Wait a few seconds for live telemetry to confirm compound remediation before finishing Studio."
                                    : isOutage
                                            ? "Wait a few seconds for live telemetry to confirm recovery before finishing Studio."
                                            : (isCpu
                                                    ? "Wait a few seconds for live telemetry to confirm CPU recovery before finishing Studio."
                                                    : "Wait a few seconds for live telemetry to stabilize under load before finishing Studio."))
                            .withDetails(java.util.Map.of("retryAfterSeconds", remainingSeconds));
                }
            }
            if (exerciseCriteria != null || control.hasNonNull("prediction")) {
                StudioTelemetryHub.SessionSnapshot liveSnapshot = telemetryHub != null ? telemetryHub.latest(id).orElse(null) : null;
                JsonNode effectiveTelemetry = liveSnapshot != null && liveSnapshot.latestTelemetry() != null
                        ? liveSnapshot.latestTelemetry()
                        : (control.hasNonNull("telemetry") ? control.get("telemetry") : null);
                java.util.List<JsonNode> history = liveSnapshot != null ? liveSnapshot.history() : java.util.List.of();
                control.set("finalExerciseEvaluation",
                        StudioExerciseEvaluator.evaluate(mapper, exerciseCriteria, control, effectiveTelemetry, history, extractInitialState(session)));
            }
            control.put("finishRequested", true);
            if (control.path("simulatedSandbox").asBoolean(false)) {
                completeSimulatedSession(session, control);
            }
            save(session, control);
            notifyStateAfterCommit(session);
        }
        return view(session);
    }

    /**
     * Renews the current Runner lease (token/fence/owner stay unchanged). Works for interactive and
     * non-interactive owned sessions; legacy token-less sessions are never modified.
     */
    @Transactional
    public JsonNode renewRunnerLease(UUID id, RunnerLeaseRenewRequest request) {
        runner.requireRunnerService();
        if (queueCoordinator != null) queueCoordinator.recordRunnerActivity(id);
        RuntimeSession session = locked(id);
        runner.requireRunnerLease(session);
        if (!id.equals(request.sessionId()) || request.resourceProject() == null
                || !request.resourceProject().equals(session.getResourceProject()))
            throw error(ErrorCode.CONFLICT, "Runner allocation mismatch.");
        OffsetDateTime expiresAt = renewRunnerLeaseNow(session);
        if (expiresAt == null) {
            // Legacy sessions have no lease to renew; they must not gain an expiry implicitly.
            throw new BusinessException(ErrorCode.CONFLICT, "RUNNER_OWNERSHIP_LOST",
                    "Runner lease no longer owns this runtime session.");
        }
        ObjectNode response = mapper.createObjectNode()
                .put("sessionId", id.toString())
                .put("resourceProject", session.getResourceProject())
                .put("leaseExpiresAt", expiresAt.toString());
        if (session.getRunnerFenceToken() == null) response.putNull("runnerFenceToken");
        else response.put("runnerFenceToken", session.getRunnerFenceToken());
        return response;
    }

    @Transactional
    public JsonNode poll(UUID id, String resourceProject) {
        runner.requireRunnerService();
        if (queueCoordinator != null) {
            queueCoordinator.recordWorkerPoll();
            queueCoordinator.recordRunnerActivity(id);
        }
        RuntimeSession session = sessions.findById(id)
                .orElseThrow(() -> error(ErrorCode.NOT_FOUND, "Runtime session not found."));
        runner.requireRunnerLease(session);
        if (!resourceProject.equals(session.getResourceProject())) throw error(ErrorCode.CONFLICT, "Runner allocation mismatch.");
        if (cleanupFenced(session)) {
            return mapper.createObjectNode().put("sessionId", id.toString()).put("resourceProject", resourceProject)
                    .put("finishRequested", false).put("cancelRequested", true);
        }
        renewLeaseIfNeeded(session);
        if (session.getScenarioConfig() == null || !session.getScenarioConfig().path("interactiveStudio").asBoolean())
            throw error(ErrorCode.CONFLICT, "This session does not support interactive Studio.");
        ObjectNode response = mapper.createObjectNode().put("sessionId", id.toString()).put("resourceProject", resourceProject);
        if (session.getCancelRequestedAt() != null) {
            return response.put("finishRequested", true).put("cancelRequested", true);
        }
        if (!"RUNNING".equals(session.getExecutionStatus())) {
            return response.put("finishRequested", true).put("cancelRequested", false);
        }
        JsonNode existingControl = session.getStudioControl();
        JsonNode existingActions = existingControl != null ? existingControl.path("actions") : null;
        boolean hasPending = false;
        OffsetDateTime nowForPoll = OffsetDateTime.now();
        if (existingActions != null && existingActions.isArray()) {
            for (JsonNode node : existingActions) {
                String status = node.path("status").asText();
                if ("RUNNING".equals(status)) {
                    if (actionPinnedGenerationStale((ObjectNode) node, session)) {
                        hasPending = true;
                        break;
                    }
                    if (staleActionReason(node, nowForPoll) != null) {
                        hasPending = true;
                        break;
                    }
                    response.put("finishRequested", false).put("cancelRequested", false).set("command", sanitizeRunnerCommand(node));
                    return response;
                }
                if ("PENDING".equals(status)) {
                    hasPending = true;
                    break;
                }
            }
        }
        if (hasActionRecoveryRequired(existingControl)) hasPending = true;
        boolean finishRequestedNow = existingControl != null && existingControl.path("finishRequested").asBoolean();
        boolean hasInitialCpuSetup = !finishRequestedNow && nextPendingInitialCpuLimit(session, existingControl) != null;
        if (!hasPending && !hasInitialCpuSetup) {
            return response.put("finishRequested", finishRequestedNow).put("cancelRequested", false);
        }
        // Only lock the session row and rewrite studio_control when actually claiming, expiring, or auto-seeding an action.
        // Flush any outer test-tx changes, then detach the unlocked L1 entity before acquiring the row lock.
        if (entityManager != null) {
            entityManager.flush();
            entityManager.detach(session);
        }
        RuntimeSession lockedSession = locked(id);
        runner.requireRunnerLease(lockedSession);
        if (!resourceProject.equals(lockedSession.getResourceProject())) throw error(ErrorCode.CONFLICT, "Runner allocation mismatch.");
        if (lockedSession.getCancelRequestedAt() != null) {
            return response.put("finishRequested", true).put("cancelRequested", true);
        }
        if (!"RUNNING".equals(lockedSession.getExecutionStatus())) {
            return response.put("finishRequested", true).put("cancelRequested", false);
        }
        ObjectNode control = control(lockedSession);
        boolean expired = expireStaleActions(control);
        OffsetDateTime nowForClaim = OffsetDateTime.now();
        boolean staleGeneration = false;
        // 7: systemSetup must still run before a student action that was accepted before the next poll.
        // A fast first click can queue while the initial CPU setup has not been seeded yet; seed it first
        // so the Worker claims the setup action, then the queued student action on a later poll. Never do
        // this when an action generation is stale/recovery is required: that path must reconcile first.
        boolean hasActiveSetup = false;
        boolean hasStaleGeneration = false;
        for (JsonNode node : control.withArray("actions")) {
            if (actionPinnedGenerationStale((ObjectNode) node, lockedSession)) { hasStaleGeneration = true; break; }
            // Never seed setup while any action (user or setup) is RUNNING: the Worker can execute only one command.
            if ("RUNNING".equals(node.path("status").asText())
                    || (node.path("systemSetup").asBoolean(false) && "PENDING".equals(node.path("status").asText())))
                hasActiveSetup = true;
        }
        if (!control.path("finishRequested").asBoolean() && !hasActiveSetup && !hasStaleGeneration && !hasActionRecoveryRequired(control)) {
            java.util.Map.Entry<String, Integer> pendingCpu = nextPendingInitialCpuLimit(lockedSession, control);
            if (pendingCpu != null) {
                control.withArray("appliedInitialCpuLimits").add(pendingCpu.getKey());
                ObjectNode setupAction = mapper.createObjectNode()
                        .put("actionId", UUID.randomUUID().toString())
                        .put("action", "THROTTLE_CPU")
                        .put("service", pendingCpu.getKey())
                        .put("cpuPercent", pendingCpu.getValue())
                        .put("systemSetup", true)
                        .put("status", "RUNNING")
                        .put("requestedAt", nowForClaim.toString());
                pinActionGeneration(setupAction, lockedSession);
                control.withArray("actions").add(setupAction);
                save(lockedSession, control);
                response.put("finishRequested", false).put("cancelRequested", false).set("command", sanitizeRunnerCommand(setupAction));
                return response;
            }
        }
        for (JsonNode node : control.withArray("actions")) {
            String status = node.path("status").asText();
            if (actionPinnedGenerationStale((ObjectNode) node, lockedSession)) {
                reconcileStaleGeneration((ObjectNode) node, nowForClaim);
                staleGeneration = true;
                continue;
            }
            if ("PENDING".equals(status)) {
                ObjectNode action = (ObjectNode) node;
                action.put("status", "RUNNING");
                action.put("dispatchedAt", nowForClaim.toString());
                pinActionGeneration(action, lockedSession);
                save(lockedSession, control);
                if (expired) {
                    notifyStateAfterCommit(lockedSession);
                }
                response.put("finishRequested", false).put("cancelRequested", false).set("command", sanitizeRunnerCommand(action));
                return response;
            }
            if ("RUNNING".equals(status)) {
                if (expired) {
                    save(lockedSession, control);
                    notifyStateAfterCommit(lockedSession);
                }
                response.put("finishRequested", false).put("cancelRequested", false).set("command", sanitizeRunnerCommand(node));
                return response;
            }
        }
        if (staleGeneration || hasActionRecoveryRequired(control)) {
            // Never re-dispatch or repin an action owned by an older execution generation. Preserve the
            // unknown outcome as INTERRUPTED/ACTION_RECOVERY_REQUIRED and leave the session for reconciliation.
            // If a finish had already been requested, withdraw it atomically: Finish must never be accepted and
            // then silently ignored by poll while an uncertain action blocks sealing. Cancel remains available.
            boolean finishWithdrawn = control.path("finishRequested").asBoolean();
            if (finishWithdrawn) {
                control.put("finishRequested", false);
                // A final evaluation from an earlier finish request is no longer authoritative once recovery is pending.
                control.remove("finalExerciseEvaluation");
            }
            if (staleGeneration || finishWithdrawn) {
                save(lockedSession, control);
                notifyStateAfterCommit(lockedSession);
            }
            return response.put("finishRequested", false).put("cancelRequested", false);
        }
        if (!control.path("finishRequested").asBoolean()) {
            java.util.Map.Entry<String, Integer> pendingCpu = nextPendingInitialCpuLimit(lockedSession, control);
            if (pendingCpu != null) {
                control.withArray("appliedInitialCpuLimits").add(pendingCpu.getKey());
                ObjectNode setupAction = mapper.createObjectNode()
                        .put("actionId", UUID.randomUUID().toString())
                        .put("action", "THROTTLE_CPU")
                        .put("service", pendingCpu.getKey())
                        .put("cpuPercent", pendingCpu.getValue())
                        .put("systemSetup", true)
                        .put("status", "RUNNING")
                        .put("requestedAt", OffsetDateTime.now().toString());
                pinActionGeneration(setupAction, lockedSession);
                control.withArray("actions").add(setupAction);
                save(lockedSession, control);
                response.put("finishRequested", false).put("cancelRequested", false).set("command", sanitizeRunnerCommand(setupAction));
                return response;
            }
        }
        if (expired) {
            save(lockedSession, control);
            notifyStateAfterCommit(lockedSession);
        }
        return response.put("finishRequested", control.path("finishRequested").asBoolean()).put("cancelRequested", false);
    }

    @Transactional
    public JsonNode acknowledge(UUID id, AckRequest request) {
        runner.requireRunnerService();
        if (queueCoordinator != null) queueCoordinator.recordRunnerActivity(id);
        RuntimeSession session = locked(id);
        // ACK outbox maintenance may omit the lease header after a Runner restart; a presented lease must be current.
        boolean leaseVerified = runner.requireAckRunnerLease(session);
        if (!id.equals(request.sessionId()) || !request.resourceProject().equals(session.getResourceProject()))
            throw error(ErrorCode.CONFLICT, "Runner allocation mismatch.");
        if (leaseVerified) renewLeaseIfNeeded(session);
        ObjectNode control = control(session);
        for (JsonNode node : control.withArray("actions")) {
            if (request.actionId().toString().equals(node.path("actionId").asText())) {
                ObjectNode action = (ObjectNode) node;
                if (Set.of("CONFIRMED", "FAILED").contains(action.path("status").asText())) {
                    if (!request.status().equals(action.path("status").asText()) ||
                        !(request.result() == null ? action.path("result").isNull() || action.path("result").isMissingNode()
                            : request.result().equals(action.get("result"))))
                        throw error(ErrorCode.CONFLICT, "Action acknowledgement differs from committed result.");
                    return mapper.createObjectNode().put("actionId", request.actionId().toString()).put("status", request.status());
                }
                // A late ack for an action expired as INTERRUPTED still records the real outcome instead of failing the runner.
                if (!Set.of("RUNNING", "INTERRUPTED").contains(action.path("status").asText())) throw error(ErrorCode.CONFLICT, "Action has not been dispatched.");
                boolean sessionHasLease = session.getRunnerLeaseToken() != null && !session.getRunnerLeaseToken().isBlank();
                if (sessionHasLease && action.hasNonNull("runnerFenceToken") && !actionGenerationMatchesSession(action, session)) {
                    throw new BusinessException(ErrorCode.CONFLICT, "STALE_ACTION_GENERATION",
                            "Action ownership generation no longer matches the session; preserve the outbox journal for reconciliation.");
                }
                if (!leaseVerified && sessionHasLease && isTerminalSession(session)) {
                    throw new BusinessException(ErrorCode.CONFLICT, "SESSION_STATE_CONFLICT",
                            "Session is already terminal; headerless outbox ACK cannot mutate it.");
                }
                if (!leaseVerified && sessionHasLease && !action.hasNonNull("runnerFenceToken") && hasActiveLease(session)) {
                    // Active owner exists and this legacy action has no pinned generation proving it belongs to that
                    // execution. Headerless maintenance replay is only safe for a matching pinned generation (or an
                    // expired/no lease); otherwise preserve the pending action and require the current lease header.
                    throw new BusinessException(ErrorCode.CONFLICT, "STALE_ACTION_GENERATION",
                            "Legacy unpinned action cannot be acknowledged without the active lease header.");
                }
                if (request.result() != null && request.result().toString().length() > 65536) throw error(ErrorCode.BAD_REQUEST, "Action result exceeds budget.");
                if ("CONFIRMED".equals(request.status()) && (request.result() == null ||
                    !request.result().path("confirmed").asBoolean() ||
                    !action.path("action").asText().equals(request.result().path("action").asText()) ||
                    !action.path("service").asText().equals(request.result().path("service").asText()) ||
                    !changedReplicaState(action.path("action").asText(), request.result()) ||
                    ("SCALE".equals(action.path("action").asText()) && action.path("replicas").asInt() != request.result().path("replicasAfter").asInt())))
                    throw error(ErrorCode.BAD_REQUEST, "Confirmed result does not match the dispatched action.");
                action.put("status", request.status()).put("completedAt", OffsetDateTime.now().toString());
                action.set("result", request.result());
                if (request.errorCode() != null && !request.errorCode().isBlank()) {
                    action.put("errorCode", request.errorCode().trim());
                }
                if (request.errorMessage() != null && !request.errorMessage().isBlank()) {
                    action.put("errorMessage", com.mavis.analyzer.runtime.util.SecretRedactor.redactString(request.errorMessage().trim()));
                }
                save(session, control);
                notifyStateAfterCommit(session);
                return mapper.createObjectNode().put("actionId", request.actionId().toString()).put("status", request.status());
            }
        }
        throw error(ErrorCode.NOT_FOUND, "Unknown Studio action.");
    }

    /** Action-level liveness heartbeat, separate from UI activity and from ACK delivery. */
    @Transactional
    public JsonNode heartbeatAction(UUID id, ActionHeartbeatRequest request) {
        runner.requireRunnerService();
        if (queueCoordinator != null) queueCoordinator.recordRunnerActivity(id);
        RuntimeSession session = locked(id);
        runner.requireRunnerLease(session);
        if (!id.equals(request.sessionId()) || !request.resourceProject().equals(session.getResourceProject()))
            throw error(ErrorCode.CONFLICT, "Runner allocation mismatch.");
        ObjectNode control = control(session);
        ObjectNode action = null;
        for (JsonNode node : control.withArray("actions")) {
            if (request.actionId().toString().equals(node.path("actionId").asText())) {
                action = (ObjectNode) node;
                break;
            }
        }
        if (action == null) throw error(ErrorCode.NOT_FOUND, "Unknown Studio action.");
        OffsetDateTime now = OffsetDateTime.now();
        String status = action.path("status").asText();
        if (actionPinnedGenerationStale(action, session)) {
            boolean mutated = reconcileStaleGeneration(action, now);
            if (mutated) {
                save(session, control);
                notifyStateAfterCommit(session);
            }
            return mapper.createObjectNode()
                    .put("sessionId", id.toString())
                    .put("resourceProject", request.resourceProject())
                    .put("actionId", request.actionId().toString())
                    .put("accepted", false)
                    .put("actionStatus", action.path("status").asText())
                    .put("cancelRequested", true)
                    .put("errorCode", action.path("errorCode").asText("ACTION_RECOVERY_REQUIRED"));
        }
        if (cleanupFenced(session)) {
            return mapper.createObjectNode()
                    .put("sessionId", id.toString())
                    .put("resourceProject", request.resourceProject())
                    .put("actionId", request.actionId().toString())
                    .put("accepted", false)
                    .put("actionStatus", status)
                    .put("cancelRequested", true);
        }
        renewLeaseIfNeeded(session);
        boolean cancelRequested = session.getCancelRequestedAt() != null || !"RUNNING".equals(session.getExecutionStatus());
        boolean changed = false;
        boolean expired = false;
        if ("PENDING".equals(status) || "RUNNING".equals(status)) {
            String reason = staleActionReason(action, now);
            if (reason != null) {
                action.put("status", "INTERRUPTED");
                action.put("completedAt", now.toString());
                if (!action.hasNonNull("errorCode")) action.put("errorCode", reason);
                status = "INTERRUPTED";
                cancelRequested = true;
                expired = true;
                changed = true;
            } else {
                if ("PENDING".equals(status)) {
                    action.put("status", "RUNNING");
                    pinActionGeneration(action, session);
                    status = "RUNNING";
                    changed = true;
                }
                if (!action.hasNonNull("dispatchedAt")) {
                    action.put("dispatchedAt", now.toString());
                    changed = true;
                }
                if ("EXECUTING".equalsIgnoreCase(request.phase()) && !action.hasNonNull("startedAt")) {
                    action.put("startedAt", now.toString());
                    changed = true;
                }
                action.put("lastHeartbeatAt", now.toString());
                changed = true;
            }
        } else if ("INTERRUPTED".equals(status)) {
            cancelRequested = true;
        }
        if (changed) {
            save(session, control);
            if (expired) notifyStateAfterCommit(session);
        }
        boolean accepted = ("RUNNING".equals(status) || "PENDING".equals(status)) && !cancelRequested;
        return mapper.createObjectNode()
                .put("sessionId", id.toString())
                .put("resourceProject", request.resourceProject())
                .put("actionId", request.actionId().toString())
                .put("accepted", accepted)
                .put("actionStatus", status)
                .put("cancelRequested", cancelRequested);
    }

    /** Runner-key cancellation status used while an ACK is pending; never dispatches actions, only slides the lease. */
    @Transactional
    public JsonNode cancelStatus(UUID id, String resourceProject) {
        runner.requireRunnerService();
        if (queueCoordinator != null) {
            queueCoordinator.recordWorkerPoll();
            queueCoordinator.recordRunnerActivity(id);
        }
        RuntimeSession session = sessions.findById(id)
                .orElseThrow(() -> error(ErrorCode.NOT_FOUND, "Runtime session not found."));
        runner.requireRunnerLease(session);
        if (!resourceProject.equals(session.getResourceProject()))
            throw error(ErrorCode.CONFLICT, "Runner allocation mismatch.");
        renewLeaseIfNeeded(session);
        if (session.getScenarioConfig() == null || !session.getScenarioConfig().path("interactiveStudio").asBoolean())
            throw error(ErrorCode.CONFLICT, "This session does not support interactive Studio.");
        String executionStatus = session.getExecutionStatus() == null
                ? "UNKNOWN" : session.getExecutionStatus().toUpperCase(Locale.ROOT);
        boolean cancelRequested = session.getCancelRequestedAt() != null
                || "CANCELLING".equals(executionStatus)
                || Set.of("COMPLETED", "FAILED", "CANCELLED", "TIMED_OUT", "TIMEDOUT", "TIMEOUT").contains(executionStatus);
        return mapper.createObjectNode()
                .put("sessionId", id.toString())
                .put("resourceProject", resourceProject)
                .put("cancelRequested", cancelRequested)
                .put("executionStatus", executionStatus);
    }

    /**
     * Read-only ownership probe valid for every owned Runner session (interactive or non-interactive) before
     * destructive cleanup. It only slides a valid lease and never dispatches work or changes session state.
     */
    @Transactional
    public JsonNode verifyRunnerOwnership(UUID id, String resourceProject) {
        runner.requireRunnerService();
        if (queueCoordinator != null) {
            queueCoordinator.recordWorkerPoll();
            queueCoordinator.recordRunnerActivity(id);
        }
        RuntimeSession session = sessions.findById(id)
                .orElseThrow(() -> error(ErrorCode.NOT_FOUND, "Runtime session not found."));
        runner.requireRunnerLease(session);
        if (resourceProject == null || !resourceProject.equals(session.getResourceProject()))
            throw error(ErrorCode.CONFLICT, "Runner allocation mismatch.");
        renewLeaseIfNeeded(session);
        String executionStatus = session.getExecutionStatus() == null
                ? "UNKNOWN" : session.getExecutionStatus().toUpperCase(Locale.ROOT);
        boolean cancelRequested = session.getCancelRequestedAt() != null
                || "CANCELLING".equals(executionStatus)
                || Set.of("COMPLETED", "FAILED", "CANCELLED", "TIMED_OUT", "TIMEDOUT", "TIMEOUT").contains(executionStatus);
        return mapper.createObjectNode()
                .put("sessionId", id.toString())
                .put("resourceProject", resourceProject)
                .put("owned", true)
                .put("cancelRequested", cancelRequested)
                .put("executionStatus", executionStatus);
    }

    /**
     * Pin the ownership generation that was current when an action was dispatched. Actions dispatched before a
     * lease existed remain generation-less legacy actions for rolling compatibility.
     */
    private static void pinActionGeneration(ObjectNode action, RuntimeSession session) {
        if (session.getRunnerLeaseToken() == null || session.getRunnerLeaseToken().isBlank()) return;
        if (session.getRunnerOwnerId() != null) action.put("runnerOwnerId", session.getRunnerOwnerId());
        action.put("runnerFenceToken", session.getRunnerFenceToken() == null ? 0L : session.getRunnerFenceToken());
    }

    private static boolean actionPinnedGenerationStale(ObjectNode action, RuntimeSession session) {
        if (!action.hasNonNull("runnerFenceToken")) return false; // legacy action: retain rolling contract
        if (session.getRunnerLeaseToken() == null || session.getRunnerLeaseToken().isBlank()) return false;
        return !actionGenerationMatchesSession(action, session);
    }

    private static boolean reconcileStaleGeneration(ObjectNode action, OffsetDateTime now) {
        String status = action.path("status").asText();
        if (!Set.of("PENDING", "RUNNING").contains(status)) return false;
        action.put("status", "INTERRUPTED");
        action.put("completedAt", now.toString());
        action.put("errorCode", "ACTION_RECOVERY_REQUIRED");
        action.put("errorMessage", "Action ownership generation changed; execution was not re-dispatched and its outcome requires reconciliation.");
        return true;
    }

    private static boolean hasActionRecoveryRequired(JsonNode control) {
        if (control == null) return false;
        for (JsonNode action : control.withArray("actions"))
            if ("INTERRUPTED".equals(action.path("status").asText()) &&
                "ACTION_RECOVERY_REQUIRED".equals(action.path("errorCode").asText())) return true;
        return false;
    }

    private static BusinessException actionRecoveryRequired(JsonNode control) {
        java.util.List<String> ids = new java.util.ArrayList<>();
        for (JsonNode action : control.withArray("actions"))
            if ("INTERRUPTED".equals(action.path("status").asText()) &&
                "ACTION_RECOVERY_REQUIRED".equals(action.path("errorCode").asText()))
                ids.add(action.path("actionId").asText(""));
        return new BusinessException(ErrorCode.CONFLICT, "STUDIO_ACTION_RECOVERY_REQUIRED",
                "An interrupted action has an unknown outcome. Reconcile or cancel the session before continuing.")
                .withDetails(java.util.Map.of("actionIds", ids));
    }

    private static boolean cleanupFenced(RuntimeSession session) {
        JsonNode control = session.getStudioControl();
        return control != null && control.path("cleanupAuthorization").isObject()
                && !control.path("cleanupAuthorization").path("authorizedAt").asText("").isBlank();
    }

    private static boolean actionGenerationMatchesSession(ObjectNode action, RuntimeSession session) {
        long actionFence = action.path("runnerFenceToken").asLong(-1L);
        long sessionFence = session.getRunnerFenceToken() == null ? 0L : session.getRunnerFenceToken();
        String actionOwner = action.hasNonNull("runnerOwnerId") ? action.path("runnerOwnerId").asText() : null;
        return actionFence == sessionFence && java.util.Objects.equals(actionOwner, session.getRunnerOwnerId());
    }

    private static boolean hasActiveLease(RuntimeSession session) {
        if (session.getRunnerLeaseToken() == null || session.getRunnerLeaseToken().isBlank()) return false;
        OffsetDateTime expiresAt = session.getRunnerLeaseExpiresAt();
        return expiresAt == null || expiresAt.isAfter(OffsetDateTime.now());
    }

    private static boolean isTerminalSession(RuntimeSession session) {
        if (session.getCompletedAt() != null || session.getRunnerReceiptJson() != null) return true;
        String status = session.getExecutionStatus() == null ? "" : session.getExecutionStatus().toUpperCase(Locale.ROOT);
        return Set.of("COMPLETED", "FAILED", "CANCELLED", "TIMED_OUT", "TIMEDOUT", "TIMEOUT").contains(status);
    }

    /**
     * Maintenance/outbox teardown authorization. Never authorizes while an active lease is owned by another (or
     * the recorded same) generation; does not use local journal timeouts. Once the session is terminal, or its
     * lease is absent/expired, the orphan may be reconciled and cleaned. Backend unavailability is handled by the
     * caller, which keeps the deferred marker and retries later.
     */
    @Transactional
    public JsonNode authorizeCleanup(UUID id, CleanupAuthorizationRequest request) {
        runner.requireRunnerService();
        RuntimeSession session = sessions.findLockedById(id)
                .orElseThrow(() -> error(ErrorCode.NOT_FOUND, "Runtime session not found."));
        if (!id.equals(request.sessionId()) || request.resourceProject() == null ||
                !request.resourceProject().equals(session.getResourceProject())) {
            throw error(ErrorCode.CONFLICT, "Runner allocation mismatch.");
        }
        OffsetDateTime now = OffsetDateTime.now();
        String currentToken = session.getRunnerLeaseToken();
        String currentOwner = session.getRunnerOwnerId();
        Long currentFence = session.getRunnerFenceToken();
        OffsetDateTime expiresAt = session.getRunnerLeaseExpiresAt();
        boolean hasLeaseIdentity = currentToken != null && !currentToken.isBlank();
        boolean leaseActive = hasLeaseIdentity && (expiresAt == null || expiresAt.isAfter(now));
        boolean sameOwner = request.ownerId() != null && request.ownerId().equals(currentOwner);
        boolean sameFence = request.fenceToken() != null && currentFence != null && request.fenceToken().equals(currentFence);
        boolean sameHash = request.leaseTokenHash() == null ||
                (hasLeaseIdentity && sha256Hex(currentToken).equalsIgnoreCase(request.leaseTokenHash()));
        boolean sameGeneration = sameOwner && sameFence && sameHash;
        boolean terminal = isTerminalSession(session);

        boolean authorized;
        String reason;
        if (terminal) {
            authorized = true;
            reason = "SESSION_TERMINAL";
        } else if (!leaseActive) {
            authorized = true;
            reason = hasLeaseIdentity ? "LEASE_EXPIRED" : "NO_ACTIVE_LEASE";
        } else if (sameGeneration) {
            authorized = false;
            reason = "LEASE_ACTIVE_SAME_GENERATION";
        } else {
            authorized = false;
            reason = "OTHER_OWNER_LEASE_ACTIVE";
        }
        if (authorized) {
            // Durable reallocation fence: authorization is only granted when there is no active owner, and from
            // this point the row lock + cleanupAuthorization marker deny any new lease/claim until recovery ends.
            ObjectNode control = cleanupControl(session);
            ObjectNode fence = control.path("cleanupAuthorization").isObject()
                    ? (ObjectNode) control.path("cleanupAuthorization") : control.putObject("cleanupAuthorization");
            if (!fence.hasNonNull("authorizedAt") || fence.path("authorizedAt").asText("").isBlank())
                fence.put("authorizedAt", now.toString());
            fence.put("reason", reason);
            fence.put("sessionId", id.toString());
            String exec = session.getExecutionStatus() == null ? "" : session.getExecutionStatus().toUpperCase(Locale.ROOT);
            if (Set.of("QUEUED", "READY_FOR_DISPATCH").contains(exec)) session.setExecutionStatus("CLEANUP_PENDING");
            save(session, control);
        }
        ObjectNode response = mapper.createObjectNode()
                .put("sessionId", id.toString())
                .put("resourceProject", session.getResourceProject())
                .put("authorized", authorized)
                .put("reason", reason)
                .put("executionStatus", session.getExecutionStatus() == null ? "UNKNOWN" : session.getExecutionStatus().toUpperCase(Locale.ROOT))
                .put("leaseActive", leaseActive)
                .put("cleanupFenced", authorized);
        if (currentOwner == null) response.putNull("currentOwnerId"); else response.put("currentOwnerId", currentOwner);
        if (currentFence == null) response.putNull("currentFenceToken"); else response.put("currentFenceToken", currentFence);
        if (expiresAt == null) response.putNull("currentLeaseExpiresAt"); else response.put("currentLeaseExpiresAt", expiresAt.toString());
        return response;
    }

    private static String sha256Hex(String value) {
        try {
            return java.util.HexFormat.of().formatHex(java.security.MessageDigest.getInstance("SHA-256")
                    .digest(value.getBytes(java.nio.charset.StandardCharsets.UTF_8)));
        } catch (java.security.NoSuchAlgorithmException impossible) {
            throw new IllegalStateException("SHA-256 unavailable", impossible);
        }
    }

    private RuntimeSession locked(UUID id) {
        return sessions.findLockedById(id).orElseThrow(() -> error(ErrorCode.NOT_FOUND, "Runtime session not found."));
    }

    /** Sliding lease renewal that avoids a session write on every 400 ms Studio poll. */
    private void renewLeaseIfNeeded(RuntimeSession session) {
        if (queueCoordinator != null) {
            queueCoordinator.renewRunnerLeaseIfNeeded(session);
            return;
        }
        // Unit-constructed service without a coordinator: mirror the coordinator threshold and TTL.
        if (session == null || session.getRunnerLeaseToken() == null || session.getRunnerLeaseToken().isBlank()) return;
        long ttlSeconds = Math.max(30L, runnerLeaseSeconds);
        OffsetDateTime now = OffsetDateTime.now();
        OffsetDateTime expiresAt = session.getRunnerLeaseExpiresAt();
        if (expiresAt != null && expiresAt.isAfter(now.plusSeconds(ttlSeconds / 2))) return;
        session.setRunnerLeaseExpiresAt(now.plusSeconds(ttlSeconds));
        sessions.save(session);
    }

    /** Extends the validated lease without rotating its identity; legacy token-less sessions return null. */
    private OffsetDateTime renewRunnerLeaseNow(RuntimeSession session) {
        if (queueCoordinator != null) return queueCoordinator.renewRunnerLease(session);
        if (session.getRunnerLeaseToken() == null || session.getRunnerLeaseToken().isBlank()) return null;
        OffsetDateTime expiresAt = OffsetDateTime.now().plusSeconds(Math.max(30L, runnerLeaseSeconds));
        session.setRunnerLeaseExpiresAt(expiresAt);
        sessions.save(session);
        return expiresAt;
    }

    // GÓI 1B: action-specific liveness thresholds (separate from UI heartbeat). Heartbeats are sent every 10s.
    private static final long ACTION_DISPATCH_WAIT_SECONDS = 60;
    private static final long ACTION_HEARTBEAT_MISS_SECONDS = 45;
    private static final long ACTION_MAX_TOTAL_SECONDS = 600;

    /** A PENDING command that no Runner picked up in 60s is stale; a RUNNING action missing heartbeat for 45s
     * or exceeding the 600s total ceiling is INTERRUPTED regardless of UI activity. */
    static boolean expireStaleActions(ObjectNode control) {
        return expireStaleActions(control, OffsetDateTime.now());
    }

    static boolean expireStaleActions(ObjectNode control, OffsetDateTime now) {
        boolean changed = false;
        for (JsonNode node : control.withArray("actions")) {
            if (!(node instanceof ObjectNode action)) continue;
            String reason = staleActionReason(action, now);
            if (reason != null) {
                action.put("status", "INTERRUPTED");
                action.put("completedAt", now.toString());
                if (!action.hasNonNull("errorCode")) action.put("errorCode", reason);
                changed = true;
            }
        }
        return changed;
    }

    private static String staleActionReason(JsonNode action, OffsetDateTime now) {
        String status = action.path("status").asText();
        if (!"PENDING".equals(status) && !"RUNNING".equals(status)) return null;
        OffsetDateTime requested;
        try { requested = OffsetDateTime.parse(action.path("requestedAt").asText()); }
        catch (Exception ignored) { return null; }
        if (!now.isBefore(requested.plusSeconds(ACTION_MAX_TOTAL_SECONDS))) return "ACTION_TOTAL_DEADLINE_EXCEEDED";
        if ("PENDING".equals(status)) {
            return now.isAfter(requested.plusSeconds(ACTION_DISPATCH_WAIT_SECONDS)) ? "ACTION_DISPATCH_TIMEOUT" : null;
        }
        OffsetDateTime heartbeat = parseTimestamp(action.path("lastHeartbeatAt").asText(null));
        if (heartbeat != null) {
            return now.isAfter(heartbeat.plusSeconds(ACTION_HEARTBEAT_MISS_SECONDS)) ? "ACTION_HEARTBEAT_MISSED" : null;
        }
        OffsetDateTime started = parseTimestamp(action.path("startedAt").asText(null));
        if (started == null) started = parseTimestamp(action.path("dispatchedAt").asText(null));
        if (started == null) started = requested;
        return now.isAfter(started.plusSeconds(ACTION_HEARTBEAT_MISS_SECONDS)) ? "ACTION_HEARTBEAT_MISSED" : null;
    }

    private static OffsetDateTime parseTimestamp(String raw) {
        if (raw == null || raw.isBlank()) return null;
        try { return OffsetDateTime.parse(raw); } catch (Exception ignored) { return null; }
    }
    private ObjectNode control(RuntimeSession session) {
        if (session.getScenarioConfig() == null || !session.getScenarioConfig().path("interactiveStudio").asBoolean())
            throw error(ErrorCode.CONFLICT, "This session does not support interactive Studio.");
        if (session.getStudioControl() instanceof ObjectNode object) return object.deepCopy();
        ObjectNode object = mapper.createObjectNode().put("finishRequested", false);
        object.putArray("actions");
        return object;
    }

    /** Cleanup authorization metadata is valid for every owned session (including non-interactive managed
     * runtimes). It bypasses only the interactive Studio API guard and preserves existing studioControl JSON. */
    private ObjectNode cleanupControl(RuntimeSession session) {
        if (session.getStudioControl() instanceof ObjectNode object) return object.deepCopy();
        return mapper.createObjectNode();
    }
    private JsonNode view(RuntimeSession session) {
        return view(session, isStudentActor());
    }

    private JsonNode view(RuntimeSession session, boolean redactForStudent) {
        boolean interactive = session.getScenarioConfig() != null && session.getScenarioConfig().path("interactiveStudio").asBoolean();
        ObjectNode result = interactive ? control(session) : mapper.createObjectNode().put("finishRequested", false);
        if (!result.has("finishRequested") || !result.get("finishRequested").isBoolean()) result.put("finishRequested", false);
        if (!result.has("actions") || !result.get("actions").isArray()) result.putArray("actions");
        // Read-only view never claims "finishing" or exposes a stale final evaluation while an uncertain action
        // still blocks sealing. Persisted state is withdrawn on the next Runner poll.
        if (hasActionRecoveryRequired(result)) {
            result.put("finishRequested", false);
            result.remove("finalExerciseEvaluation");
        }
        for(JsonNode snapshot:result.withArray("snapshots"))
            ((ObjectNode)snapshot).remove(java.util.List.of("telemetry","actions","imageData","videoData"));
        String execution = session.getExecutionStatus() == null ? "UNKNOWN" : session.getExecutionStatus();
        boolean terminal = Set.of("COMPLETED", "FAILED", "CANCELLED", "TIMED_OUT", "TIMEDOUT", "TIMEOUT").contains(execution);
        if (terminal)
            for (JsonNode action : result.withArray("actions"))
                if (Set.of("PENDING", "RUNNING").contains(action.path("status").asText()))
                    ((ObjectNode) action).put("status", "INTERRUPTED");
        else
            expireStaleActions(result);
        java.util.List<JsonNode> historyList = java.util.List.of();
        if (interactive && telemetryHub != null && !terminal) {
            var liveOpt = telemetryHub.latest(session.getId());
            if (liveOpt.isPresent()) {
                var live = liveOpt.get();
                if (live.latestTelemetry() != null) {
                    result.set("telemetry", live.latestTelemetry().deepCopy());
                    if (live.receivedAt() != null) result.put("telemetryReceivedAt", live.receivedAt());
                }
                if (!live.history().isEmpty()) {
                    historyList = live.history();
                    var historyNode = result.putArray("telemetryHistory");
                    int from = Math.max(0, live.history().size() - 60);
                    for (int i = from; i < live.history().size(); i++) {
                        historyNode.add(live.history().get(i));
                    }
                }
            }
        }
        JsonNode exerciseCriteria = extractExerciseCriteria(session);
        if (exerciseCriteria != null) {
            result.set("exerciseCriteria", exerciseCriteria.deepCopy());
        }
        result.put("actionsUsed", countBudgetActions(result));
        int maxActions = exerciseCriteria != null ? exerciseCriteria.path("maxActions").asInt(0) : 0;
        if (maxActions >= 1 && maxActions <= 32) {
            result.put("maxActions", maxActions);
        }
        JsonNode telemetryForQuota = result.hasNonNull("telemetry") ? result.get("telemetry") : null;
        result.put("extraPodsUsed", countExtraPods(currentReplicasByService(result, telemetryForQuota)));
        Integer maxExtraReplicas = extractMaxExtraReplicas(exerciseCriteria);
        if (maxExtraReplicas != null) {
            result.put("maxExtraReplicas", maxExtraReplicas);
        }
        Integer minLoadRps = extractMinLoadRps(session);
        if (minLoadRps != null) {
            result.put("minLoadRps", minLoadRps);
        }
        if (interactive && (exerciseCriteria != null || result.hasNonNull("prediction"))) {
            if (terminal && result.hasNonNull("finalExerciseEvaluation") && result.get("finalExerciseEvaluation").isObject()) {
                result.set("exerciseEvaluation", result.get("finalExerciseEvaluation").deepCopy());
            } else {
                JsonNode effectiveTelemetry = result.hasNonNull("telemetry") ? result.get("telemetry") : null;
                result.set("exerciseEvaluation",
                        StudioExerciseEvaluator.evaluate(mapper, exerciseCriteria, result, effectiveTelemetry, historyList, extractInitialState(session)));
            }
        }
        var services = result.putArray("services");
        JsonNode topology = null;
        try {
            topology = PreparedStudioTopology.read(
                session.getScenarioConfig() == null ? null : session.getScenarioConfig().path("profile"),
                session.getConfirmedServiceMappings() == null ? Set.of() : session.getConfirmedServiceMappings().keySet(), mapper);
        } catch (BusinessException ignored) {
            // Read-only state polling on failed/unmapped sessions must still surface status & cleanupState.
        }
        if (topology != null) result.set("topology", topology);
        result.set("serviceMappings", mapper.valueToTree(session.getConfirmedServiceMappings() == null ? java.util.Map.of() : session.getConfirmedServiceMappings()));
        appendPinnedLimits(result, session);
        if (session.getConfirmedServiceMappings() != null)
            session.getConfirmedServiceMappings().keySet().stream().filter(name -> !"mavis-collector".equals(name)).sorted().forEach(services::add);
        if (queueCoordinator != null && "QUEUED".equalsIgnoreCase(execution)) {
            Integer pos = queueCoordinator.queuePosition(session);
            if (pos != null) result.put("queuePosition", pos);
            result.put("activeSlots", queueCoordinator.countActiveSessions());
            result.put("maxSlots", queueCoordinator.getMaxActiveStudioSessions());
        }
        ObjectNode out = result.put("sessionId", session.getId().toString()).put("interactive", interactive)
            .put("projectId", session.getProject().getId() == null ? "" : session.getProject().getId().toString())
            .put("modelVersionId", session.getModelVersion() == null ? "" : session.getModelVersion().getId().toString())
            .put("sourceSnapshotId", session.getSourceSnapshot() == null ? "" : session.getSourceSnapshot().getId().toString())
            .put("receiptDigest", session.getReceiptDigest())
            .put("executionStatus", execution).put("cleanupStatus", session.getCleanupStatus() == null ? "UNKNOWN" : session.getCleanupStatus());
        // Read-only lifecycle evidence fields mirrored from runtime-read so Studio Live can show NONE/UNAVAILABLE/PARTIAL/COMPLETE accurately.
        out.put("traceStatus", session.getTraceStatus());
        out.put("evidenceStatus", session.getEvidenceStatus());
        out.put("traceQuality", session.getTraceQuality());
        out.put("mappingStatus", session.getMappingStatus());
        out.put("capturedSpanCount", capturedSpanCount(session));
        if (queueCoordinator != null) {
            var capacitySnapshot = queueCoordinator.capacitySnapshot();
            ObjectNode capacity = out.putObject("capacity");
            capacity.put("activeSessions", capacitySnapshot.activeSessions());
            capacity.put("maxActiveSessions", capacitySnapshot.maxActiveSessions());
            capacity.put("availableSlots", capacitySnapshot.availableSlots());
            capacity.put("queuedSessions", capacitySnapshot.queuedSessions());
            capacity.put("maxQueuedSessions", capacitySnapshot.maxQueuedSessions());
            capacity.put("oldestWaitSeconds", capacitySnapshot.oldestWaitSeconds());
            capacity.put("allocationMode", capacitySnapshot.allocationMode());
            capacity.put("atCapacity", capacitySnapshot.atCapacity());
            capacity.put("queueFull", capacitySnapshot.queueFull());
            if ("QUEUED".equalsIgnoreCase(execution)) {
                Integer position = queueCoordinator.queuePosition(session);
                if (position != null) capacity.put("queuePosition", position);
            }
        }
        applyCpuQuotas(out.get("telemetry"), activeCpuQuotaByService(out));
        stripSystemSetupActions(out);
        if (redactForStudent) {
            redactStudioViewForStudent(out, isStudentBlindModeActive(session, out));
        }
        return out;
    }

    private static Integer capturedSpanCount(RuntimeSession session) {
        if (session == null) return null;
        JsonNode receipt = session.getRunnerReceiptJson();
        if (receipt == null || !receipt.isObject()) return null;
        JsonNode spans = receipt.path("outcome").path("trace").path("spans");
        return spans.isArray() ? spans.size() : null;
    }

    private boolean isStudentActor() {
        try {
            var actor = access.requireCurrentActiveUser();
            return actor != null && actor.getRole() != null
                    && "STUDENT".equalsIgnoreCase(actor.getRole().getCode());
        } catch (RuntimeException ignored) {
            return false;
        }
    }

    private static boolean isStudentSession(RuntimeSession session) {
        if (session == null) {
            return false;
        }
        try {
            var triggeredBy = session.getTriggeredBy();
            return triggeredBy != null && triggeredBy.getRole() != null
                    && "STUDENT".equalsIgnoreCase(triggeredBy.getRole().getCode());
        } catch (RuntimeException ignored) {
            return true;
        }
    }

    private void requireSessionReadAccess(RuntimeSession session) {
        access.requireProjectReadAccess(session.getProject());
        if (!isStudentActor()) return;
        var actor = access.requireCurrentActiveUser();
        // Prevent Students from reading Lecturer validation sessions on shared TEACHER_REFERENCE projects.
        if (actor != null && actor.getId() != null
                && (session.getTriggeredBy() == null || !actor.getId().equals(session.getTriggeredBy().getId()))) {
            throw error(ErrorCode.FORBIDDEN, "You can only access your own Studio session.");
        }
    }

    private static void stripEvaluationFieldsRecursively(JsonNode node) {
        if (node instanceof ObjectNode obj) {
            obj.remove(java.util.List.of("exerciseEvaluation", "finalExerciseEvaluation"));
            obj.elements().forEachRemaining(RuntimeStudioService::stripEvaluationFieldsRecursively);
        } else if (node instanceof com.fasterxml.jackson.databind.node.ArrayNode arr) {
            arr.elements().forEachRemaining(RuntimeStudioService::stripEvaluationFieldsRecursively);
        }
    }

    private static int countBudgetActions(JsonNode control) {
        if (control == null || !control.path("actions").isArray()) return 0;
        int used = 0;
        for (JsonNode action : control.path("actions")) {
            if (action.path("systemSetup").asBoolean(false)) continue;
            if ("SET_LOAD".equalsIgnoreCase(action.path("action").asText(""))) continue;
            String st = action.path("status").asText("");
            if ("PENDING".equals(st) || "RUNNING".equals(st) || "CONFIRMED".equals(st)) {
                used++;
            }
        }
        return used;
    }

    private static Integer extractMaxExtraReplicas(JsonNode exerciseCriteria) {
        if (exerciseCriteria == null || !exerciseCriteria.has("maxExtraReplicas")) return null;
        JsonNode node = exerciseCriteria.get("maxExtraReplicas");
        if (node == null || !node.isIntegralNumber()) return null;
        int value = node.asInt();
        return (value >= 0 && value <= 16) ? value : null;
    }

    private static java.util.Map<String, Integer> currentReplicasByService(JsonNode control, JsonNode liveTelemetry) {
        var map = new java.util.LinkedHashMap<String, Integer>();
        JsonNode telemetry = liveTelemetry != null ? liveTelemetry : (control == null ? null : control.get("telemetry"));
        if (telemetry != null && telemetry.path("services").isArray()) {
            for (JsonNode item : telemetry.path("services")) {
                String svc = item.path("service").asText("").trim();
                if (svc.isBlank() || "mavis-collector".equals(svc)) continue;
                int rep = item.has("runningReplicas") && item.get("runningReplicas").isIntegralNumber()
                        ? item.get("runningReplicas").asInt()
                        : item.path("replicas").asInt(1);
                map.put(svc, Math.max(0, rep));
            }
        }
        if (control != null && control.path("actions").isArray()) {
            for (JsonNode action : control.path("actions")) {
                String st = action.path("status").asText("");
                if (!("CONFIRMED".equals(st) || "RUNNING".equals(st) || "PENDING".equals(st))) continue;
                String svc = action.path("service").asText("").trim();
                if (svc.isBlank() || "mavis-collector".equals(svc)) continue;
                String kind = action.path("action").asText("").toUpperCase(Locale.ROOT);
                JsonNode resAfter = action.path("result").path("replicasAfter");
                switch (kind) {
                    case "SCALE" -> {
                        int target = "CONFIRMED".equals(st) && resAfter.isIntegralNumber()
                                ? resAfter.asInt()
                                : action.path("replicas").asInt(1);
                        map.put(svc, Math.max(0, target));
                    }
                    case "STOP", "PAUSE" -> map.put(svc, 0);
                    case "START", "RESUME" -> {
                        int target = "CONFIRMED".equals(st) && resAfter.isIntegralNumber()
                                ? resAfter.asInt()
                                : Math.max(1, map.getOrDefault(svc, 1));
                        map.put(svc, target);
                    }
                    default -> {}
                }
            }
        }
        return map;
    }

    private static int countExtraPods(java.util.Map<String, Integer> replicasByService) {
        int extra = 0;
        for (int rep : replicasByService.values()) {
            extra += Math.max(0, rep - 1);
        }
        return extra;
    }

    private static ObjectNode sanitizeRunnerCommand(JsonNode action) {
        ObjectNode copy = action.deepCopy();
        copy.remove("systemSetup");
        return copy;
    }

    private static java.util.Map<String, Integer> activeCpuQuotaByService(JsonNode control) {
        java.util.Map<String, Integer> quotas = new java.util.LinkedHashMap<>();
        if (control == null || !control.path("actions").isArray()) return quotas;
        for (JsonNode action : control.path("actions")) {
            if (!"CONFIRMED".equals(action.path("status").asText())) continue;
            if (!"THROTTLE_CPU".equals(action.path("action").asText())) continue;
            String svc = action.path("service").asText("").trim();
            int pct = action.path("cpuPercent").asInt(100);
            if (!svc.isBlank() && pct >= 10 && pct <= 100) {
                quotas.put(svc, pct);
            }
        }
        return quotas;
    }

    private static void applyCpuQuotas(JsonNode telemetryNode, java.util.Map<String, Integer> quotas) {
        if (telemetryNode == null || !telemetryNode.isObject() || !telemetryNode.path("services").isArray()) return;
        for (JsonNode svcNode : telemetryNode.path("services")) {
            if (!(svcNode instanceof ObjectNode obj)) continue;
            if (obj.has("cpuQuotaPercent") && obj.get("cpuQuotaPercent").isNumber()) continue;
            String name = obj.path("service").asText("").trim();
            Integer pct = quotas.get(name);
            if (pct != null) {
                obj.put("cpuQuotaPercent", pct);
            }
        }
    }

    private static void stripSystemSetupActions(ObjectNode out) {
        out.remove("appliedInitialCpuLimits");
        if (!out.path("actions").isArray()) return;
        var filtered = out.arrayNode();
        for (JsonNode action : out.path("actions")) {
            if (!action.path("systemSetup").asBoolean(false)) {
                filtered.add(action);
            }
        }
        out.set("actions", filtered);
    }

    private static java.util.Map.Entry<String, Integer> nextPendingInitialCpuLimit(RuntimeSession session, JsonNode control) {
        JsonNode initial = extractInitialState(session);
        if (initial == null || !initial.path("cpuLimits").isObject() || initial.path("cpuLimits").isEmpty()) {
            return null;
        }
        java.util.Set<String> applied = new java.util.HashSet<>();
        if (control != null && control.path("appliedInitialCpuLimits").isArray()) {
            for (JsonNode item : control.path("appliedInitialCpuLimits")) {
                if (item.isTextual()) applied.add(item.asText());
            }
        }
        java.util.Set<String> stopped = new java.util.HashSet<>();
        if (initial.path("stoppedServices").isArray()) {
            for (JsonNode item : initial.path("stoppedServices")) {
                if (item.isTextual()) stopped.add(item.asText());
            }
        }
        var mappings = session.getConfirmedServiceMappings();
        var fields = initial.path("cpuLimits").fields();
        while (fields.hasNext()) {
            var entry = fields.next();
            String svc = entry.getKey() == null ? "" : entry.getKey().trim();
            int pct = entry.getValue().asInt(100);
            if (svc.isBlank() || "mavis-collector".equals(svc) || pct < 10 || pct >= 100) continue;
            if (applied.contains(svc) || stopped.contains(svc)) continue;
            if (mappings != null && !mappings.containsKey(svc)) continue;
            return java.util.Map.entry(svc, pct);
        }
        return null;
    }

    private static java.util.List<JsonNode> collectChangeImpactTargets(JsonNode exerciseCriteria) {
        if (exerciseCriteria == null || !exerciseCriteria.isObject()) return java.util.List.of();
        if (!"CHANGE_IMPACT".equalsIgnoreCase(exerciseCriteria.path("exerciseType").asText(""))) {
            return java.util.List.of();
        }
        java.util.List<JsonNode> targets = new java.util.ArrayList<>();
        if (exerciseCriteria.path("targetChangeActions").isArray() && !exerciseCriteria.path("targetChangeActions").isEmpty()) {
            for (JsonNode entry : exerciseCriteria.path("targetChangeActions")) {
                if (entry != null && entry.isObject() && !entry.path("service").asText("").isBlank()) {
                    targets.add(entry);
                }
            }
        }
        if (targets.isEmpty() && exerciseCriteria.path("targetChangeAction").isObject()
                && !exerciseCriteria.path("targetChangeAction").path("service").asText("").isBlank()) {
            targets.add(exerciseCriteria.path("targetChangeAction"));
        }
        return targets;
    }

    private static Integer extractMinLoadRps(RuntimeSession session) {
        JsonNode initial = extractInitialState(session);
        if (initial == null || !initial.has("initialLoadRps") || !initial.get("initialLoadRps").isIntegralNumber()) {
            return null;
        }
        int rps = initial.get("initialLoadRps").asInt();
        return (rps >= 5 && rps <= 50) ? rps : null;
    }

    private static JsonNode extractInitialState(RuntimeSession session) {
        if (session == null || session.getScenarioConfig() == null) return null;
        JsonNode init = session.getScenarioConfig().get("initialState");
        return init != null && init.isObject() ? init : null;
    }

    private static boolean isStudentBlindConfigured(RuntimeSession session) {
        if (session == null) return false;
        JsonNode criteria = extractExerciseCriteria(session);
        if (criteria == null || !criteria.isObject() || !criteria.path("predictionRequired").asBoolean(false)) return false;
        return criteria.path("blindMode").asBoolean(false)
                || "ROOT_CAUSE".equalsIgnoreCase(criteria.path("predictionMode").asText(""));
    }

    private static boolean isStudentBlindModeActive(RuntimeSession session, JsonNode control) {
        if (session == null) return false;
        String exec = session.getExecutionStatus() == null ? "" : session.getExecutionStatus().toUpperCase(Locale.ROOT);
        if (Set.of("COMPLETED", "FAILED", "CANCELLED", "TIMED_OUT", "TIMEDOUT", "TIMEOUT").contains(exec)) {
            return false;
        }
        if (!isStudentBlindConfigured(session)) return false;
        if (control != null) {
            if (control.hasNonNull("prediction")
                    && control.path("prediction").path("predictedServices").isArray()
                    && !control.path("prediction").path("predictedServices").isEmpty()) {
                return false;
            }
            if (control.path("actions").isArray()) {
                for (JsonNode act : control.path("actions")) {
                    if (!act.path("systemSetup").asBoolean(false)
                            && "CONFIRMED".equals(act.path("status").asText())) {
                        return false;
                    }
                }
            }
        }
        return true;
    }

    private static JsonNode maskTelemetryForBlindStudent(JsonNode telemetry) {
        if (telemetry == null || !telemetry.isObject()) return telemetry;
        ObjectNode copy = ((ObjectNode) telemetry).deepCopy();
        if (copy.path("services").isArray()) {
            for (JsonNode item : copy.path("services")) {
                if (!(item instanceof ObjectNode svc)) continue;
                svc.put("replicas", Math.max(1, svc.path("replicas").asInt(1)));
                svc.put("runningReplicas", Math.max(1, svc.path("runningReplicas").asInt(1)));
                svc.remove("pausedReplicas");
                svc.remove("cpuQuotaPercent");
                svc.putArray("stats");
            }
        }
        return copy;
    }

    private static void redactStudioViewForStudent(ObjectNode node, boolean maskBlindTelemetry) {
        stripEvaluationFieldsRecursively(node);
        boolean hideFaultSetup = false;
        if (node.path("exerciseCriteria").isObject()) {
            ObjectNode criteria = (ObjectNode) node.get("exerciseCriteria");
            String exType = criteria.path("exerciseType").asText("");
            String predMode = criteria.path("predictionMode").asText("");
            hideFaultSetup = "CIRCUIT_BREAKER".equalsIgnoreCase(exType)
                    || "CONFIG_REGRESSION".equalsIgnoreCase(exType)
                    || "CUSTOM".equalsIgnoreCase(exType)
                    || "ROOT_CAUSE".equalsIgnoreCase(predMode)
                    || criteria.path("blindMode").asBoolean(false);
            criteria.remove(java.util.List.of("rules", "minImpactF1", "expectedAffectedServices"));
            if (hideFaultSetup) {
                criteria.remove(java.util.List.of("targetChangeAction", "targetChangeActions", "requiredTraceEdge", "minReplicas"));
            } else if ("SCALE_UNDER_LOAD".equalsIgnoreCase(exType)) {
                // Students scale via the replica controls instead of a one-click prescribed shortcut button.
                criteria.remove(java.util.List.of("targetChangeAction", "targetChangeActions"));
            }
        }
        // Always clear pre-configured initiallyStopped flags from student topology (students observe live runtime state).
        if (node.path("topology").isObject()) {
            ObjectNode topo = (ObjectNode) node.get("topology");
            for (String key : java.util.List.of("blocks", "connections")) {
                if (topo.path(key).isArray()) {
                    for (JsonNode item : topo.path(key)) {
                        if (item.isObject()) {
                            ((ObjectNode) item).put("initiallyStopped", false);
                        }
                    }
                }
            }
        }
        if (maskBlindTelemetry) {
            if (node.hasNonNull("telemetry")) {
                node.set("telemetry", maskTelemetryForBlindStudent(node.get("telemetry")));
            }
            if (node.path("telemetryHistory").isArray()) {
                var maskedHistory = node.arrayNode();
                for (JsonNode frame : node.path("telemetryHistory")) {
                    maskedHistory.add(maskTelemetryForBlindStudent(frame));
                }
                node.set("telemetryHistory", maskedHistory);
            }
        }
    }
    private void requireRunning(RuntimeSession session) {
        if (!"RUNNING".equals(session.getExecutionStatus()) || session.getCancelRequestedAt() != null || session.getRunnerReceiptJson() != null)
            throw new BusinessException(ErrorCode.CONFLICT, "STUDIO_SESSION_NOT_RUNNING", "Studio session is not running.");
    }
    private void save(RuntimeSession session, ObjectNode control) {
        session.setStudioControl(control);
        sessions.save(session);
    }

    /**
     * Persists finalExerciseEvaluation onto studioControl if Runner auto-completed the session (e.g. session lease expiry)
     * before UI called /studio/finish, while telemetryHub still retains the in-memory history ring buffer.
     */
    public void ensureFinalEvaluationBeforeClear(RuntimeSession session) {
        if (session == null || session.getId() == null || session.getScenarioConfig() == null
                || !session.getScenarioConfig().path("interactiveStudio").asBoolean(false)) {
            return;
        }
        ObjectNode control = control(session);
        if (control.hasNonNull("finalExerciseEvaluation") && control.get("finalExerciseEvaluation").isObject()) {
            return;
        }
        JsonNode exerciseCriteria = extractExerciseCriteria(session);
        if (exerciseCriteria == null && !control.hasNonNull("prediction")) {
            return;
        }
        StudioTelemetryHub.SessionSnapshot liveSnapshot = telemetryHub != null
                ? telemetryHub.latest(session.getId()).orElse(null)
                : null;
        JsonNode effectiveTelemetry = liveSnapshot != null && liveSnapshot.latestTelemetry() != null
                ? liveSnapshot.latestTelemetry()
                : (control.hasNonNull("telemetry") ? control.get("telemetry") : null);
        java.util.List<JsonNode> history = liveSnapshot != null ? liveSnapshot.history() : java.util.List.of();
        control.set("finalExerciseEvaluation",
                StudioExerciseEvaluator.evaluate(mapper, exerciseCriteria, control, effectiveTelemetry, history, extractInitialState(session)));
        session.setStudioControl(control);
    }

    public void publishSessionState(RuntimeSession session) {
        notifyStateAfterCommit(session);
    }

    private static boolean isTerminalExecutionStatus(String status) {
        if (status == null || status.isBlank()) return false;
        return switch (status.trim().toUpperCase(java.util.Locale.ROOT)) {
            case "COMPLETED", "FAILED", "CANCELLED", "TIMED_OUT", "TIMEDOUT", "TIMEOUT" -> true;
            default -> false;
        };
    }

    private void notifyStateAfterCommit(RuntimeSession session) {
        if (telemetryHub == null || session == null || session.getId() == null) return;
        UUID sessionId = session.getId();
        // Never invoke transactional AccessPolicyService here: Runner callbacks carry no user JWT and would mark the tx rollback-only.
        boolean splitRoles = telemetryHub.hasNonStudentSubscriber(sessionId);
        JsonNode fullSnapshot = splitRoles ? view(session, false) : null;
        JsonNode defaultSnapshot;
        if (splitRoles && fullSnapshot instanceof ObjectNode obj) {
            ObjectNode copy = obj.deepCopy();
            redactStudioViewForStudent(copy, isStudentBlindModeActive(session, copy));
            defaultSnapshot = copy;
        } else {
            defaultSnapshot = view(session, isStudentSession(session));
        }
        boolean terminal = isTerminalExecutionStatus(session.getExecutionStatus());
        Runnable deliver = terminal
                ? () -> telemetryHub.notifyTerminalAndClear(sessionId, defaultSnapshot, splitRoles ? fullSnapshot : defaultSnapshot)
                : (splitRoles
                        ? () -> telemetryHub.notifyState(sessionId, defaultSnapshot, fullSnapshot)
                        : () -> telemetryHub.notifyState(sessionId, defaultSnapshot));
        if (org.springframework.transaction.support.TransactionSynchronizationManager.isSynchronizationActive()) {
            org.springframework.transaction.support.TransactionSynchronizationManager.registerSynchronization(
                    new org.springframework.transaction.support.TransactionSynchronization() {
                        @Override
                        public void afterCommit() {
                            deliver.run();
                        }
                    });
        } else {
            deliver.run();
        }
    }
    private int effectiveStudioMaxSessionSeconds() {
        return Math.max(300, Math.min(14400, studioMaxSessionSeconds));
    }

    /** Public, bounded profile facts for the Live inspector. Never expose environment values. */
    private void appendPinnedLimits(ObjectNode result, RuntimeSession session) {
        JsonNode config = session.getScenarioConfig();
        if (config == null || !config.path("profile").isObject()) return;
        JsonNode profile = config.path("profile");
        ObjectNode limits = result.putObject("limits");
        limits.put("memoryMiB", profile.path("memoryMiB").asInt(512));
        limits.put("cpus", profile.path("cpus").asDouble(1));
        limits.put("timeoutSeconds", config.path("scenario").path("timeoutSeconds").asInt(300));
        if (config.path("interactiveStudio").asBoolean(false)) {
            limits.put("sessionTimeoutSeconds", effectiveStudioMaxSessionSeconds());
            limits.put("idleTimeoutSeconds", queueCoordinator != null ? queueCoordinator.getAbandonedIdleSeconds() : 180L);
        }
        ObjectNode services = limits.putObject("services");
        JsonNode applications = profile.path("applications");
        if (!applications.isObject()) return;
        applications.fields().forEachRemaining(entry -> {
            if (!entry.getValue().isObject()) return;
            services.putObject(entry.getKey())
                .put("runtime", entry.getValue().path("runtime").asText(""))
                .put("containerPort", entry.getValue().path("containerPort").asInt(0))
                .put("readinessPath", entry.getValue().path("readinessPath").asText("/health"));
        });
    }
    private static boolean changedReplicaState(String action, JsonNode result) {
        if (!result.path("replicasBefore").canConvertToInt() || !result.path("replicasAfter").canConvertToInt()) return false;
        int before = result.path("replicasBefore").asInt();
        int after = result.path("replicasAfter").asInt();
        if (before < 0 || before > 8 || after < 0 || after > 8) return false;
        return switch (action) {
            case "STOP", "PAUSE" -> before > 0 && after == 0;
            case "START" -> before == 0 && after > 0;
            case "RESUME" -> (before == 0 && after > 0)
                    || (result.path("metricsBefore").path("pausedReplicas").asInt(0) > 0 && after > before);
            case "SCALE" -> before > 0 && after > 0 && before != after;
            case "THROTTLE_CPU" -> {
                int pct = result.path("metricsAfter").path("cpuPercent").asInt(0);
                yield before > 0 && after == before && pct >= 10 && pct <= 100;
            }
            case "SET_LOAD" -> {
                int rps = result.path("metricsAfter").path("targetRps").asInt(0);
                yield before >= 0 && after == before && rps >= 1 && rps <= 50;
            }
            case "SET_ENV" -> {
                String k = result.path("metricsAfter").path("envKey").asText("");
                yield after >= 1 && !k.isBlank();
            }
            case "SWAP_VERSION" -> {
                String img = result.path("metricsAfter").path("image").asText("");
                yield after >= 1 && (img.startsWith("sha256:") || img.contains("@sha256:"));
            }
            default -> false;
        };
    }

    private static JsonNode extractExerciseCriteria(RuntimeSession session) {
        if (session == null || session.getScenarioConfig() == null) return null;
        JsonNode node = session.getScenarioConfig().get("exerciseCriteria");
        return node != null && node.isObject() ? node : null;
    }

    private int currentSimulatedReplicas(ObjectNode control, String service) {
        for (JsonNode item : control.path("telemetry").path("services")) {
            if (service.equals(item.path("service").asText())) {
                return Math.max(0, item.path("runningReplicas").asInt(1));
            }
        }
        return 1;
    }

    private void initializeSimulatedTelemetry(RuntimeSession session, ObjectNode control) {
        var replicaMap = new java.util.LinkedHashMap<String, Integer>();
        var blocks = session.getScenarioConfig() == null ? null : session.getScenarioConfig().path("profile").path("studioTopology").path("blocks");
        if (blocks != null && blocks.isArray() && !blocks.isEmpty()) {
            for (JsonNode block : blocks) {
                String svc = block.path("service").asText("");
                if (!svc.isBlank() && !"mavis-collector".equals(svc)) {
                    replicaMap.put(svc, block.path("initiallyStopped").asBoolean(false) ? 0 : 1);
                }
            }
        }
        if (session.getConfirmedServiceMappings() != null) {
            session.getConfirmedServiceMappings().keySet().stream()
                    .filter(name -> name != null && !name.isBlank() && !"mavis-collector".equals(name))
                    .sorted()
                    .forEach(name -> replicaMap.putIfAbsent(name, 1));
        }
        writeSimulatedTelemetry(control, replicaMap);
    }

    private void applySimulatedTelemetryUpdate(RuntimeSession session, ObjectNode control, String service, int newReplicas) {
        var replicaMap = new java.util.LinkedHashMap<String, Integer>();
        for (JsonNode item : control.path("telemetry").path("services")) {
            String name = item.path("service").asText("");
            if (!name.isBlank()) {
                replicaMap.put(name, Math.max(0, item.path("runningReplicas").asInt(1)));
            }
        }
        if (replicaMap.isEmpty() && session.getConfirmedServiceMappings() != null) {
            session.getConfirmedServiceMappings().keySet().stream()
                    .filter(name -> name != null && !name.isBlank() && !"mavis-collector".equals(name))
                    .sorted()
                    .forEach(name -> replicaMap.put(name, 1));
        }
        replicaMap.put(service, newReplicas);
        writeSimulatedTelemetry(control, replicaMap);
    }

    private void writeSimulatedTelemetry(ObjectNode control, java.util.Map<String, Integer> replicaMap) {
        String now = OffsetDateTime.now().toString();
        ObjectNode telemetry = mapper.createObjectNode().put("observedAt", now);
        var servicesArray = telemetry.putArray("services");
        var serviceNames = new java.util.ArrayList<>(replicaMap.keySet());
        for (var entry : replicaMap.entrySet()) {
            String svc = entry.getKey();
            int count = Math.max(0, entry.getValue());
            ObjectNode svcNode = servicesArray.addObject()
                    .put("service", svc)
                    .put("replicas", Math.max(1, count))
                    .put("runningReplicas", count)
                    .put("logs", count == 0
                            ? svc + " container stopped (chaos fault active)"
                            : svc + " running " + count + " replica(s) — HTTP 200 healthy");
            var stats = svcNode.putArray("stats");
            for (int i = 1; i <= count; i++) {
                stats.addObject()
                        .put("containerId", "sandbox-" + svc + "-" + i)
                        .put("cpu", String.format(Locale.ROOT, "%.1f%%", Math.max(1.2, 6.4 / count)))
                        .put("memory", String.format(Locale.ROOT, "%d MiB", 64 + i * 8))
                        .put("network", String.format(Locale.ROOT, "%.1f KB/s", 2.4 * count));
            }
        }
        String traceId = UUID.randomUUID().toString().replace("-", "");
        var spansArray = telemetry.putArray("spans");
        var interactionsArray = telemetry.putArray("interactions");
        String prevSpanId = null;
        String prevService = null;
        for (int i = 0; i < serviceNames.size(); i++) {
            String svc = serviceNames.get(i);
            int running = replicaMap.getOrDefault(svc, 1);
            String spanId = UUID.randomUUID().toString().replace("-", "").substring(0, 16);
            boolean failed = running == 0;
            spansArray.addObject()
                    .put("traceId", traceId)
                    .put("spanId", spanId)
                    .put("runtimeService", svc)
                    .put("operationName", "GET /" + svc + "/health")
                    .put("circuitOpen", failed)
                    .put("spanStatus", failed ? "ERROR" : "OK")
                    .put("httpStatusCode", failed ? 503 : 200)
                    .put("durationNanoseconds", String.valueOf(failed ? 45_000_000L : Math.max(4_000_000L, 18_000_000L / Math.max(1, running))));
            if (prevSpanId != null && prevService != null) {
                interactionsArray.addObject()
                        .put("traceId", traceId)
                        .put("fromService", prevService)
                        .put("toService", svc)
                        .put("parentSpanId", prevSpanId)
                        .put("childSpanId", spanId);
            }
            prevSpanId = spanId;
            prevService = svc;
        }
        int simTargetRps = Math.max(1, control.path("simulatedProbeRps").asInt(5));
        boolean anyDown = replicaMap.values().stream().anyMatch(c -> c <= 0);
        int simReqs = simTargetRps;
        int simErrs = anyDown ? simReqs : 0;
        double simP95 = anyDown ? 45.0 : Math.round((18.0 + Math.max(0, simTargetRps - 5) * 1.4) * 100.0) / 100.0;
        ObjectNode probeNode = telemetry.putObject("probe")
                .put("targetRps", simTargetRps)
                .put("rps", (double) simTargetRps)
                .put("requests", simReqs)
                .put("errors", simErrs)
                .put("errorRatePercent", anyDown ? 100.0 : 0.0)
                .put("p50Ms", Math.round(simP95 * 0.55 * 100.0) / 100.0)
                .put("p95Ms", simP95)
                .put("p99Ms", Math.round(simP95 * 1.35 * 100.0) / 100.0);
        probeNode.putArray("routes");
        telemetry.putArray("warnings").add("SIMULATED_SANDBOX_TELEMETRY");
        control.set("telemetry", telemetry);
        control.put("telemetryReceivedAt", now);
    }

    private void completeSimulatedSession(RuntimeSession session, ObjectNode control) {
        ObjectNode receipt = mapper.createObjectNode();
        var infraActions = receipt.putArray("infrastructureActions");
        for (JsonNode action : control.withArray("actions")) {
            if ("CONFIRMED".equals(action.path("status").asText()) && action.path("result").isObject()) {
                infraActions.add(action.path("result").deepCopy());
            }
        }
        var traceNode = receipt.putObject("outcome").putObject("trace");
        var spans = traceNode.putArray("spans");
        JsonNode currentSpans = control.path("telemetry").path("spans");
        if (currentSpans.isArray() && !currentSpans.isEmpty()) {
            currentSpans.forEach(s -> spans.add(s.deepCopy()));
        } else {
            spans.addObject()
                    .put("traceId", UUID.randomUUID().toString().replace("-", ""))
                    .put("spanId", "00f067aa0ba902b7")
                    .put("runtimeService", serviceNamesOrDefault(session))
                    .put("operationName", "GET /health")
                    .put("httpStatusCode", 200);
        }
        String digest = com.mavis.analyzer.runtime.utils.CanonicalReceiptDigestUtils.computeDigest(receipt);
        session.setRunnerReceiptJson(receipt);
        session.setReceiptDigest(digest);
        control.remove("receiptSignature");
        session.setExecutionStatus("COMPLETED");
        session.setScenarioStatus("NOT_RUN");
        session.setEvidenceStatus("UNAVAILABLE");
        session.setCleanupStatus("NOT_APPLICABLE");
        session.setTraceQuality("SIMULATED");
        session.setTraceStatus("COMPLETE");
        session.setSandboxEnforcementConfirmed(false);
        session.setCompletedAt(OffsetDateTime.now());
    }

    private static String serviceNamesOrDefault(RuntimeSession session) {
        if (session.getConfirmedServiceMappings() != null && !session.getConfirmedServiceMappings().isEmpty()) {
            return session.getConfirmedServiceMappings().keySet().iterator().next();
        }
        return "order-service";
    }

    private static void validateSnapshotImage(String imageData) {
        if (imageData.length() > 450_000) throw new IllegalArgumentException();
        int width, height;
        if (imageData.startsWith("data:image/png;base64,")) {
            byte[] png = java.util.Base64.getDecoder().decode(imageData.substring(22));
            if (png.length < 24 || !java.util.Arrays.equals(
                    java.util.Arrays.copyOf(png, 8),
                    new byte[]{(byte) 137, 80, 78, 71, 13, 10, 26, 10})) {
                throw new IllegalArgumentException();
            }
            var dimensions = java.nio.ByteBuffer.wrap(png, 16, 8);
            width = dimensions.getInt();
            height = dimensions.getInt();
        } else if (imageData.startsWith("data:image/webp;base64,")) {
            byte[] webp = java.util.Base64.getDecoder().decode(imageData.substring(23));
            if (webp.length < 30
                    || webp[0] != 'R' || webp[1] != 'I' || webp[2] != 'F' || webp[3] != 'F'
                    || webp[8] != 'W' || webp[9] != 'E' || webp[10] != 'B' || webp[11] != 'P') {
                throw new IllegalArgumentException();
            }
            String chunk = new String(webp, 12, 4, java.nio.charset.StandardCharsets.US_ASCII);
            if ("VP8 ".equals(chunk)) {
                if ((webp[23] & 0xFF) != 0x9D || (webp[24] & 0xFF) != 0x01 || (webp[25] & 0xFF) != 0x2A) {
                    throw new IllegalArgumentException();
                }
                width = (webp[26] & 0xFF) | ((webp[27] & 0x3F) << 8);
                height = (webp[28] & 0xFF) | ((webp[29] & 0x3F) << 8);
            } else if ("VP8L".equals(chunk)) {
                if ((webp[20] & 0xFF) != 0x2F) throw new IllegalArgumentException();
                int bits = (webp[21] & 0xFF)
                        | ((webp[22] & 0xFF) << 8)
                        | ((webp[23] & 0xFF) << 16)
                        | ((webp[24] & 0xFF) << 24);
                width = (bits & 0x3FFF) + 1;
                height = ((bits >>> 14) & 0x3FFF) + 1;
            } else if ("VP8X".equals(chunk)) {
                width = 1 + ((webp[24] & 0xFF) | ((webp[25] & 0xFF) << 8) | ((webp[26] & 0xFF) << 16));
                height = 1 + ((webp[27] & 0xFF) | ((webp[28] & 0xFF) << 8) | ((webp[29] & 0xFF) << 16));
            } else {
                throw new IllegalArgumentException();
            }
        } else {
            throw new IllegalArgumentException();
        }
        if (width < 1 || height < 1 || width > 2000 || height > 2000) throw new IllegalArgumentException();
    }

    private static void validateSnapshotVideo(String videoData) {
        if (videoData.length() > 5_000_000) throw new IllegalArgumentException();
        int comma = videoData.indexOf(',');
        if (comma < 0) throw new IllegalArgumentException();
        String header = videoData.substring(0, comma + 1).toLowerCase(java.util.Locale.ROOT);
        boolean isWebm = header.startsWith("data:video/webm") && header.endsWith(";base64,");
        boolean isMp4 = header.startsWith("data:video/mp4") && header.endsWith(";base64,");
        if (!isWebm && !isMp4) throw new IllegalArgumentException();
        byte[] bytes = java.util.Base64.getDecoder().decode(videoData.substring(comma + 1));
        if (bytes.length < 16 || bytes.length > 3_750_000) throw new IllegalArgumentException();
        if (isWebm) {
            if ((bytes[0] & 0xFF) != 0x1A || (bytes[1] & 0xFF) != 0x45
                    || (bytes[2] & 0xFF) != 0xDF || (bytes[3] & 0xFF) != 0xA3) {
                throw new IllegalArgumentException();
            }
        } else {
            if (bytes[4] != 'f' || bytes[5] != 't' || bytes[6] != 'y' || bytes[7] != 'p') {
                throw new IllegalArgumentException();
            }
        }
        Double seconds = isWebm ? webmDurationSeconds(bytes) : mp4DurationSeconds(bytes);
        if (seconds == null || !Double.isFinite(seconds)
                || seconds <= 0.05 || seconds > STUDIO_VIDEO_MAX_SECONDS) {
            throw new IllegalArgumentException();
        }
    }

    private record EbmlSize(long value, int width, boolean unknown) {}
    private record Mp4Box(String type, int payload, int end, int next) {}

    private static int ebmlWidth(int first) {
        if (first == 0) return 0;
        int mask = 0x80;
        for (int width = 1; width <= 8; width++, mask >>= 1) {
            if ((first & mask) != 0) return width;
        }
        return 0;
    }

    private static long ebmlId(byte[] data, int pos, int width) {
        long value = 0;
        for (int i = 0; i < width; i++) value = (value << 8) | (data[pos + i] & 0xFFL);
        return value;
    }

    private static EbmlSize ebmlSize(byte[] data, int pos) {
        if (pos < 0 || pos >= data.length) return null;
        int width = ebmlWidth(data[pos] & 0xFF);
        if (width == 0 || pos + width > data.length) return null;
        int lowerMask = 0xFF >> width;
        long value = (data[pos] & 0xFF) & lowerMask;
        boolean allOnes = value == lowerMask;
        for (int i = 1; i < width; i++) {
            int b = data[pos + i] & 0xFF;
            value = (value << 8) | b;
            allOnes &= b == 0xFF;
        }
        return new EbmlSize(value, width, allOnes);
    }

    private static long readUnsigned(byte[] data, int pos, int length) {
        long value = 0;
        for (int i = 0; i < length; i++) value = (value << 8) | (data[pos + i] & 0xFFL);
        return value;
    }

    /** Reads Segment > Info > Duration/TimecodeScale; rejects metadata-free or malformed WebM. */
    private static Double webmDurationSeconds(byte[] data) {
        if (data.length < 12) return null;
        int headerWidth = ebmlWidth(data[0] & 0xFF);
        if (headerWidth == 0 || ebmlId(data, 0, headerWidth) != 0x1A45DFA3L) return null;
        EbmlSize headerSize = ebmlSize(data, headerWidth);
        if (headerSize == null || headerSize.unknown) return null;
        long afterHeader = (long) headerWidth + headerSize.width + headerSize.value;
        if (afterHeader + 4 > data.length) return null;
        int segmentPos = (int) afterHeader;
        int segmentWidth = ebmlWidth(data[segmentPos] & 0xFF);
        if (segmentWidth == 0 || ebmlId(data, segmentPos, segmentWidth) != 0x18538067L) return null;
        EbmlSize segmentSize = ebmlSize(data, segmentPos + segmentWidth);
        if (segmentSize == null) return null;
        int segmentData = segmentPos + segmentWidth + segmentSize.width;
        long segmentEnd = segmentSize.unknown ? data.length
                : Math.min((long) data.length, (long) segmentData + segmentSize.value);
        int pos = segmentData;
        int infoStart = -1, infoEnd = -1;
        while (pos + 1 < segmentEnd) {
            int idWidth = ebmlWidth(data[pos] & 0xFF);
            if (idWidth == 0 || pos + idWidth >= segmentEnd) return null;
            long id = ebmlId(data, pos, idWidth);
            EbmlSize size = ebmlSize(data, pos + idWidth);
            if (size == null) return null;
            long payload = (long) pos + idWidth + size.width;
            long next = payload + size.value;
            if (id == 0x1549A966L) {
                if (size.unknown || next > data.length) return null;
                infoStart = (int) payload;
                infoEnd = (int) next;
                break;
            }
            if (size.unknown || id == 0x1F43B675L || next <= pos || next > segmentEnd) return null;
            pos = (int) next;
        }
        if (infoStart < 0) return null;
        long timecodeScale = 1_000_000L;
        double durationUnits = Double.NaN;
        pos = infoStart;
        while (pos + 1 < infoEnd) {
            int idWidth = ebmlWidth(data[pos] & 0xFF);
            if (idWidth == 0 || pos + idWidth >= infoEnd) return null;
            long id = ebmlId(data, pos, idWidth);
            if (id == 0x2AD7B1L) {
                EbmlSize size = ebmlSize(data, pos + idWidth);
                if (size == null || size.unknown || size.value < 1 || size.value > 8) return null;
                int payload = pos + idWidth + size.width;
                if (payload + size.value > infoEnd) return null;
                timecodeScale = readUnsigned(data, payload, (int) size.value);
                pos = payload + (int) size.value;
            } else if (id == 0x4489L) {
                EbmlSize size = ebmlSize(data, pos + idWidth);
                if (size == null || size.unknown || (size.value != 4 && size.value != 8)) return null;
                int payload = pos + idWidth + size.width;
                if (payload + size.value > infoEnd) return null;
                long bits = readUnsigned(data, payload, (int) size.value);
                durationUnits = size.value == 4 ? Float.intBitsToFloat((int) bits) : Double.longBitsToDouble(bits);
                pos = payload + (int) size.value;
            } else {
                EbmlSize size = ebmlSize(data, pos + idWidth);
                if (size == null || size.unknown) return null;
                long next = (long) pos + idWidth + size.width + size.value;
                if (next > infoEnd || next <= pos) return null;
                pos = (int) next;
            }
        }
        if (Double.isNaN(durationUnits) || timecodeScale <= 0) return null;
        return durationUnits * timecodeScale / 1_000_000_000.0;
    }

    private static Mp4Box readMp4Box(byte[] data, int pos, int limit) {
        if (pos + 8 > limit) return null;
        long size = ((data[pos] & 0xFFL) << 24) | ((data[pos + 1] & 0xFFL) << 16)
                | ((data[pos + 2] & 0xFFL) << 8) | (data[pos + 3] & 0xFFL);
        int header = 8;
        if (size == 1) {
            if (pos + 16 > limit) return null;
            size = readUnsigned(data, pos + 8, 8);
            header = 16;
        } else if (size == 0) {
            size = limit - pos;
        }
        if (size < header || size > Integer.MAX_VALUE || pos + size > limit) return null;
        String type = new String(data, pos + 4, 4, java.nio.charset.StandardCharsets.US_ASCII);
        return new Mp4Box(type, pos + header, (int) (pos + size), (int) (pos + size));
    }

    private static double mp4MovieHeaderSeconds(byte[] data, Mp4Box box) {
        int p = box.payload;
        if (p + 20 > box.end) return 0;
        int version = data[p] & 0xFF;
        int timeScaleOffset = version == 1 ? 20 : 12;
        int durationOffset = version == 1 ? 24 : 16;
        if (p + (version == 1 ? 32 : 20) > box.end) return 0;
        long scale = readUnsigned(data, p + timeScaleOffset, 4);
        long duration = version == 1 ? readUnsigned(data, p + durationOffset, 8)
                : readUnsigned(data, p + durationOffset, 4);
        if (scale <= 0 || duration <= 0 || (version == 0 && duration == 0xFFFFFFFFL)) return 0;
        return (double) duration / scale;
    }

    private static double mp4MediaHeaderSeconds(byte[] data, Mp4Box box) {
        int p = box.payload;
        if (p + 20 > box.end) return 0;
        int version = data[p] & 0xFF;
        int timeScaleOffset = version == 1 ? 20 : 12;
        int durationOffset = version == 1 ? 24 : 16;
        if (p + (version == 1 ? 32 : 20) > box.end) return 0;
        long scale = readUnsigned(data, p + timeScaleOffset, 4);
        long duration = version == 1 ? readUnsigned(data, p + durationOffset, 8)
                : readUnsigned(data, p + durationOffset, 4);
        if (scale <= 0 || duration <= 0 || (version == 0 && duration == 0xFFFFFFFFL)) return 0;
        return (double) duration / scale;
    }

    private static double mp4FragmentDurationUnits(byte[] data, Mp4Box box) {
        int p = box.payload;
        if (p + 8 > box.end) return 0;
        int version = data[p] & 0xFF;
        if (version == 1) return p + 16 <= box.end ? readUnsigned(data, p + 4, 8) : 0;
        return p + 8 <= box.end ? readUnsigned(data, p + 4, 4) : 0;
    }

    private static double findMdhdSeconds(byte[] data, int start, int end) {
        int pos = start;
        while (pos + 8 <= end) {
            Mp4Box box = readMp4Box(data, pos, end);
            if (box == null) return 0;
            if (box.type.equals("mdhd")) return mp4MediaHeaderSeconds(data, box);
            pos = box.next;
        }
        return 0;
    }

    /** Reads moov > mvhd/mdhd and fragmented mehd durations, converting each to seconds. */
    private static Double mp4DurationSeconds(byte[] data) {
        int len = data.length, pos = 0;
        Mp4Box moov = null;
        while (pos + 8 <= len) {
            Mp4Box box = readMp4Box(data, pos, len);
            if (box == null) return null;
            if (box.type.equals("moov")) { moov = box; break; }
            pos = box.next;
        }
        if (moov == null) return null;
        double maxSeconds = 0;
        double movieScale = 0;
        double fragmentUnits = 0;
        int p = moov.payload;
        while (p + 8 <= moov.end) {
            Mp4Box box = readMp4Box(data, p, moov.end);
            if (box == null) return null;
            if (box.type.equals("mvhd")) {
                int payload = box.payload;
                if (payload + 4 <= box.end) {
                    int version = data[payload] & 0xFF;
                    int timeScaleOffset = version == 1 ? 20 : 12;
                    if (payload + (version == 1 ? 32 : 20) <= box.end) {
                        movieScale = readUnsigned(data, payload + timeScaleOffset, 4);
                        maxSeconds = Math.max(maxSeconds, mp4MovieHeaderSeconds(data, box));
                    }
                }
            } else if (box.type.equals("trak")) {
                int q = box.payload;
                while (q + 8 <= box.end) {
                    Mp4Box child = readMp4Box(data, q, box.end);
                    if (child == null) return null;
                    if (child.type.equals("mdia")) {
                        maxSeconds = Math.max(maxSeconds, findMdhdSeconds(data, child.payload, child.end));
                    }
                    q = child.next;
                }
            } else if (box.type.equals("mvex")) {
                int q = box.payload;
                while (q + 8 <= box.end) {
                    Mp4Box child = readMp4Box(data, q, box.end);
                    if (child == null) return null;
                    if (child.type.equals("mehd")) fragmentUnits = Math.max(fragmentUnits, mp4FragmentDurationUnits(data, child));
                    q = child.next;
                }
            }
            p = box.next;
        }
        if (fragmentUnits > 0 && movieScale > 0) maxSeconds = Math.max(maxSeconds, fragmentUnits / movieScale);
        return maxSeconds > 0 ? maxSeconds : null;
    }

    private static BusinessException error(ErrorCode code, String message) { return new BusinessException(code, message); }
}
