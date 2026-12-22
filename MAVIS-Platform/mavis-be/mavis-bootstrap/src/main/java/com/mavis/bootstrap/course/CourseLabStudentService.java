package com.mavis.bootstrap.course;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ArrayNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.mavis.analyzer.runtime.dto.RuntimeSessionCreateRequest;
import com.mavis.analyzer.runtime.dto.RuntimeSessionResponseDTO;
import com.mavis.analyzer.runtime.service.RuntimePlanningService;
import com.mavis.analyzer.runtime.service.RuntimeSessionService;
import com.mavis.analyzer.runtime.service.RuntimeStudioService;
import com.mavis.analyzer.runtime.util.SecretRedactor;
import com.mavis.common.entity.Assignment;
import com.mavis.common.entity.DiagramVersion;
import com.mavis.common.entity.EvaluationFinding;
import com.mavis.common.entity.EvaluationRun;
import com.mavis.common.entity.Evidence;
import com.mavis.common.entity.ModelElement;
import com.mavis.common.entity.ModelRelationship;
import com.mavis.common.entity.ModelVersion;
import com.mavis.common.entity.Project;
import com.mavis.common.entity.RuntimeConfiguration;
import com.mavis.common.entity.RuntimeSession;
import com.mavis.common.entity.SourceSnapshot;
import com.mavis.common.entity.User;
import com.mavis.common.exception.BusinessException;
import com.mavis.common.exception.ErrorCode;
import com.mavis.common.repository.AssignmentRepository;
import com.mavis.common.repository.DiagramVersionRepository;
import com.mavis.common.repository.EvaluationFindingRepository;
import com.mavis.common.repository.EvaluationRunRepository;
import com.mavis.common.repository.EvidenceRepository;
import com.mavis.common.repository.ModelElementRepository;
import com.mavis.common.repository.ModelRelationshipRepository;
import com.mavis.common.repository.ModelVersionRepository;
import com.mavis.common.repository.ProjectRepository;
import com.mavis.common.repository.RuntimeConfigurationRepository;
import com.mavis.common.repository.RuntimeSessionRepository;
import com.mavis.common.repository.SourceSnapshotRepository;
import com.mavis.common.security.AccessPolicyService;
import com.mavis.common.security.CourseLabPolicy;
import com.mavis.common.utils.MermaidDslGenerator;
import com.mavis.platform.assignment.dto.AssignmentResponseDTO;
import com.mavis.platform.assignment.service.AssignmentService;
import com.mavis.platform.submission.dto.SubmissionResponseDTO;
import com.mavis.platform.submission.service.SubmissionService;
import com.mavis.platform.submission.service.impl.SubmissionReviewService;
import com.mavis.platform.workspace.curriculum.JavaCourseraCatalog;
import com.mavis.platform.workspace.service.CourseQuizService;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.jdbc.core.JdbcTemplate;

import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.OffsetDateTime;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.UUID;

@Service
@Transactional
public class CourseLabStudentService {
    private static final Set<String> ACTIVE_SESSION_STATUSES = Set.of("QUEUED", "ALLOCATED", "RUNNING", "READY_FOR_DISPATCH", "CANCELLING");

    private final AccessPolicyService access;
    private final CourseLabPolicy courseLabs;
    private final AssignmentRepository assignments;
    private final ProjectRepository projects;
    private final SourceSnapshotRepository snapshots;
    private final ModelVersionRepository models;
    private final ModelElementRepository elements;
    private final ModelRelationshipRepository relationships;
    private final DiagramVersionRepository diagrams;
    private final EvidenceRepository evidences;
    private final EvaluationRunRepository evaluations;
    private final EvaluationFindingRepository evaluationFindings;
    private final RuntimeConfigurationRepository runtimeConfigurations;
    private final RuntimeSessionRepository runtimeSessions;
    @org.springframework.beans.factory.annotation.Autowired(required = false)
    private com.mavis.analyzer.runtime.service.impl.RuntimeQueueCoordinator runtimeQueueCoordinator;
    private final RuntimeSessionService runtimeSessionService;
    private final RuntimePlanningService runtimePlanningService;
    private final RuntimeStudioService runtimeStudioService;
    private final AssignmentService assignmentService;
    private final CourseQuizService courseQuizService;
    private final SubmissionService submissionService;
    private final SubmissionReviewService submissionReviewService;
    private final com.mavis.common.repository.LabStudioExerciseRepository labStudioExercises;
    private final ObjectMapper json;
    private final JdbcTemplate jdbc;

    @org.springframework.beans.factory.annotation.Value("${mavis.runtime.max-active-studio-sessions:0}")
    private int maxActiveStudioSessions = 0;

    @org.springframework.beans.factory.annotation.Value("${mavis.runtime.max-queued-studio-sessions:0}")
    private int maxQueuedStudioSessions = 0;

    @org.springframework.beans.factory.annotation.Value("${mavis.runtime.user-start-cooldown-seconds:15}")
    private long userStartCooldownSeconds = 15;

    // Optional single-transaction template so large 16-service model clones batch in one DB transaction instead of 1,000+ auto-commits.
    @org.springframework.beans.factory.annotation.Autowired(required = false)
    private org.springframework.transaction.support.TransactionTemplate transactionTemplate;

    // Prevents double-click Start from spawning duplicate Studio sessions for the same student and lab.
    private final java.util.concurrent.locks.ReentrantLock[] startSessionLocks =
            java.util.stream.IntStream.range(0, 64)
                    .mapToObj(i -> new java.util.concurrent.locks.ReentrantLock())
                    .toArray(java.util.concurrent.locks.ReentrantLock[]::new);

    public CourseLabStudentService(
            AccessPolicyService access,
            CourseLabPolicy courseLabs,
            AssignmentRepository assignments,
            ProjectRepository projects,
            SourceSnapshotRepository snapshots,
            ModelVersionRepository models,
            ModelElementRepository elements,
            ModelRelationshipRepository relationships,
            DiagramVersionRepository diagrams,
            EvidenceRepository evidences,
            EvaluationRunRepository evaluations,
            EvaluationFindingRepository evaluationFindings,
            RuntimeConfigurationRepository runtimeConfigurations,
            RuntimeSessionRepository runtimeSessions,
            RuntimeSessionService runtimeSessionService,
            RuntimePlanningService runtimePlanningService,
            RuntimeStudioService runtimeStudioService,
            AssignmentService assignmentService,
            CourseQuizService courseQuizService,
            SubmissionService submissionService,
            SubmissionReviewService submissionReviewService,
            com.mavis.common.repository.LabStudioExerciseRepository labStudioExercises,
            ObjectMapper json,
            JdbcTemplate jdbc) {
        this.access = access;
        this.courseLabs = courseLabs;
        this.assignments = assignments;
        this.projects = projects;
        this.snapshots = snapshots;
        this.models = models;
        this.elements = elements;
        this.relationships = relationships;
        this.diagrams = diagrams;
        this.evidences = evidences;
        this.evaluations = evaluations;
        this.evaluationFindings = evaluationFindings;
        this.runtimeConfigurations = runtimeConfigurations;
        this.runtimeSessions = runtimeSessions;
        this.runtimeSessionService = runtimeSessionService;
        this.runtimePlanningService = runtimePlanningService;
        this.runtimeStudioService = runtimeStudioService;
        this.assignmentService = assignmentService;
        this.courseQuizService = courseQuizService;
        this.submissionService = submissionService;
        this.submissionReviewService = submissionReviewService;
        this.labStudioExercises = labStudioExercises;
        this.json = json;
        this.jdbc = jdbc;
    }

    public record ReferenceDiagramView(
            UUID id,
            String notation,
            String level,
            JsonNode layoutJson,
            String mermaidDsl) {}

    public record ReferenceElementView(
            UUID id,
            String elementType,
            String name,
            String scope,
            String languageStack,
            UUID parentElementId,
            String status,
            JsonNode properties) {}

    public record ReferenceRelationshipView(
            UUID id,
            UUID sourceElementId,
            String sourceName,
            UUID targetElementId,
            String targetName,
            String relationType,
            String originLayer,
            JsonNode properties) {}

    public record ReferenceEvidenceView(
            UUID id,
            UUID elementId,
            UUID relationshipId,
            String locator,
            String sourceType,
            String excerpt,
            String adapterVersion) {}

    public record ReferenceFindingView(
            UUID id,
            String ruleId,
            String severity,
            String status,
            String message) {}

    public record ReferenceEvaluationView(
            UUID id,
            String ruleSetVersion,
            JsonNode summaryMetrics,
            List<ReferenceFindingView> findings) {}

    public record ReferenceArchitectureView(
            UUID projectId,
            String projectName,
            String systemName,
            UUID snapshotId,
            UUID modelVersionId,
            Integer revision,
            List<ReferenceDiagramView> diagrams,
            List<ReferenceElementView> elements,
            List<ReferenceRelationshipView> relationships,
            List<ReferenceEvidenceView> evidences,
            ReferenceEvaluationView evaluation) {}

    public record BootstrapStudioView(RuntimeSessionResponseDTO session, JsonNode studio) {}

    public record StudentLabContextView(
            AssignmentResponseDTO assignment,
            ReferenceArchitectureView referenceArchitecture,
            CourseQuizService.Quiz quiz,
            List<RuntimeSessionResponseDTO> studioSessions,
            SubmissionResponseDTO latestSubmission,
            SubmissionReviewService.View latestReview,
            JsonNode studioExercise) {}

    @Transactional(readOnly = true)
    public StudentLabContextView studentContext(UUID workspaceId, UUID assignmentId) {
        User actor = access.requireCurrentActiveUser();
        access.requireWorkspaceMember(workspaceId);
        Assignment lab = requireLab(workspaceId, assignmentId);
        if (CourseLabPolicy.isStudent(actor)) {
            courseLabs.requireReadable(lab, actor);
        }

        AssignmentResponseDTO assignmentView = assignmentService.getAssignmentById(assignmentId);
        ReferenceArchitectureView referenceArchitecture = buildReferenceArchitecture(lab.getReferenceModel());

        CourseQuizService.Quiz quiz = null;
        if (lab.getLabOrder() != null) {
            quiz = courseQuizService.getIfPublished(workspaceId, assignmentId);
        }

        List<RuntimeSessionResponseDTO> studioSessions = listStudioSessions(workspaceId, assignmentId);
        SubmissionResponseDTO latestSubmission = submissionService.getMySubmissions(workspaceId).stream()
                .filter(s -> assignmentId.equals(s.getAssignmentId()))
                .findFirst()
                .orElse(null);
        SubmissionReviewService.View latestReview = latestSubmission == null
                ? null
                : submissionReviewService.get(latestSubmission.getId());

        JsonNode studioExerciseView = lab.getStudioExerciseSnapshot();
        if (!CourseLabPolicy.isStudent(actor)) {
            var liveEx = labStudioExercises.findByAssignmentId(lab.getId()).orElse(null);
            if (liveEx != null) {
                studioExerciseView = exerciseToNode(liveEx);
            }
        } else {
            studioExerciseView = redactStudioExerciseForStudent(studioExerciseView);
        }

        return new StudentLabContextView(
                assignmentView,
                referenceArchitecture,
                quiz,
                studioSessions,
                latestSubmission,
                latestReview,
                studioExerciseView);
    }

    @Transactional(readOnly = true)
    public List<RuntimeSessionResponseDTO> listStudioSessions(UUID workspaceId, UUID assignmentId) {
        User actor = access.requireCurrentActiveUser();
        access.requireWorkspaceMember(workspaceId);
        Assignment lab = requireLab(workspaceId, assignmentId);
        if (CourseLabPolicy.isStudent(actor)) {
            courseLabs.requireReadable(lab, actor);
        }

        // Student session lists only need summary fields. Loading the full RuntimeSession entity also
        // pulls runner_receipt_json (up to ~12 MB per session), studio_control and recovery_result_json.
        // Those JSON columns are not part of the student list response and used to hold one DB
        // connection for >10s (Hikari "apparent connection leak" warnings). Keep the original entity
        // path as a compatibility fallback for callers/tests that stub the JPA repositories.
        List<RuntimeSessionResponseDTO> summaries = listStudioSessionSummaries(workspaceId, assignmentId, actor.getId());
        if (summaries != null && !summaries.isEmpty()) {
            return summaries;
        }

        Map<UUID, RuntimeSession> merged = new LinkedHashMap<>();
        for (RuntimeSession s : runtimeSessions.findByAssignmentIdAndTriggeredBy_IdOrderByCreatedAtDesc(assignmentId, actor.getId())) {
            merged.put(s.getId(), s);
        }
        for (RuntimeSession s : runtimeSessions.findByProject_Workspace_IdAndTriggeredBy_IdOrderByCreatedAtDesc(workspaceId, actor.getId())) {
            UUID directLab = s.getAssignment() == null ? null : s.getAssignment().getId();
            UUID projectLab = s.getProject() != null && s.getProject().getAssignment() != null
                    ? s.getProject().getAssignment().getId() : null;
            if (assignmentId.equals(directLab) || assignmentId.equals(projectLab)) {
                merged.putIfAbsent(s.getId(), s);
            }
        }
        boolean studentViewer = CourseLabPolicy.isStudent(actor);
        return merged.values().stream()
                .sorted(Comparator.comparing(RuntimeSession::getCreatedAt, Comparator.nullsLast(Comparator.reverseOrder())))
                .map(RuntimeSessionResponseDTO::fromEntity)
                .map(dto -> studentViewer ? RuntimeSessionResponseDTO.redactForStudent(dto) : dto)
                .toList();
    }

    private List<RuntimeSessionResponseDTO> listStudioSessionSummaries(UUID workspaceId, UUID assignmentId, UUID actorId) {
        if (actorId == null) return List.of();
        String sql = """
                SELECT rs.id, rs.project_id, rs.source_snapshot_id, rs.assignment_id,
                       a.title AS lab_title, rs.triggered_by, u.full_name AS triggered_by_name,
                       rs.profile_name, rs.scenario_name, rs.scenario_config::text AS scenario_config_json,
                       rs.scenario_status, rs.execution_status, rs.evidence_status, rs.cleanup_status,
                       rs.trace_quality, rs.mapping_status, rs.trace_status, rs.publication_gate_status,
                       rs.trace_storage_path, rs.model_version_id, rs.enriched_model_version_id,
                       rs.profile_version_id, rs.run_configuration_version_id, rs.scenario_version_id,
                       rs.resource_project, rs.sandbox_enforcement_confirmed,
                       rs.started_at, rs.completed_at, rs.cancel_requested_at, rs.created_at,
                       rs.receipt_digest,
                       CASE WHEN rs.runner_receipt_json IS NULL THEN NULL
                            WHEN jsonb_typeof(rs.runner_receipt_json #> '{outcome,trace,spans}') = 'array'
                            THEN jsonb_array_length(rs.runner_receipt_json #> '{outcome,trace,spans}') END AS captured_span_count,
                       COALESCE(lower(rs.studio_control ->> 'simulatedSandbox') = 'true', false) AS simulated_sandbox,
                       rs.runner_receipt_json IS NOT NULL AS has_receipt,
                       rs.recovery_result_json::text AS recovery_result_json,
                       rs.runner_receipt_json #> '{outcome,diagnostics}' AS outcome_diagnostics,
                       rs.runner_receipt_json -> 'outcome' -> 'scenario' AS outcome_scenario,
                       rs.runner_receipt_json #> '{outcome,trace,warnings}' AS trace_warnings,
                       rs.runner_receipt_json -> 'infrastructureActions' AS infrastructure_actions,
                       rs.studio_control -> 'actions' AS studio_actions
                FROM runtime_sessions rs
                LEFT JOIN projects p ON p.id = rs.project_id
                LEFT JOIN assignments a ON a.id = rs.assignment_id
                LEFT JOIN users u ON u.id = rs.triggered_by
                WHERE rs.triggered_by = ?
                  AND (rs.assignment_id = ? OR (p.workspace_id = ? AND p.assignment_id = ?))
                ORDER BY rs.created_at DESC NULLS LAST, rs.id
                """;
        return jdbc.query(sql, this::mapStudioSessionSummary, actorId, assignmentId, workspaceId, assignmentId);
    }

    private RuntimeSessionResponseDTO mapStudioSessionSummary(ResultSet rs, int rowNum) throws SQLException {
        String traceStatus = rs.getString("trace_status");
        String traceQuality = rs.getString("trace_quality");
        JsonNode scenarioConfig = readSummaryJson(rs.getString("scenario_config_json"));
        JsonNode recovery = readSummaryJson(rs.getString("recovery_result_json"));
        JsonNode outcomeDiagnostics = readSummaryJson(rs.getString("outcome_diagnostics"));
        JsonNode outcomeScenario = readSummaryJson(rs.getString("outcome_scenario"));
        JsonNode warnings = readSummaryJson(rs.getString("trace_warnings"));
        JsonNode actualActions = readSummaryJson(rs.getString("infrastructure_actions"));
        JsonNode studioActions = readSummaryJson(rs.getString("studio_actions"));
        Object spanObj = rs.getObject("captured_span_count");
        Integer capturedSpanCount = spanObj == null ? null : ((Number) spanObj).intValue();
        Boolean sandboxConfirmed = rs.getObject("sandbox_enforcement_confirmed", Boolean.class);

        List<String> diagnostics = new ArrayList<>();
        String failureReason = null;
        if (recovery != null && recovery.isObject()) {
            String code = summaryText(recovery, "code");
            String reason = summaryFirstNonBlank(summaryText(recovery, "reason"), summaryText(recovery, "message"));
            if (reason != null) failureReason = reason;
            if (code != null) addSummaryDiagnostic(diagnostics, code);
            JsonNode recDiags = recovery.path("diagnostics");
            if (recDiags.isArray()) {
                for (JsonNode d : recDiags) addSummaryDiagnostic(diagnostics, d.asText(""));
            }
        }
        if (outcomeDiagnostics != null && outcomeDiagnostics.isArray()) {
            for (JsonNode d : outcomeDiagnostics) addSummaryDiagnostic(diagnostics, d.asText(""));
        }
        boolean traceComplete = "COMPLETE".equalsIgnoreCase(traceStatus);
        if (warnings != null && warnings.isArray()) {
            for (JsonNode w : warnings) {
                String warn = w.asText("").trim();
                if (warn.isEmpty() || "ATTRIBUTES_EVENTS_AND_SPAN_NAMES_OMITTED_FOR_REDACTION".equalsIgnoreCase(warn)) continue;
                if (traceComplete && ("MISSING_PARENT_SPAN".equalsIgnoreCase(warn) || "UNMAPPED_SERVICE".equalsIgnoreCase(warn))) continue;
                addSummaryDiagnostic(diagnostics, warn);
            }
        }

        String executionStatus = rs.getString("execution_status");
        String scenarioStatus = rs.getString("scenario_status");
        // Keep the list DTO failureReason identical to the full session DTO: derive the first failed
        // scenario step from the small pinned + outcome step slices before falling back to status.
        if (failureReason == null) {
            failureReason = deriveStepFailureReason(scenarioConfig, outcomeScenario);
        }
        if (failureReason == null) {
            String exec = executionStatus == null ? "" : executionStatus.toUpperCase(Locale.ROOT);
            String scen = scenarioStatus == null ? "" : scenarioStatus.toUpperCase(Locale.ROOT);
            if ("CANCELLED".equals(exec) || "CANCELLED".equals(scen)) {
                failureReason = "Runtime session was cancelled before completion.";
            } else if ("TIMED_OUT".equals(exec) || "TIMEOUT".equals(exec) || "TIMEOUT".equals(scen)) {
                failureReason = !diagnostics.isEmpty()
                        ? "Runtime session timed out (" + diagnostics.get(0) + ")."
                        : "Runtime session exceeded the execution deadline.";
            } else if ("FAILED".equals(exec) || "FAILED".equals(scen)) {
                failureReason = !diagnostics.isEmpty()
                        ? humanizeSummaryDiagnostic(diagnostics.get(0))
                        : "Runtime execution failed before scenario verification completed.";
            }
        }
        boolean studioVerified = hasVerifiedStudioEvidenceSummary(
                scenarioConfig, studioActions, actualActions, rs.getBoolean("has_receipt"),
                rs.getString("receipt_digest"), traceQuality, rs.getBoolean("simulated_sandbox"),
                executionStatus, scenarioStatus, rs.getString("evidence_status"), rs.getString("cleanup_status"),
                traceStatus, sandboxConfirmed, capturedSpanCount);

        return RuntimeSessionResponseDTO.builder()
                .id(rs.getObject("id", UUID.class))
                .projectId(rs.getObject("project_id", UUID.class))
                .sourceSnapshotId(rs.getObject("source_snapshot_id", UUID.class))
                .assignmentId(rs.getObject("assignment_id", UUID.class))
                .labTitle(rs.getString("lab_title"))
                .triggeredById(rs.getObject("triggered_by", UUID.class))
                .triggeredByName(rs.getString("triggered_by_name"))
                .profileName(rs.getString("profile_name"))
                .scenarioName(rs.getString("scenario_name"))
                .scenarioStatus(scenarioStatus)
                .executionStatus(executionStatus)
                .evidenceStatus(rs.getString("evidence_status"))
                .cleanupStatus(rs.getString("cleanup_status"))
                .traceQuality(traceQuality)
                .mappingStatus(rs.getString("mapping_status"))
                .traceStatus(traceStatus)
                .publicationGateStatus(rs.getString("publication_gate_status"))
                .traceStoragePath(rs.getString("trace_storage_path"))
                .modelVersionId(rs.getObject("model_version_id", UUID.class))
                .enrichedModelVersionId(rs.getObject("enriched_model_version_id", UUID.class))
                .profileVersionId(rs.getString("profile_version_id"))
                .runConfigurationVersionId(rs.getString("run_configuration_version_id"))
                .scenarioVersionId(rs.getString("scenario_version_id"))
                .resourceProject(rs.getString("resource_project"))
                .sandboxEnforcementConfirmed(sandboxConfirmed)
                .failureReason(failureReason)
                .diagnostics(diagnostics)
                .capturedSpanCount(capturedSpanCount)
                .studioVerified(studioVerified)
                .cancelRequestedAt(rs.getObject("cancel_requested_at", OffsetDateTime.class))
                .startedAt(rs.getObject("started_at", OffsetDateTime.class))
                .completedAt(rs.getObject("completed_at", OffsetDateTime.class))
                .createdAt(rs.getObject("created_at", OffsetDateTime.class))
                .build();
    }

    private static boolean hasVerifiedStudioEvidenceSummary(JsonNode scenarioConfig, JsonNode studioActions,
            JsonNode actualActions, boolean hasReceipt, String receiptDigest, String traceQuality,
            boolean simulatedSandbox, String executionStatus, String scenarioStatus, String evidenceStatus,
            String cleanupStatus, String traceStatus, Boolean sandboxConfirmed, Integer spanCount) {
        if (simulatedSandbox || (traceQuality != null && traceQuality.toUpperCase(Locale.ROOT).startsWith("SIMULATED"))) return false;
        boolean interactive = scenarioConfig != null && scenarioConfig.path("interactiveStudio").asBoolean(false);
        boolean scenarioAcceptable = "PASSED".equalsIgnoreCase(scenarioStatus)
                || (interactive && "FAILED".equalsIgnoreCase(scenarioStatus));
        if (scenarioConfig == null || !hasReceipt || receiptDigest == null || receiptDigest.isBlank()
                || !"COMPLETED".equalsIgnoreCase(executionStatus) || !scenarioAcceptable
                || !"AVAILABLE".equalsIgnoreCase(evidenceStatus) || !"CONFIRMED".equalsIgnoreCase(cleanupStatus)
                || !Boolean.TRUE.equals(sandboxConfirmed)
                || !("COMPLETE".equalsIgnoreCase(traceStatus) || "PARTIAL".equalsIgnoreCase(traceStatus))) return false;
        if (spanCount == null || spanCount <= 0 || actualActions == null || !actualActions.isArray()) return false;
        JsonNode planned = interactive ? studioActions : scenarioConfig.path("infrastructureActions");
        if (planned == null || !planned.isArray()) return false;
        for (JsonNode action : actualActions) {
            if (!action.path("confirmed").asBoolean(false)) continue;
            String type = action.path("action").asText();
            String service = action.path("service").asText();
            int before = action.path("replicasBefore").asInt(-1);
            int after = action.path("replicasAfter").asInt(-1);
            if (service.isBlank() || before < 0 || before > 8 || after < 0 || after > 8
                    || !action.path("metricsBefore").isObject() || !action.path("metricsAfter").isObject()) continue;
            boolean changed = switch (type) {
                case "STOP", "PAUSE" -> before > 0 && after == 0;
                case "START" -> before == 0 && after > 0;
                case "RESUME" -> (before == 0 && after > 0)
                        || (action.path("metricsBefore").path("pausedReplicas").asInt(0) > 0 && after > before);
                case "SCALE" -> before > 0 && after > 0 && before != after;
                case "THROTTLE_CPU" -> {
                    int pct = action.path("metricsAfter").path("cpuPercent").asInt(0);
                    yield before > 0 && after == before && pct >= 10 && pct <= 100;
                }
                case "SET_LOAD" -> {
                    int rps = action.path("metricsAfter").path("targetRps").asInt(0);
                    yield before >= 0 && after == before && rps >= 1 && rps <= 50;
                }
                case "SET_ENV" -> after >= 1 && !action.path("metricsAfter").path("envKey").asText("").isBlank();
                case "SWAP_VERSION" -> {
                    String img = action.path("metricsAfter").path("image").asText("");
                    yield after >= 1 && (img.startsWith("sha256:") || img.contains("@sha256:"));
                }
                default -> false;
            };
            if (!changed) continue;
            for (JsonNode plan : planned) {
                if (type.equals(plan.path("action").asText()) && service.equals(plan.path("service").asText())
                        && (!"SCALE".equals(type) || after == plan.path("replicas").asInt(-1))) return true;
            }
        }
        return false;
    }

    static String deriveStepFailureReason(JsonNode scenarioConfig, JsonNode outcomeScenario) {
        if (outcomeScenario == null || !outcomeScenario.isObject()) return null;
        JsonNode outcomeSteps = outcomeScenario.path("steps");
        if (!outcomeSteps.isArray()) return null;
        Map<String, JsonNode> pinned = new LinkedHashMap<>();
        JsonNode defs = scenarioConfig == null ? null : scenarioConfig.path("scenario").path("steps");
        if (defs != null && defs.isArray()) {
            int defIdx = 1;
            for (JsonNode def : defs) {
                if (def != null && def.isObject()) {
                    String id = summaryFirstNonBlank(summaryText(def, "id"), "step-" + defIdx);
                    pinned.put(id, def);
                }
                defIdx++;
            }
        }
        int idx = 1;
        for (JsonNode out : outcomeSteps) {
            if (out == null || !out.isObject()) continue;
            String id = summaryFirstNonBlank(summaryText(out, "stepId"), summaryText(out, "id"));
            if (id == null) id = "step-" + idx;
            JsonNode def = pinned.get(id);
            String rawStatus = summaryText(out, "status");
            String stepStatus = rawStatus == null ? "" : rawStatus.trim().toUpperCase(Locale.ROOT);
            if ("TIMEDOUT".equals(stepStatus) || "TIMEOUT".equals(stepStatus)) stepStatus = "TIMED_OUT";
            String failure = null;
            if ("FAILED".equals(stepStatus)) {
                Integer statusCode = out.hasNonNull("statusCode") && out.get("statusCode").isInt()
                        ? out.get("statusCode").asInt() : null;
                boolean allowClientError = def != null && def.path("allowClientError").asBoolean(false);
                Integer expectedStatus = def != null && def.path("expectedStatus").isInt()
                        ? def.get("expectedStatus").asInt() : null;
                if (statusCode != null) {
                    failure = allowClientError
                            ? "HTTP " + statusCode + " (expected 2xx-4xx)"
                            : "HTTP " + statusCode + (expectedStatus != null ? " (expected " + expectedStatus + ")" : "");
                } else {
                    failure = "Request failed before receiving an HTTP response";
                }
            } else if ("TIMED_OUT".equals(stepStatus)) {
                failure = "HTTP step timed out before response completed";
            }
            if (failure != null) {
                String method = def != null ? summaryText(def, "method") : null;
                String rawPath = def != null ? summaryText(def, "path") : null;
                String path = rawPath != null ? SecretRedactor.redactString(rawPath) : null;
                String service = def != null ? summaryText(def, "service") : null;
                String label = (method != null ? method + " " : "")
                        + (path != null ? path : (service != null ? service : id));
                return "Step " + id + " (" + label + "): " + failure;
            }
            idx++;
        }
        return null;
    }

    private static String humanizeSummaryDiagnostic(String code) {
        if (code == null || code.isBlank()) return "Runtime execution failed.";
        String upper = code.toUpperCase(Locale.ROOT);
        if (upper.startsWith("LOCAL_IMAGE_MISSING_") || upper.contains("IMAGE_NOT_FOUND")) {
            return "Required Docker image is missing on the Runner host (" + code + "). Click Sync Docker to rebuild.";
        }
        if (upper.contains("OUT_OF_MEMORY")) {
            return "A sandbox container ran out of memory during startup (" + code + ").";
        }
        if (upper.startsWith("CONTAINER_EXITED_") || upper.contains("CONTAINER_EXITED")) {
            return "A sandbox container exited unexpectedly during startup (" + code + "). Inspect container logs below.";
        }
        if (upper.startsWith("CONTAINER_UNHEALTHY_") || upper.contains("CONTAINER_UNHEALTHY")) {
            return "A sandbox container failed its Docker health check (" + code + "). Inspect container logs below.";
        }
        if (upper.contains("WAITUNTILREADY") || upper.contains("READINESS")) {
            return "Container readiness probe did not become healthy before timeout (" + code + ").";
        }
        if (upper.startsWith("INSTRUMENTATION_")) {
            return "OpenTelemetry instrumentation bundle is unavailable or mismatched on the Runner host (" + code + ").";
        }
        if (upper.contains("OCI_RUNTIME_UNAVAILABLE")) {
            return "Configured kernel sandbox runtime (gVisor/runsc) is not installed on the Runner host (" + code + ").";
        }
        if (upper.contains("RUNNER_DISPATCH_TIMEOUT")) {
            return "No Runner worker picked up the session before the dispatch timeout (" + code + ").";
        }
        if (upper.contains("PREPAREANDSTART") || upper.contains("COMPOSE") || upper.startsWith("DOCKER_UP_")) {
            return "Sandbox container startup failed (" + code + ").";
        }
        if (upper.contains("RUNNER_UNAVAILABLE")) {
            return "Runtime runner is unavailable on the host (" + code + ").";
        }
        return code;
    }

    private static String summaryText(JsonNode node, String field) {
        if (node == null || !node.hasNonNull(field)) return null;
        String text = node.get(field).asText("").trim();
        return text.isEmpty() ? null : text;
    }

    private static String summaryFirstNonBlank(String a, String b) {
        return a != null ? a : b;
    }

    private static void addSummaryDiagnostic(List<String> diagnostics, String raw) {
        String value = raw == null ? null : raw.trim();
        if (value != null && !value.isEmpty() && !diagnostics.contains(value)) diagnostics.add(value);
    }

    private JsonNode readSummaryJson(String raw) {
        if (raw == null || raw.isBlank()) return null;
        try {
            return json.readTree(raw);
        } catch (Exception ignored) {
            return null;
        }
    }

    static JsonNode redactStudioExerciseForStudent(JsonNode exercise) {
        if (exercise == null || !exercise.isObject()) {
            return exercise;
        }
        ObjectNode copy = ((ObjectNode) exercise).deepCopy();
        String exerciseType = copy.path("exerciseType").asText("");
        if (exerciseType.isBlank()) {
            exerciseType = copy.path("successCriteria").path("exerciseType").asText("");
        }
        boolean isOutageRecovery = "CIRCUIT_BREAKER".equalsIgnoreCase(exerciseType);
        String predMode = copy.path("successCriteria").path("predictionMode").asText("");
        boolean hasInitialFault = (copy.path("initialState").path("stoppedServices").isArray()
                && !copy.path("initialState").path("stoppedServices").isEmpty())
                || (copy.path("initialState").path("cpuLimits").isObject()
                && !copy.path("initialState").path("cpuLimits").isEmpty());
        boolean hideFaultSetup = isOutageRecovery
                || "CUSTOM".equalsIgnoreCase(exerciseType)
                || "ROOT_CAUSE".equalsIgnoreCase(predMode)
                || hasInitialFault
                || copy.path("successCriteria").path("blindMode").asBoolean(false);
        Set<String> hiddenFaultServices = new LinkedHashSet<>();
        if (hideFaultSetup) {
            JsonNode tca = copy.path("successCriteria").path("targetChangeAction");
            if (tca.isObject()) {
                String svc = tca.path("service").asText("").trim();
                if (!svc.isEmpty()) hiddenFaultServices.add(svc);
            } else if (tca.isTextual()) {
                String targetAction = tca.asText("");
                int colon = targetAction.indexOf(':');
                if (colon >= 0 && colon + 1 < targetAction.length()) {
                    hiddenFaultServices.add(targetAction.substring(colon + 1).trim());
                }
            }
            if (copy.path("initialState").path("stoppedServices").isArray()) {
                for (JsonNode svcNode : copy.path("initialState").path("stoppedServices")) {
                    String svc = svcNode.asText("").trim();
                    if (!svc.isEmpty()) hiddenFaultServices.add(svc);
                }
            }
            if (copy.path("initialState").path("cpuLimits").isObject()) {
                copy.path("initialState").path("cpuLimits").fieldNames().forEachRemaining(name -> {
                    String svc = name == null ? "" : name.trim();
                    if (!svc.isEmpty()) hiddenFaultServices.add(svc);
                });
            }
        }
        if (copy.path("successCriteria").isObject()) {
            ObjectNode sc = (ObjectNode) copy.get("successCriteria");
            sc.remove(List.of("rules", "minImpactF1", "expectedAffectedServices"));
            if (hideFaultSetup) {
                sc.remove(List.of("targetChangeAction", "targetChangeActions", "requiredTraceEdge", "minReplicas"));
            }
        }
        if (copy.path("initialState").isObject()) {
            ObjectNode init = (ObjectNode) copy.get("initialState");
            init.putArray("stoppedServices");
            init.putArray("stoppedControllers");
            init.remove("cpuLimits");
        }
        if (hideFaultSetup && copy.hasNonNull("instructions")) {
            String sanitized = copy.path("instructions").asText("");
            String placeholder = hiddenServicePlaceholder(sanitized, isOutageRecovery);
            for (String svc : hiddenFaultServices) {
                if (svc.isEmpty()) continue;
                String quoted = java.util.regex.Pattern.quote(svc);
                sanitized = sanitized.replaceAll("(?i)\\s*\\(\\s*" + quoted + "\\s*\\)", "");
                sanitized = sanitized.replaceAll("(?i)\\b" + quoted + "\\b", placeholder);
            }
            copy.put("instructions", sanitized);
        }
        return copy;
    }

    /**
     * Placeholder for a hidden fault service must match the language of the authored instruction text. The UI
     * locale can differ from the lecturer's free-form instructions, so keep Vietnamese wording only for Vietnamese
     * instructions and never inject it into English instructions.
     */
    static String hiddenServicePlaceholder(String instructions, boolean isOutageRecovery) {
        if (containsVietnamese(instructions)) {
            return isOutageRecovery ? "service đang dừng" : "service gặp sự cố";
        }
        return "affected service";
    }

    private static boolean containsVietnamese(String text) {
        if (text == null || text.isEmpty()) return false;
        for (int i = 0; i < text.length(); i++) {
            char c = Character.toLowerCase(text.charAt(i));
            if ("ăâđêôơưạảấầẩẫậắằẳẵặẹẻẽếềểễệỉịọỏốồổỗộớờởỡợụủứừửữựỳỵỷỹ".indexOf(c) >= 0) return true;
        }
        return false;
    }

    private record StudioStartPrecheck(
            UUID actorId,
            boolean isStudentActor,
            UUID runtimeProjectId,
            UUID runtimeSnapshotId,
            UUID runtimeModelId,
            JsonNode activeExercise,
            JsonNode refProfile,
            String preparedCompose) {}

    @Transactional(propagation = org.springframework.transaction.annotation.Propagation.NOT_SUPPORTED)
    public RuntimeSessionResponseDTO startLabStudioSession(UUID workspaceId, UUID assignmentId) {
        // Phase 1 (short transaction): load lazy JPA graphs, enforce access/quiz gates, and extract plain values.
        StudioStartPrecheck pre = transactionTemplate != null
                ? transactionTemplate.execute(status -> precheckLabStudioStart(workspaceId, assignmentId))
                : precheckLabStudioStart(workspaceId, assignmentId);
        if (pre == null) {
            throw new BusinessException(ErrorCode.INTERNAL_SERVER_ERROR, "Could not prepare Studio session precheck");
        }

        // Phase 2 (no DB transaction held): verify/build local Docker images before locking & provisioning.
        String preparedCompose = pre.preparedCompose();
        if (!preparedCompose.isBlank() && runtimePlanningService != null) {
            String verifiedCompose = runtimePlanningService.ensureLocalImagesPresent(
                    pre.runtimeProjectId(),
                    pre.runtimeSnapshotId(),
                    preparedCompose);
            if (verifiedCompose != null && !verifiedCompose.isBlank()) {
                preparedCompose = verifiedCompose;
            }
        }
        final String resolvedCompose = preparedCompose;

        // Phase 3 (per-user lock + fresh transaction): re-attach managed JPA entities and provision the session.
        int stripe = Math.floorMod(java.util.Objects.hash(pre.actorId()), startSessionLocks.length);
        var startLock = startSessionLocks[stripe];
        startLock.lock();
        try {
            RuntimeSessionResponseDTO started = transactionTemplate != null
                    ? transactionTemplate.execute(status -> startLabStudioSessionManaged(
                            workspaceId, assignmentId, pre, resolvedCompose))
                    : startLabStudioSessionManaged(workspaceId, assignmentId, pre, resolvedCompose);
            return pre.isStudentActor() ? RuntimeSessionResponseDTO.redactForStudent(started) : started;
        } finally {
            startLock.unlock();
        }
    }

    private StudioStartPrecheck precheckLabStudioStart(UUID workspaceId, UUID assignmentId) {
        User actor = access.requireCurrentActiveUser();
        access.requireWorkspaceMember(workspaceId);
        Assignment lab = requireLab(workspaceId, assignmentId);
        boolean isStudentActor = CourseLabPolicy.isStudent(actor);
        if (isStudentActor) {
            courseLabs.requireOpen(lab, actor);
            requireStandaloneInlineQuizPassed(workspaceId, assignmentId, actor.getId());
            if (!courseLabs.hasPassedCurrentQuiz(lab, actor.getId())) {
                throw new BusinessException(ErrorCode.FORBIDDEN, "RUNTIME_QUIZ_REQUIRED",
                        "Vui lòng vượt qua bài Quiz của Lab trước khi mở phòng thí nghiệm MAVIS Studio Live");
            }
        }
        ModelVersion refModel = lab.getReferenceModel();
        var exercise = labStudioExercises.findByAssignmentId(lab.getId()).orElse(null);
        JsonNode frozenExercise = lab.getStudioExerciseSnapshot();
        boolean isActivePublishedLab = lab.getLabOrder() != null
                && lab.getWorkspace() != null
                && lab.getWorkspace().isCourseMode()
                && "ACTIVE".equalsIgnoreCase(lab.getWorkspace().getStatus());
        JsonNode activeExercise = (isStudentActor || isActivePublishedLab)
                ? (frozenExercise != null ? frozenExercise : exerciseToNode(exercise))
                : (exercise != null ? exerciseToNode(exercise) : frozenExercise);
        UUID runtimeModelId = null;
        if (activeExercise != null && activeExercise.hasNonNull("runtimeModelId")) {
            String rawModelId = activeExercise.path("runtimeModelId").asText("").trim();
            if (!rawModelId.isBlank()) {
                try {
                    runtimeModelId = UUID.fromString(rawModelId);
                } catch (IllegalArgumentException ex) {
                    throw new BusinessException(ErrorCode.BAD_REQUEST, "Invalid studio runtime model ID");
                }
            }
        }
        if (runtimeModelId == null
                && (refModel == null || refModel.getSourceSnapshot() == null || refModel.getProject() == null)) {
            throw new BusinessException(ErrorCode.BAD_REQUEST, "Lab chưa được gắn kiến trúc tham chiếu hợp lệ");
        }
        ModelVersion runtimeModel = refModel;
        if (runtimeModelId != null) {
            runtimeModel = models.findById(runtimeModelId)
                    .orElseThrow(() -> new BusinessException(ErrorCode.BAD_REQUEST,
                            "Studio runtime model not found for this Lab"));
            if (runtimeModel.getProject() == null || runtimeModel.getSourceSnapshot() == null) {
                throw new BusinessException(ErrorCode.BAD_REQUEST,
                        "Studio runtime source has no project or snapshot");
            }
        }
        if (runtimeModel.getProject().getWorkspace() == null
                || !workspaceId.equals(runtimeModel.getProject().getWorkspace().getId())) {
            throw new BusinessException(ErrorCode.FORBIDDEN, "Studio runtime source belongs to another workspace");
        }
        UUID runtimeProjectId = runtimeModel.getProject().getId();
        UUID runtimeSnapshotId = runtimeModel.getSourceSnapshot().getId();
        RuntimeConfiguration refConfiguration = runtimeConfigurations.findById(runtimeProjectId)
                .filter(configuration -> runtimeSnapshotId.equals(configuration.getSourceSnapshotId()))
                .orElse(null);
        JsonNode refProfile = refConfiguration != null && refConfiguration.getProfile() != null
                ? refConfiguration.getProfile().deepCopy()
                : null;
        String preparedCompose = refProfile != null ? refProfile.path("sandboxCompose").asText("") : "";
        return new StudioStartPrecheck(
                actor.getId(),
                isStudentActor,
                runtimeProjectId,
                runtimeSnapshotId,
                runtimeModel.getId(),
                activeExercise != null ? activeExercise.deepCopy() : null,
                refProfile,
                preparedCompose);
    }

    private RuntimeSessionResponseDTO startLabStudioSessionManaged(
            UUID workspaceId,
            UUID assignmentId,
            StudioStartPrecheck pre,
            String resolvedCompose) {
        User actor = access.requireCurrentActiveUser();
        Assignment lab = requireLab(workspaceId, assignmentId);
        var exercise = labStudioExercises.findByAssignmentId(lab.getId()).orElse(null);
        ModelVersion refModel = lab.getReferenceModel();
        ModelVersion runtimeModel = (pre.runtimeModelId() != null
                && (refModel == null || !pre.runtimeModelId().equals(refModel.getId())))
                ? models.findById(pre.runtimeModelId())
                        .orElseThrow(() -> new BusinessException(ErrorCode.BAD_REQUEST,
                                "Studio runtime model not found for this Lab"))
                : refModel;
        return startLabStudioSessionLocked(
                workspaceId, assignmentId, actor, lab, runtimeModel, pre.activeExercise(), exercise,
                pre.isStudentActor(), pre.refProfile(), resolvedCompose);
    }

    private void requireStandaloneInlineQuizPassed(UUID workspaceId, UUID assignmentId, UUID userId) {
        Boolean blocked = jdbc.queryForObject("""
                SELECT EXISTS (
                    SELECT 1
                    FROM course_definitions c
                    JOIN course_versions v
                      ON v.course_id = c.id AND v.version = c.published_version
                    CROSS JOIN LATERAL jsonb_array_elements(v.snapshot -> 'modules') module
                    CROSS JOIN LATERAL jsonb_array_elements(module -> 'items') WITH ORDINALITY AS lab_item(item, ord)
                    WHERE c.workspace_id = ?
                      AND lab_item.item ->> 'assignmentId' = ?
                      AND lab_item.item ->> 'type' IN ('RUNTIME_LAB', 'STATIC_LAB', 'IMPACT_LAB')
                      AND EXISTS (
                          SELECT 1
                          FROM jsonb_array_elements(module -> 'items') WITH ORDINALITY AS quiz_item(quiz, ord)
                          WHERE quiz_item.ord < lab_item.ord
                            AND quiz_item.quiz ->> 'type' = 'QUIZ'
                            AND COALESCE(quiz_item.quiz ->> 'assignmentId', '') = ''
                            AND COALESCE((quiz_item.quiz ->> 'required')::boolean, TRUE)
                            AND NOT EXISTS (
                                SELECT 1 FROM course_inline_quiz_progress progress
                                WHERE progress.user_id = ?
                                  AND progress.workspace_id = ?
                                  AND progress.course_version <= v.version
                                  AND progress.item_id = (quiz_item.quiz ->> 'id')::uuid
                                  AND progress.passed = TRUE
                            )
                      )
                )
                """, Boolean.class, workspaceId, assignmentId.toString(), userId, workspaceId);
        if (Boolean.TRUE.equals(blocked)) {
            BusinessException ex = new BusinessException(ErrorCode.FORBIDDEN, "INLINE_QUIZ_REQUIRED",
                    "Vui lòng vượt qua bài Quiz của chương trước khi mở MAVIS Studio Live");
            try {
                List<String> titles = jdbc.queryForList("""
                        SELECT COALESCE(NULLIF(BTRIM(quiz_item.quiz ->> 'title'), ''), 'Module Quiz')
                        FROM course_definitions c
                        JOIN course_versions v ON v.course_id = c.id AND v.version = c.published_version
                        CROSS JOIN LATERAL jsonb_array_elements(v.snapshot -> 'modules') module
                        CROSS JOIN LATERAL jsonb_array_elements(module -> 'items') WITH ORDINALITY AS lab_item(item, ord)
                        CROSS JOIN LATERAL jsonb_array_elements(module -> 'items') WITH ORDINALITY AS quiz_item(quiz, ord)
                        WHERE c.workspace_id = ?
                          AND lab_item.item ->> 'assignmentId' = ?
                          AND lab_item.item ->> 'type' IN ('RUNTIME_LAB', 'STATIC_LAB', 'IMPACT_LAB')
                          AND quiz_item.ord < lab_item.ord
                          AND quiz_item.quiz ->> 'type' = 'QUIZ'
                          AND COALESCE(quiz_item.quiz ->> 'assignmentId', '') = ''
                          AND COALESCE((quiz_item.quiz ->> 'required')::boolean, TRUE)
                          AND NOT EXISTS (
                              SELECT 1 FROM course_inline_quiz_progress progress
                              WHERE progress.user_id = ?
                                AND progress.workspace_id = ?
                                AND progress.course_version <= v.version
                                AND progress.item_id = (quiz_item.quiz ->> 'id')::uuid
                                AND progress.passed = TRUE
                          )
                        ORDER BY quiz_item.ord ASC
                        LIMIT 1
                        """, String.class, workspaceId, assignmentId.toString(), userId, workspaceId);
                if (!titles.isEmpty() && titles.getFirst() != null && !titles.getFirst().isBlank()) {
                    ex.withDetails(Map.of("requiredQuizTitle", titles.getFirst()));
                }
            } catch (RuntimeException ignored) {
                // Keep generic message if mock JdbcTemplate rejects queryForList.
            }
            throw ex;
        }
    }

    /**
     * Read-only capacity context for Studio Live start rejections. Uses the runtime coordinator when wired;
     * falls back to count-only metadata for unit slices or partial deployments. Contains no user/secret data.
     */
    private Map<String, Object> studioCapacityDetails() {
        if (runtimeQueueCoordinator != null) {
            try {
                return new LinkedHashMap<>(runtimeQueueCoordinator.capacityDetails());
            } catch (RuntimeException ignored) {
                // Fall through to the read-only local fallback; never mask the original capacity error.
            }
        }
        long active = 0L;
        long queued = 0L;
        try {
            active = runtimeSessions.countActiveNonSimulated(ACTIVE_SESSION_STATUSES);
        } catch (RuntimeException ignored) {
        }
        try {
            queued = runtimeSessions.countByExecutionStatusIn(Set.of("QUEUED"));
        } catch (RuntimeException ignored) {
        }
        int maxActive = Math.max(0, maxActiveStudioSessions);
        int maxQueued = Math.max(0, maxQueuedStudioSessions);
        Map<String, Object> details = new LinkedHashMap<>();
        details.put("activeSessions", active);
        details.put("maxActiveSessions", maxActive);
        details.put("availableSlots", maxActive <= 0 ? -1L : Math.max(0L, maxActive - active));
        details.put("queuedSessions", queued);
        details.put("maxQueuedSessions", maxQueued);
        details.put("oldestWaitSeconds", 0L);
        details.put("allocationMode", maxActive <= 0 ? "ELASTIC_UNCAPPED" : "CAPPED");
        details.put("atCapacity", maxActive > 0 && active >= maxActive);
        details.put("queueFull", maxQueued > 0 && queued >= maxQueued);
        return details;
    }

    private RuntimeSessionResponseDTO startLabStudioSessionLocked(
            UUID workspaceId,
            UUID assignmentId,
            User actor,
            Assignment lab,
            ModelVersion runtimeModel,
            JsonNode activeExercise,
            com.mavis.common.entity.LabStudioExercise exercise,
            boolean isStudentActor,
            JsonNode refProfile,
            String preparedCompose) {
        for (RuntimeSessionResponseDTO existing : listStudioSessions(workspaceId, assignmentId)) {
            String exec = existing.getExecutionStatus() == null ? "" : existing.getExecutionStatus().toUpperCase(Locale.ROOT);
            if (ACTIVE_SESSION_STATUSES.contains(exec) && existing.getCancelRequestedAt() == null) {
                return existing;
            }
        }
        // Phase E3: enforce global max 1 active non-simulated session per user across all Labs/projects.
        if (actor.getId() != null) {
            long globalUserActive = runtimeSessions.countActiveNonSimulatedByUser(actor.getId(), ACTIVE_SESSION_STATUSES);
            if (globalUserActive >= 1) {
                Map<String, Object> details = studioCapacityDetails();
                details.put("activeUserSessions", globalUserActive);
                details.put("maxActiveUserSessions", 1);
                String activeSessionId = runtimeSessions.findLatestActiveNonSimulatedSessionIdByUser(actor.getId(), ACTIVE_SESSION_STATUSES);
                if (activeSessionId != null && !activeSessionId.isBlank()) {
                    details.put("activeSessionId", activeSessionId);
                }
                throw new BusinessException(ErrorCode.CONFLICT, "USER_ACTIVE_SESSION_LIMIT",
                        "You already have an active Studio Live session running in another Lab. Stop or finish it before starting a new one.")
                        .withDetails(details);
            }
            if (userStartCooldownSeconds > 0) {
                Long lastCreatedEpochSec = runtimeSessions.findLatestNonSimulatedCreatedEpochSecondsByUser(actor.getId());
                if (lastCreatedEpochSec != null) {
                    long elapsed = java.time.Instant.now().getEpochSecond() - lastCreatedEpochSec;
                    if (elapsed >= 0 && elapsed < userStartCooldownSeconds) {
                        long remaining = userStartCooldownSeconds - elapsed;
                        throw new BusinessException(ErrorCode.CONFLICT, "RUN_COOLDOWN_ACTIVE",
                                "Please wait " + remaining + "s before starting another Studio Live session.")
                                .withDetails(Map.of("retryAfterSeconds", remaining));
                    }
                }
            }
        }
        if (maxQueuedStudioSessions > 0) {
            long queuedSessions = runtimeSessions.countByExecutionStatusIn(Set.of("QUEUED"));
            if (queuedSessions >= maxQueuedStudioSessions) {
                Map<String, Object> details = studioCapacityDetails();
                details.put("queuedSessions", queuedSessions);
                details.put("maxQueuedSessions", maxQueuedStudioSessions);
                throw new BusinessException(ErrorCode.CONFLICT, "STUDIO_QUEUE_FULL",
                        "The Studio Live queue is full (" + queuedSessions
                                + " sessions waiting). Please retry in a few moments.")
                        .withDetails(details);
            }
        }

        StudentWorkspaceBundle working = ensureStudentWorkingProject(lab, actor, runtimeModel);
        JsonNode resolvedTopology = applyExerciseInitialState(activeExercise,
                resolveStudioTopology(lab, runtimeModel, !isStudentActor));
        ObjectNode appsNode = resolveApplicationsNode(runtimeModel, resolvedTopology);
        appsNode.elements().forEachRemaining(app -> {
            if (app instanceof ObjectNode appObj && !appObj.has("allowClientErrorReadiness")) {
                appObj.put("allowClientErrorReadiness", true);
            }
        });
        Map<String, String> serviceMappings = buildServiceMappings(working.model(), appsNode);

        ObjectNode scenarioConfig = json.createObjectNode();
        scenarioConfig.put("interactiveStudio", true);
        ObjectNode profileNode = scenarioConfig.putObject("profile");
        profileNode.set("applications", appsNode);
        if (preparedCompose != null && !preparedCompose.isBlank()) {
            profileNode.put("sandboxCompose", preparedCompose);
        }
        if (refProfile != null && refProfile.isObject()) {
            JsonNode allowedEnvKeys = refProfile.get("allowedEnvKeys");
            if (allowedEnvKeys != null && !allowedEnvKeys.isNull()) {
                profileNode.set("allowedEnvKeys", allowedEnvKeys.deepCopy());
            }
            JsonNode alternateImages = refProfile.get("alternateImages");
            if (alternateImages != null && !alternateImages.isNull()) {
                profileNode.set("alternateImages", alternateImages.deepCopy());
            }
        }
        if (resolvedTopology != null && resolvedTopology.isObject()) {
            profileNode.set("studioTopology", resolvedTopology.deepCopy());
        }
        JsonNode initialStateNode = activeExercise != null
                ? activeExercise.get("initialState")
                : (exercise == null ? null : exercise.getInitialState());
        if (initialStateNode != null && initialStateNode.isObject()) {
            scenarioConfig.set("initialState", initialStateNode.deepCopy());
            int bootRps = initialStateNode.path("initialLoadRps").asInt(0);
            if (bootRps >= 1 && bootRps <= 50) {
                profileNode.put("probeRps", bootRps);
            }
            // Note: initialState.cpuLimits are applied via RuntimeStudioService.poll() using standard THROTTLE_CPU
            // actions so remote Worker VPSs never fail strict UnmappedMemberHandling deserialization.
        }
        ObjectNode scenarioNode = scenarioConfig.putObject("scenario");
        ArrayNode stepsNode = scenarioNode.putArray("steps");
        String primaryService = selectPrimaryService(resolvedTopology, appsNode);
        JsonNode configuredBaseline = activeExercise != null
                ? activeExercise.get("baselineRequests")
                : exercise == null ? null : exercise.getBaselineRequests();
        if (configuredBaseline != null && configuredBaseline.isArray() && !configuredBaseline.isEmpty()) {
            // Map detected GET/HEAD endpoints by path so any non-gateway baseline route hits its real owning service instead of 404ing on api-gateway.
            Map<String, java.util.Set<String>> pathServices = new LinkedHashMap<>();
            if (refProfile != null && refProfile.path("detectedEndpoints").isArray()) {
                for (JsonNode ep : refProfile.path("detectedEndpoints")) {
                    String epPath = ep.path("path").asText("").trim();
                    String epSvc = ep.path("service").asText("").trim();
                    if (!epPath.isBlank() && !epSvc.isBlank() && appsNode != null && appsNode.has(epSvc)) {
                        pathServices.computeIfAbsent(epPath, k -> new java.util.LinkedHashSet<>()).add(epSvc);
                    }
                }
            }
            int index = 0;
            for (JsonNode request : configuredBaseline) {
                if (!request.isObject()) continue;
                String reqPath = request.path("path").asText("/health");
                java.util.Set<String> owners = pathServices.get(reqPath);
                String targetService = (owners != null && !owners.isEmpty() && !owners.contains(primaryService))
                        ? owners.iterator().next()
                        : primaryService;
                stepsNode.addObject()
                        .put("id", "studio-baseline-" + index)
                        .put("service", targetService)
                        .put("method", request.path("method").asText("GET"))
                        .put("path", reqPath)
                        .put("expectedStatus", request.path("expectedStatus").asInt(200));
                index++;
            }
        }
        if (stepsNode.isEmpty()) {
            String persistedDefault = refProfile != null ? refProfile.path("defaultBaselinePath").asText("").trim() : "";
            String defaultPath = persistedDefault.startsWith("/") && persistedDefault.length() <= 200
                    ? persistedDefault
                    : primaryService.toLowerCase(Locale.ROOT).contains("gateway")
                    && appsNode != null && appsNode.has("order-service")
                    ? "/api/gateway/orders"
                    : "/health";
            stepsNode.addObject()
                    .put("id", "studio-smoke")
                    .put("service", primaryService)
                    .put("method", "GET")
                    .put("path", defaultPath)
                    .put("expectedStatus", 200);
        }
        scenarioNode.put("timeoutSeconds", 300);
        scenarioConfig.putArray("infrastructureActions");
        JsonNode criteriaNode = activeExercise != null
                ? activeExercise.get("successCriteria")
                : (exercise == null ? null : exercise.getSuccessCriteria());
        if (criteriaNode != null && criteriaNode.isObject()) {
            scenarioConfig.set("exerciseCriteria", criteriaNode.deepCopy());
        }
        JsonNode allowedActionsNode = activeExercise != null
                ? activeExercise.get("allowedActions")
                : (exercise == null ? null : exercise.getAllowedActions());
        if (allowedActionsNode != null && allowedActionsNode.isArray()) {
            scenarioConfig.set("allowedActions", allowedActionsNode.deepCopy());
        }

        // Re-hydrate relocated Compose secrets (e.g. sandbox-postgres POSTGRES_PASSWORD) and sealed project inputs.
        Map<String, String> protectedEnvironment = Map.of();
        if (runtimePlanningService != null) {
            var preparedEnv = runtimePlanningService.prepareStudioExecutionEnvironment(
                    runtimeModel.getProject().getId(),
                    working.snapshot().getId(),
                    refProfile,
                    appsNode,
                    stepsNode,
                    preparedCompose);
            if (preparedEnv != null) {
                if (preparedEnv.bindings() != null && !preparedEnv.bindings().isEmpty()) {
                    profileNode.set("environmentBindings", preparedEnv.bindings());
                }
                if (preparedEnv.protectedEnvironment() != null && !preparedEnv.protectedEnvironment().isEmpty()) {
                    protectedEnvironment = preparedEnv.protectedEnvironment();
                }
            }
        }

        RuntimeSessionCreateRequest createRequest = RuntimeSessionCreateRequest.builder()
                .projectId(working.project().getId())
                .sourceSnapshotId(working.snapshot().getId())
                .modelVersionId(working.model().getId())
                .assignmentId(lab.getId())
                .scenarioName(lab.getTitle() + " · Studio Live")
                .scenarioConfig(scenarioConfig)
                .confirmedServiceMappings(serviceMappings)
                .build();

        RuntimeSessionResponseDTO created = runtimeSessionService.createRuntimeSession(createRequest);
        if (!protectedEnvironment.isEmpty() && runtimePlanningService != null) {
            runtimePlanningService.storeSessionEnvironment(created.getId(), protectedEnvironment);
        }
        return runtimeSessionService.approveAndStartSession(created.getId());
    }

    public BootstrapStudioView bootstrapSimulatedStudio(UUID workspaceId, UUID assignmentId, UUID sessionId) {
        User actor = access.requireCurrentActiveUser();
        access.requireWorkspaceMember(workspaceId);
        Assignment lab = requireLab(workspaceId, assignmentId);
        if (CourseLabPolicy.isStudent(actor)) {
            courseLabs.requireOpen(lab, actor);
        }
        RuntimeSession session = runtimeSessions.findById(sessionId)
                .orElseThrow(() -> new BusinessException(ErrorCode.NOT_FOUND, "Runtime session not found"));
        UUID sessionLabId = session.getAssignment() != null
                ? session.getAssignment().getId()
                : (session.getProject() != null && session.getProject().getAssignment() != null
                ? session.getProject().getAssignment().getId() : null);
        if (!assignmentId.equals(sessionLabId)) {
            throw new BusinessException(ErrorCode.BAD_REQUEST, "Studio session does not belong to this Lab");
        }
        if (CourseLabPolicy.isStudent(actor) && (session.getTriggeredBy() == null
                || !actor.getId().equals(session.getTriggeredBy().getId()))) {
            throw new BusinessException(ErrorCode.FORBIDDEN, "Cannot control another student's Studio session");
        }

        JsonNode studioState = runtimeStudioService.bootstrapSimulatedSandbox(sessionId);
        RuntimeSession refreshed = runtimeSessions.findById(sessionId).orElse(session);
        RuntimeSessionResponseDTO dto = RuntimeSessionResponseDTO.fromEntity(refreshed);
        if (CourseLabPolicy.isStudent(actor)) {
            dto = RuntimeSessionResponseDTO.redactForStudent(dto);
        }
        return new BootstrapStudioView(dto, studioState);
    }

    private Assignment requireLab(UUID workspaceId, UUID assignmentId) {
        return assignments.findById(assignmentId)
                .filter(a -> a.getWorkspace() != null && workspaceId.equals(a.getWorkspace().getId()))
                .orElseThrow(() -> new BusinessException(ErrorCode.NOT_FOUND, "Lab not found"));
    }

    private ReferenceArchitectureView buildReferenceArchitecture(ModelVersion refModel) {
        if (refModel == null || refModel.getProject() == null || refModel.getSourceSnapshot() == null) {
            return null;
        }
        UUID modelId = refModel.getId();
        List<ReferenceDiagramView> diagramViews = diagrams.findByModelVersionIdOrderByCreatedAtAsc(modelId).stream()
                .filter(d -> d.getNotation() != null && !"VIEW_4_PLUS_1".equalsIgnoreCase(d.getNotation()))
                .map(d -> {
                    String dsl = d.getLayoutJson() == null ? null
                            : MermaidDslGenerator.generateFromLayoutJson(d.getNotation(), d.getLevel(), d.getLayoutJson()).getDsl();
                    return new ReferenceDiagramView(d.getId(), d.getNotation(), d.getLevel(), d.getLayoutJson(), dsl);
                })
                .toList();

        List<ModelElement> modelElements = elements.findByModelVersionId(modelId);
        String resolvedSystemName = com.mavis.common.utils.SystemNameResolver.resolve(refModel, modelElements);
        List<ReferenceElementView> elementViews = modelElements.stream()
                .map(e -> new ReferenceElementView(
                        e.getId(),
                        e.getElementType(),
                        e.getName(),
                        e.getScope(),
                        e.getLanguageStack(),
                        e.getParentElement() != null ? e.getParentElement().getId() : null,
                        e.getStatus(),
                        e.getProperties()))
                .toList();

        List<ReferenceRelationshipView> relationshipViews = relationships.findByModelVersionId(modelId).stream()
                .map(r -> new ReferenceRelationshipView(
                        r.getId(),
                        r.getSourceElement() != null ? r.getSourceElement().getId() : null,
                        r.getSourceElement() != null ? r.getSourceElement().getName() : null,
                        r.getTargetElement() != null ? r.getTargetElement().getId() : null,
                        r.getTargetElement() != null ? r.getTargetElement().getName() : null,
                        r.getRelationType(),
                        r.getOriginLayer(),
                        r.getProperties()))
                .toList();

        if (!elementViews.isEmpty() && (diagramViews.isEmpty()
                || (diagramViews.size() >= 2 && diagramViews.stream().noneMatch(d -> "CONTEXT".equalsIgnoreCase(d.level()))))) {
            List<ReferenceDiagramView> enriched = new ArrayList<>(diagramViews);
            ObjectNode contextLayout = json.createObjectNode().put("schemaVersion", "1.0").put("modelVersionId", modelId.toString());
            ArrayNode ctxNodes = contextLayout.putArray("nodes");
            contextLayout.putArray("edges");
            ctxNodes.addObject()
                    .put("id", "system:" + refModel.getProject().getId())
                    .put("kind", "SYSTEM")
                    .put("name", resolvedSystemName != null && !resolvedSystemName.isBlank() ? resolvedSystemName : "Reference System")
                    .put("x", 280)
                    .put("y", 0);
            String ctxDsl = MermaidDslGenerator.generateFromLayoutJson("C4", "CONTEXT", contextLayout).getDsl();
            enriched.add(new ReferenceDiagramView(UUID.randomUUID(), "C4", "CONTEXT", contextLayout, ctxDsl));
            diagramViews = List.copyOf(enriched);
        }

        List<ReferenceEvidenceView> evidenceViews = evidences.findByModelVersionId(modelId).stream()
                .map(ev -> new ReferenceEvidenceView(
                        ev.getId(),
                        ev.getElement() != null ? ev.getElement().getId() : null,
                        ev.getRelationship() != null ? ev.getRelationship().getId() : null,
                        ev.getLocator(),
                        ev.getSourceType(),
                        ev.getExcerpt(),
                        ev.getAdapterVersion()))
                .toList();

        EvaluationRun latestRun = evaluations.findByModelVersionIdOrderByCreatedAtDesc(modelId).stream()
                .findFirst().orElse(null);
        ReferenceEvaluationView evalView = null;
        if (latestRun != null) {
            List<ReferenceFindingView> findingViews = evaluationFindings.findByEvaluationRunId(latestRun.getId()).stream()
                    .map(f -> new ReferenceFindingView(f.getId(), f.getRuleId(), f.getSeverity(), f.getStatus(), f.getMessage()))
                    .toList();
            evalView = new ReferenceEvaluationView(latestRun.getId(), latestRun.getRuleSetVersion(), latestRun.getSummaryMetrics(), findingViews);
        }

        return new ReferenceArchitectureView(
                refModel.getProject().getId(),
                refModel.getProject().getName(),
                resolvedSystemName,
                refModel.getSourceSnapshot().getId(),
                modelId,
                refModel.getRevision(),
                diagramViews,
                elementViews,
                relationshipViews,
                evidenceViews,
                evalView);
    }

    private record StudentWorkspaceBundle(Project project, SourceSnapshot snapshot, ModelVersion model) {}

    private JsonNode applyExerciseInitialState(JsonNode exercise, JsonNode topology) {
        if (exercise == null || topology == null || !topology.isObject()) return topology;
        JsonNode initial = exercise.get("initialState");
        if (initial == null || !initial.isObject()) return topology;
        Set<String> stoppedServices = textValues(initial.get("stoppedServices"));
        Set<String> stoppedControllers = textValues(initial.get("stoppedControllers"));
        ObjectNode copy = topology.deepCopy();
        for (JsonNode block : copy.withArray("blocks")) {
            if (block.isObject()) {
                ((ObjectNode) block).put("initiallyStopped", stoppedServices.contains(block.path("service").asText()));
            }
        }
        for (JsonNode connection : copy.withArray("connections")) {
            if (connection.isObject()) {
                ((ObjectNode) connection).put("initiallyStopped", stoppedControllers.contains(connection.path("controllerService").asText()));
            }
        }
        return copy;
    }

    private static Set<String> textValues(JsonNode node) {
        Set<String> values = new java.util.HashSet<>();
        if (node != null && node.isArray()) {
            node.forEach(item -> {
                if (item.isTextual() && !item.asText().isBlank()) values.add(item.asText().trim());
            });
        }
        return values;
    }

    private StudentWorkspaceBundle ensureStudentWorkingProject(Assignment lab, User actor, ModelVersion refModel) {
        SourceSnapshot refSnapshot = refModel.getSourceSnapshot();
        UUID workspaceId = lab.getWorkspace().getId();

        Project project = projects.findByOwnerIdOrderByCreatedAtDesc(actor.getId()).stream()
                .filter(p -> !"DELETED".equalsIgnoreCase(p.getStatus()))
                .filter(p -> "STUDENT_WORKING".equalsIgnoreCase(p.getProjectType()))
                .filter(p -> p.getWorkspace() != null && workspaceId.equals(p.getWorkspace().getId()))
                .filter(p -> p.getAssignment() != null && lab.getId().equals(p.getAssignment().getId()))
                .filter(p -> Objects.equals(refSnapshot.getId(), p.getReferenceSnapshotId()))
                .findFirst()
                .orElse(null);

        if (project == null) {
            project = projects.saveAndFlush(Project.builder()
                    .workspace(lab.getWorkspace())
                    .owner(actor)
                    .assignment(lab)
                    .referenceSnapshotId(refSnapshot.getId())
                    .name(lab.getTitle() + " · Student Sandbox")
                    .description("Auto-provisioned student sandbox for MAVIS Studio Live")
                    .defaultBranch(refModel.getProject().getDefaultBranch() != null ? refModel.getProject().getDefaultBranch() : "main")
                    .repositoryUrl(refModel.getProject().getRepositoryUrl())
                    .projectType("STUDENT_WORKING")
                    .isReferenceTemplate(false)
                    .status("ACTIVE")
                    .build());
        }

        final Project resolvedProject = project;
        SourceSnapshot snapshot = snapshots.findByProjectId(resolvedProject.getId()).stream()
                .filter(s -> Objects.equals(refSnapshot.getArtifactHash(), s.getArtifactHash()))
                .findFirst()
                .orElse(null);
        if (snapshot == null) {
            snapshot = snapshots.saveAndFlush(SourceSnapshot.builder()
                    .project(resolvedProject)
                    .sourceType(refSnapshot.getSourceType())
                    .branchName(refSnapshot.getBranchName())
                    .commitSha(refSnapshot.getCommitSha())
                    .artifactHash(refSnapshot.getArtifactHash())
                    .storagePath(refSnapshot.getStoragePath())
                    .isPublished(false)
                    .createdBy(actor)
                    .build());
        }

        final SourceSnapshot resolvedSnapshot = snapshot;
        ModelVersion model = models.findByProjectIdOrderByRevisionDesc(resolvedProject.getId()).stream()
                .filter(m -> !"RUNTIME_ENRICHED".equalsIgnoreCase(m.getOrigin()))
                .filter(m -> m.getSourceSnapshot() != null && resolvedSnapshot.getId().equals(m.getSourceSnapshot().getId()))
                .findFirst()
                .orElse(null);
        if (model == null) {
            Integer maxRevision = models.findMaxRevisionByProjectId(resolvedProject.getId());
            int nextRevision = (maxRevision == null ? 0 : maxRevision) + 1;
            boolean hasValid = models.findFirstByProjectIdAndIsLatestValidTrueOrderByRevisionDesc(resolvedProject.getId()).isPresent();
            model = models.saveAndFlush(ModelVersion.builder()
                    .project(resolvedProject)
                    .sourceSnapshot(resolvedSnapshot)
                    .revision(nextRevision)
                    .schemaVersion(refModel.getSchemaVersion() != null ? refModel.getSchemaVersion() : "1.0")
                    .origin("USER_CONFIRMED")
                    .isLatestValid(!hasValid)
                    .createdBy(actor)
                    .build());
            cloneModelElements(refModel, model);
        } else {
            List<ModelElement> existingElements = elements.findByModelVersionId(model.getId());
            if (existingElements.isEmpty()) {
                cloneModelElements(refModel, model);
            } else if (relationships.findByModelVersionId(model.getId()).isEmpty()) {
                backfillModelRelationships(refModel, model, existingElements);
            }
        }

        return new StudentWorkspaceBundle(resolvedProject, resolvedSnapshot, model);
    }

    private void cloneModelElements(ModelVersion sourceModel, ModelVersion targetModel) {
        if (transactionTemplate != null) {
            transactionTemplate.executeWithoutResult(status -> cloneModelElementsBatched(sourceModel, targetModel));
            return;
        }
        List<ModelElement> sourceElements = elements.findByModelVersionId(sourceModel.getId());
        if (sourceElements == null || sourceElements.isEmpty()) {
            return;
        }
        Map<UUID, ModelElement> copied = new HashMap<>();
        List<ModelElement> remaining = new ArrayList<>(sourceElements);
        while (!remaining.isEmpty()) {
            List<ModelElement> nextPass = new ArrayList<>();
            boolean progressed = false;
            for (ModelElement src : remaining) {
                ModelElement srcParent = src.getParentElement();
                if (srcParent == null || copied.containsKey(srcParent.getId())) {
                    ModelElement parentCopy = srcParent == null ? null : copied.get(srcParent.getId());
                    ModelElement saved = elements.save(ModelElement.builder()
                            .modelVersion(targetModel)
                            .parentElement(parentCopy)
                            .elementType(src.getElementType())
                            .languageStack(src.getLanguageStack())
                            .name(src.getName())
                            .scope(src.getScope())
                            .properties(src.getProperties())
                            .status(src.getStatus())
                            .build());
                    copied.put(src.getId(), saved);
                    progressed = true;
                } else {
                    nextPass.add(src);
                }
            }
            if (!progressed) {
                for (ModelElement orphan : nextPass) {
                    ModelElement saved = elements.save(ModelElement.builder()
                            .modelVersion(targetModel)
                            .elementType(orphan.getElementType())
                            .languageStack(orphan.getLanguageStack())
                            .name(orphan.getName())
                            .scope(orphan.getScope())
                            .properties(orphan.getProperties())
                            .status(orphan.getStatus())
                            .build());
                    copied.put(orphan.getId(), saved);
                }
                break;
            }
            remaining = nextPass;
        }
        cloneModelRelationships(sourceModel, targetModel, copied);
    }

    private void cloneModelElementsBatched(ModelVersion sourceModel, ModelVersion targetModel) {
        List<ModelElement> sourceElements = elements.findByModelVersionId(sourceModel.getId());
        if (sourceElements == null || sourceElements.isEmpty()) {
            return;
        }
        Map<UUID, ModelElement> copied = new HashMap<>();
        List<ModelElement> remaining = new ArrayList<>(sourceElements);
        while (!remaining.isEmpty()) {
            List<ModelElement> layerSources = new ArrayList<>();
            List<ModelElement> layerCopies = new ArrayList<>();
            List<ModelElement> nextPass = new ArrayList<>();
            for (ModelElement src : remaining) {
                ModelElement srcParent = src.getParentElement();
                if (srcParent == null || copied.containsKey(srcParent.getId())) {
                    layerSources.add(src);
                    layerCopies.add(ModelElement.builder()
                            .modelVersion(targetModel)
                            .parentElement(srcParent == null ? null : copied.get(srcParent.getId()))
                            .elementType(src.getElementType())
                            .languageStack(src.getLanguageStack())
                            .name(src.getName())
                            .scope(src.getScope())
                            .properties(src.getProperties())
                            .status(src.getStatus())
                            .build());
                } else {
                    nextPass.add(src);
                }
            }
            if (layerCopies.isEmpty()) {
                List<ModelElement> orphanCopies = nextPass.stream()
                        .map(src -> ModelElement.builder()
                                .modelVersion(targetModel)
                                .elementType(src.getElementType())
                                .languageStack(src.getLanguageStack())
                                .name(src.getName())
                                .scope(src.getScope())
                                .properties(src.getProperties())
                                .status(src.getStatus())
                                .build())
                        .toList();
                List<ModelElement> savedOrphans = elements.saveAll(orphanCopies);
                for (int i = 0; i < Math.min(nextPass.size(), savedOrphans.size()); i++) {
                    copied.put(nextPass.get(i).getId(), savedOrphans.get(i));
                }
                break;
            }
            List<ModelElement> savedLayer = elements.saveAll(layerCopies);
            for (int i = 0; i < Math.min(layerSources.size(), savedLayer.size()); i++) {
                copied.put(layerSources.get(i).getId(), savedLayer.get(i));
            }
            remaining = nextPass;
        }
        cloneModelRelationshipsBatched(sourceModel, targetModel, copied);
    }

    private void backfillModelRelationships(
            ModelVersion sourceModel, ModelVersion targetModel, List<ModelElement> targetElements) {
        List<ModelElement> sourceElements = elements.findByModelVersionId(sourceModel.getId());
        if (sourceElements == null || sourceElements.isEmpty()) return;
        Map<String, ModelElement> targetByKey = new HashMap<>();
        for (ModelElement el : targetElements) {
            if (el.getName() != null) {
                targetByKey.putIfAbsent(
                        (el.getElementType() + ":" + el.getName()).toLowerCase(Locale.ROOT), el);
            }
        }
        Map<UUID, ModelElement> mapped = new HashMap<>();
        for (ModelElement src : sourceElements) {
            if (src.getId() == null || src.getName() == null) continue;
            ModelElement match = targetByKey.get(
                    (src.getElementType() + ":" + src.getName()).toLowerCase(Locale.ROOT));
            if (match != null) mapped.put(src.getId(), match);
        }
        if (transactionTemplate != null) {
            transactionTemplate.executeWithoutResult(status -> cloneModelRelationshipsBatched(sourceModel, targetModel, mapped));
        } else {
            cloneModelRelationships(sourceModel, targetModel, mapped);
        }
    }

    private void cloneModelRelationshipsBatched(
            ModelVersion sourceModel, ModelVersion targetModel, Map<UUID, ModelElement> copiedBySourceId) {
        List<ModelRelationship> sourceRels = relationships.findByModelVersionId(sourceModel.getId());
        if (sourceRels == null || sourceRels.isEmpty()) return;
        List<ModelRelationship> relCopies = new ArrayList<>();
        for (ModelRelationship rel : sourceRels) {
            if (rel.getSourceElement() == null || rel.getTargetElement() == null) continue;
            ModelElement srcCopy = copiedBySourceId.get(rel.getSourceElement().getId());
            ModelElement dstCopy = copiedBySourceId.get(rel.getTargetElement().getId());
            if (srcCopy == null || dstCopy == null || Objects.equals(srcCopy.getId(), dstCopy.getId())) continue;
            relCopies.add(ModelRelationship.builder()
                    .modelVersion(targetModel)
                    .sourceElement(srcCopy)
                    .targetElement(dstCopy)
                    .relationType(rel.getRelationType() != null ? rel.getRelationType() : "CALLS")
                    .originLayer(rel.getOriginLayer() != null ? rel.getOriginLayer() : "STATIC")
                    .direction(rel.getDirection() != null ? rel.getDirection() : "DIRECTED")
                    .properties(rel.getProperties())
                    .build());
        }
        if (!relCopies.isEmpty()) {
            relationships.saveAll(relCopies);
        }
    }

    private void cloneModelRelationships(
            ModelVersion sourceModel, ModelVersion targetModel, Map<UUID, ModelElement> copiedBySourceId) {
        List<ModelRelationship> sourceRels = relationships.findByModelVersionId(sourceModel.getId());
        if (sourceRels == null || sourceRels.isEmpty()) return;
        for (ModelRelationship rel : sourceRels) {
            if (rel.getSourceElement() == null || rel.getTargetElement() == null) continue;
            ModelElement srcCopy = copiedBySourceId.get(rel.getSourceElement().getId());
            ModelElement dstCopy = copiedBySourceId.get(rel.getTargetElement().getId());
            if (srcCopy == null || dstCopy == null || Objects.equals(srcCopy.getId(), dstCopy.getId())) continue;
            relationships.save(ModelRelationship.builder()
                    .modelVersion(targetModel)
                    .sourceElement(srcCopy)
                    .targetElement(dstCopy)
                    .relationType(rel.getRelationType() != null ? rel.getRelationType() : "CALLS")
                    .originLayer(rel.getOriginLayer() != null ? rel.getOriginLayer() : "STATIC")
                    .direction(rel.getDirection() != null ? rel.getDirection() : "DIRECTED")
                    .properties(rel.getProperties())
                    .build());
        }
    }

    private ObjectNode exerciseToNode(com.mavis.common.entity.LabStudioExercise exercise) {
        if (exercise == null) return null;
        ObjectNode node = json.createObjectNode();
        if (exercise.getRuntimeProjectId() != null) node.put("runtimeProjectId", exercise.getRuntimeProjectId().toString());
        if (exercise.getRuntimeModelId() != null) node.put("runtimeModelId", exercise.getRuntimeModelId().toString());
        if (exercise.getRuntimeSnapshotId() != null) node.put("runtimeSnapshotId", exercise.getRuntimeSnapshotId().toString());
        if (exercise.getBaselineRequests() != null) node.set("baselineRequests", exercise.getBaselineRequests());
        if (exercise.getInitialState() != null) node.set("initialState", exercise.getInitialState());
        if (exercise.getAllowedActions() != null) node.set("allowedActions", exercise.getAllowedActions());
        if (exercise.getSuccessCriteria() != null) node.set("successCriteria", exercise.getSuccessCriteria());
        if (exercise.getInstructions() != null) node.put("instructions", exercise.getInstructions());
        return node;
    }

    private static String selectPrimaryService(JsonNode topology, ObjectNode appsNode) {
        List<String> allBlocks = new ArrayList<>();
        List<String> activeBlocks = new ArrayList<>();
        Set<String> outbound = new LinkedHashSet<>();
        Set<String> inbound = new LinkedHashSet<>();
        if (topology != null && topology.isObject()) {
            for (JsonNode block : topology.path("blocks")) {
                String svc = block.path("service").asText("").trim();
                if (svc.isEmpty()) continue;
                allBlocks.add(svc);
                if (!block.path("initiallyStopped").asBoolean(false)) {
                    activeBlocks.add(svc);
                }
            }
            for (JsonNode conn : topology.path("connections")) {
                String from = conn.path("from").asText("").trim();
                String to = conn.path("to").asText("").trim();
                if (!from.isEmpty()) outbound.add(from);
                if (!to.isEmpty()) inbound.add(to);
            }
        }
        for (String svc : activeBlocks) {
            if (outbound.contains(svc) && !inbound.contains(svc)) return svc;
        }
        for (String svc : activeBlocks) {
            String lower = svc.toLowerCase(Locale.ROOT);
            if (lower.contains("gateway") || lower.contains("edge") || lower.contains("ingress") || lower.equals("bff")) {
                return svc;
            }
        }
        for (String svc : activeBlocks) {
            if (outbound.contains(svc)) return svc;
        }
        if (!activeBlocks.isEmpty()) return activeBlocks.get(0);
        if (!allBlocks.isEmpty()) return allBlocks.get(0);
        return appsNode != null && appsNode.fieldNames().hasNext() ? appsNode.fieldNames().next() : "order-service";
    }

    private JsonNode resolveStudioTopology(Assignment lab, ModelVersion refModel, boolean preferLiveConfiguration) {
        if (preferLiveConfiguration && refModel != null && refModel.getProject() != null) {
            RuntimeConfiguration config = runtimeConfigurations.findById(refModel.getProject().getId()).orElse(null);
            if (config != null && config.getProfile() != null && config.getProfile().path("studioTopology").isObject()) {
                return config.getProfile().path("studioTopology");
            }
        }
        if (lab.getStudioTopologySnapshot() != null && lab.getStudioTopologySnapshot().isObject()) {
            return lab.getStudioTopologySnapshot();
        }
        RuntimeConfiguration config = runtimeConfigurations.findById(refModel.getProject().getId()).orElse(null);
        if (config != null && config.getProfile() != null && config.getProfile().path("studioTopology").isObject()) {
            return config.getProfile().path("studioTopology");
        }
        ObjectNode fallback = json.createObjectNode().put("version", 1);
        ArrayNode blocks = fallback.putArray("blocks");
        List<ModelElement> containers = elements.findByModelVersionId(refModel.getId()).stream()
                .filter(el -> "SERVICE_CONTAINER".equalsIgnoreCase(el.getElementType()) && el.getName() != null)
                .toList();
        if (containers.isEmpty()) {
            for (String svc : JavaCourseraCatalog.CURATED_SERVICES) {
                blocks.addObject().put("service", svc).put("label", svc).put("canScale", true).put("initiallyStopped", false);
            }
        } else {
            for (ModelElement container : containers) {
                blocks.addObject()
                        .put("service", container.getName())
                        .put("label", container.getName())
                        .put("canScale", true)
                        .put("initiallyStopped", false);
            }
        }
        fallback.putArray("connections");
        return fallback;
    }

    private ObjectNode resolveApplicationsNode(ModelVersion refModel, JsonNode topology) {
        RuntimeConfiguration config = runtimeConfigurations.findById(refModel.getProject().getId()).orElse(null);
        if (config != null && config.getProfile() != null && config.getProfile().path("applications").isObject()
                && !config.getProfile().path("applications").isEmpty()) {
            return (ObjectNode) config.getProfile().path("applications").deepCopy();
        }
        ObjectNode apps = json.createObjectNode();
        List<ModelElement> modelElements = elements.findByModelVersionId(refModel.getId());
        Map<String, ModelElement> elementByName = new LinkedHashMap<>();
        for (ModelElement el : modelElements) {
            if ("SERVICE_CONTAINER".equalsIgnoreCase(el.getElementType()) && el.getName() != null && !el.getName().isBlank()) {
                elementByName.putIfAbsent(el.getName().trim(), el);
            }
        }
        Set<String> serviceNames = new LinkedHashSet<>();
        if (topology != null && topology.path("blocks").isArray()) {
            for (JsonNode block : topology.path("blocks")) {
                String svc = block.path("service").asText("").trim();
                if (!svc.isBlank()) serviceNames.add(svc);
            }
        }
        if (serviceNames.isEmpty()) {
            serviceNames.addAll(elementByName.keySet());
        }
        com.mavis.analyzer.runtime.dto.PreflightCheckResponseDTO preflight = null;
        if (runtimeSessionService != null && refModel.getSourceSnapshot() != null && refModel.getSourceSnapshot().getId() != null) {
            try {
                preflight = runtimeSessionService.runComposePreflight(refModel.getSourceSnapshot().getId());
            } catch (Exception ignored) {}
        }
        // Detect real per-service container ports, runtime stacks, and health paths instead of fabricating sequential 8080/8081/8082 java ports.
        Map<String, Integer> preflightPorts = preflight != null && preflight.getServicePorts() != null ? preflight.getServicePorts() : Map.of();
        Map<String, String> preflightStacks = preflight != null && preflight.getServiceStacks() != null ? preflight.getServiceStacks() : Map.of();
        Map<String, String> preflightHealthPaths = preflight != null && preflight.getServiceHealthPaths() != null ? preflight.getServiceHealthPaths() : Map.of();
        for (String svc : serviceNames) {
            ModelElement el = elementByName.get(svc);
            Integer detectedPort = preflightPorts.get(svc);
            int port = (detectedPort != null && detectedPort >= 1 && detectedPort <= 65535)
                    ? detectedPort
                    : parseElementContainerPort(el);
            String detectedStack = preflightStacks.get(svc);
            if (detectedStack == null || detectedStack.isBlank()) {
                detectedStack = el != null ? el.getLanguageStack() : null;
            }
            String runnerRuntime = resolveRunnerRuntime(detectedStack);
            String healthPath = preflightHealthPaths.get(svc);
            ObjectNode appNode = apps.putObject(svc)
                    .put("runtime", runnerRuntime)
                    .put("containerPort", port)
                    .put("readinessPath", (healthPath != null && healthPath.startsWith("/")) ? healthPath : "/health")
                    .put("allowClientErrorReadiness", true);
        }
        return apps;
    }

    private static int parseElementContainerPort(ModelElement element) {
        JsonNode ports = element != null && element.getProperties() != null ? element.getProperties().path("ports") : null;
        if (ports != null && ports.isArray()) {
            for (JsonNode item : ports) {
                String raw = item.asText("").trim();
                if (raw.isEmpty()) continue;
                String withoutProto = raw.split("/")[0];
                String last = withoutProto.substring(withoutProto.lastIndexOf(':') + 1);
                try {
                    int parsed = Integer.parseInt(last);
                    if (parsed >= 1 && parsed <= 65535) return parsed;
                } catch (NumberFormatException ignored) {}
            }
        }
        return 8080;
    }

    private static String resolveRunnerRuntime(String stack) {
        if (stack == null || stack.isBlank()) return "java";
        String lower = stack.trim().toLowerCase(Locale.ROOT);
        if (lower.contains("dotnet") || lower.contains(".net") || lower.contains("csharp") || lower.contains("c#")
                || lower.contains("aspnet") || lower.contains("net8")) {
            return lower.contains("musl") ? "dotnet8-linux-x64-musl" : "dotnet8-linux-x64-glibc";
        }
        if (lower.contains("java") || lower.contains("spring") || lower.contains("kotlin")) {
            return "java";
        }
        return "passthrough";
    }

    private Map<String, String> buildServiceMappings(ModelVersion studentModel, ObjectNode appsNode) {
        List<ModelElement> containers = elements.findByModelVersionId(studentModel.getId()).stream()
                .filter(el -> "SERVICE_CONTAINER".equalsIgnoreCase(el.getElementType()) && el.getId() != null && el.getName() != null)
                .toList();
        Map<String, String> mappings = new LinkedHashMap<>();
        appsNode.fieldNames().forEachRemaining(serviceName -> {
            containers.stream()
                    .filter(el -> serviceName.equalsIgnoreCase(el.getName()))
                    .findFirst()
                    .ifPresent(el -> mappings.put(serviceName, el.getId().toString()));
        });
        for (ModelElement container : containers) {
            mappings.putIfAbsent(container.getName(), container.getId().toString());
        }
        return mappings;
    }
}
