package com.mavis.analyzer.runtime.service;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ArrayNode;
import com.fasterxml.jackson.databind.node.ObjectNode;

import java.time.Instant;
import java.time.OffsetDateTime;
import java.util.*;

/**
 * Pure deterministic evaluator for Studio Live exercises:
 * - C2 Change Impact auto-grading (ground-truth observed affected services vs student locked prediction -> Precision / Recall / F1)
 * - C3 Declarative pass criteria (ERROR_RATE, EDGE_ERROR_RATE, P95_MS, P95_DELTA_PCT, REPLICAS, TRACE_EDGE, IMPACT_F1)
 */
public final class StudioExerciseEvaluator {

    private static final double ERROR_DELTA_THRESHOLD_PCT = 5.0;
    private static final double P95_RELATIVE_JUMP = 0.40;
    private static final double P95_ABSOLUTE_JUMP_MS = 80.0;
    private static final double DEFAULT_MIN_IMPACT_F1 = 0.70;

    private StudioExerciseEvaluator() {}

    public static ObjectNode evaluate(
            ObjectMapper mapper,
            JsonNode criteria,
            JsonNode control,
            JsonNode latestTelemetry,
            List<JsonNode> historyFrames) {
        return evaluate(mapper, criteria, control, latestTelemetry, historyFrames, null);
    }

    public static ObjectNode evaluate(
            ObjectMapper mapper,
            JsonNode criteria,
            JsonNode control,
            JsonNode latestTelemetry,
            List<JsonNode> historyFrames,
            JsonNode initialState) {
        ObjectNode out = mapper.createObjectNode();
        String exerciseType = criteria != null && criteria.path("exerciseType").isTextual()
                ? criteria.path("exerciseType").asText("CUSTOM").trim().toUpperCase(Locale.ROOT)
                : "CUSTOM";
        boolean predictionRequired = criteria != null && criteria.path("predictionRequired").asBoolean(false);
        String predictionMode = criteria != null && criteria.path("predictionMode").isTextual()
                ? criteria.path("predictionMode").asText("BLAST_RADIUS").trim().toUpperCase(Locale.ROOT)
                : "BLAST_RADIUS";
        boolean isRootCauseMode = "ROOT_CAUSE".equals(predictionMode);
        out.put("exerciseType", exerciseType);
        out.put("predictionRequired", predictionRequired);
        out.put("predictionMode", isRootCauseMode ? "ROOT_CAUSE" : "BLAST_RADIUS");

        JsonNode prediction = control != null && control.path("prediction").isObject()
                ? control.path("prediction")
                : null;
        boolean predictionLocked = prediction != null && prediction.path("predictedServices").isArray()
                && !prediction.path("predictedServices").isEmpty();
        out.put("predictionLocked", predictionLocked);

        List<JsonNode> confirmedActions = collectConfirmedActions(control);
        List<JsonNode> targetSpecs = collectTargetActionSpecs(criteria);
        boolean isChangeImpact = "CHANGE_IMPACT".equals(exerciseType);
        List<JsonNode> matchedChanges = selectMatchedChangeActions(targetSpecs, confirmedActions);
        List<String> missingTargets = isChangeImpact
                ? collectMissingTargetLabels(targetSpecs, confirmedActions)
                : List.of();
        JsonNode primaryChange = !matchedChanges.isEmpty()
                ? matchedChanges.get(0)
                : (isChangeImpact && !targetSpecs.isEmpty() ? null : selectPrimaryChangeAction(criteria, confirmedActions));
        boolean hasTelemetry = latestTelemetry != null && latestTelemetry.isObject();
        boolean hasChange = primaryChange != null;
        if (!missingTargets.isEmpty()) {
            ArrayNode missingArr = out.putArray("missingTargetActions");
            missingTargets.forEach(missingArr::add);
        }

        List<JsonNode> frames = historyFrames != null ? historyFrames : List.of();
        Map<String, String> canonicalServices = buildCanonicalServiceIndex(confirmedActions, frames, latestTelemetry);

        Set<String> predicted = new TreeSet<>();
        if (predictionLocked) {
            for (JsonNode s : prediction.path("predictedServices")) {
                String svc = s.asText("").trim();
                if (!svc.isBlank()) {
                    predicted.add(normalizeServiceName(svc, canonicalServices));
                }
            }
        }
        ArrayNode predictedArr = out.putArray("predictedServices");
        predicted.forEach(predictedArr::add);

        WindowSplit split = splitBeforeAfter(frames, matchedChanges, primaryChange, confirmedActions, latestTelemetry);

        Map<String, ServiceImpact> observedMap = detectObservedAffectedServices(
                confirmedActions, primaryChange, split.before(), split.after(), latestTelemetry, canonicalServices);

        ArrayNode observedArr = out.putArray("observedAffectedServices");
        ArrayNode detailsArr = out.putArray("impactDetails");
        for (ServiceImpact impact : observedMap.values()) {
            observedArr.add(impact.service);
            ObjectNode d = detailsArr.addObject().put("service", impact.service);
            ArrayNode reasons = d.putArray("reasons");
            impact.reasons.forEach(reasons::add);
            if (impact.errorDeltaPct != null) d.put("errorDeltaPct", round2(impact.errorDeltaPct));
            if (impact.p95DeltaMs != null) d.put("p95DeltaMs", round2(impact.p95DeltaMs));
            if (impact.replicasBefore != null) d.put("replicasBefore", impact.replicasBefore);
            if (impact.replicasAfter != null) d.put("replicasAfter", impact.replicasAfter);
        }

        Set<String> rootCauseExpected = isRootCauseMode
                ? resolveRootCauseTargets(initialState, criteria, canonicalServices)
                : Set.of();

        Double f1Score = null;
        boolean noUpstreamObserved = false;
        if (predictionLocked && (isRootCauseMode ? (!rootCauseExpected.isEmpty() || hasChange || !observedMap.isEmpty()) : (hasChange || !observedMap.isEmpty()))) {
            Set<String> targetServices = new LinkedHashSet<>();
            for (JsonNode spec : targetSpecs) {
                String s = spec.path("service").asText("").trim();
                if (!s.isBlank()) targetServices.add(normalizeServiceName(s, canonicalServices).toLowerCase(Locale.ROOT));
            }
            if (targetServices.isEmpty() && primaryChange != null) {
                String s = primaryChange.path("service").asText("").trim();
                if (!s.isBlank()) targetServices.add(normalizeServiceName(s, canonicalServices).toLowerCase(Locale.ROOT));
            }
            Set<String> effectiveObserved;
            if (isRootCauseMode && !rootCauseExpected.isEmpty()) {
                effectiveObserved = rootCauseExpected;
            } else {
                Set<String> observed = observedMap.keySet();
                boolean predictedAnyTarget = !targetServices.isEmpty()
                        && predicted.stream().anyMatch(s -> targetServices.contains(s.toLowerCase(Locale.ROOT)));
                boolean hasNonTargetObserved = observed.stream()
                        .anyMatch(s -> !targetServices.contains(s.toLowerCase(Locale.ROOT)));
                // Student UI excludes prescribed targets from prediction chips; never grade upstream predictions against hidden targets.
                if (!targetServices.isEmpty() && !predictedAnyTarget) {
                    if (hasNonTargetObserved) {
                        effectiveObserved = observed.stream()
                                .filter(s -> !targetServices.contains(s.toLowerCase(Locale.ROOT)))
                                .collect(java.util.stream.Collectors.toCollection(TreeSet::new));
                    } else {
                        effectiveObserved = Set.of();
                        noUpstreamObserved = true;
                        out.put("upstreamDegradationObserved", false);
                    }
                } else {
                    effectiveObserved = observed;
                }
            }
            if (!noUpstreamObserved) {
                List<String> tp = predicted.stream().filter(effectiveObserved::contains).sorted().toList();
                List<String> fp = predicted.stream().filter(s -> !effectiveObserved.contains(s)).sorted().toList();
                List<String> fn = effectiveObserved.stream().filter(s -> !predicted.contains(s)).sorted().toList();
                double precision = predicted.isEmpty() ? (effectiveObserved.isEmpty() ? 1.0 : 0.0) : (double) tp.size() / predicted.size();
                double recall = effectiveObserved.isEmpty() ? (predicted.isEmpty() ? 1.0 : 0.0) : (double) tp.size() / effectiveObserved.size();
                double f1 = (precision + recall) <= 0.0 ? 0.0 : (2.0 * precision * recall) / (precision + recall);
                f1Score = round4(f1);

                ObjectNode impactNode = out.putObject("impact");
                ArrayNode tpArr = impactNode.putArray("truePositives");
                tp.forEach(tpArr::add);
                ArrayNode fpArr = impactNode.putArray("falsePositives");
                fp.forEach(fpArr::add);
                ArrayNode fnArr = impactNode.putArray("falseNegatives");
                fn.forEach(fnArr::add);
                impactNode.put("precision", round4(precision));
                impactNode.put("recall", round4(recall));
                impactNode.put("f1Score", f1Score);

                if (!isRootCauseMode && prediction != null
                        && (prediction.path("directServices").isArray() || prediction.path("cascadingServices").isArray())) {
                    attachTierEvaluation(impactNode, prediction, targetServices, effectiveObserved, tp, split, latestTelemetry, canonicalServices);
                }
            }
        }

        // Build unified rule list (legacy fields + C3 declarative rules)
        List<RuleSpec> specs = extractRuleSpecs(criteria, initialState, predictionRequired, isRootCauseMode, isChangeImpact ? targetSpecs : List.of());
        ArrayNode rulesArr = out.putArray("rules");
        int passedCount = 0;
        for (int i = 0; i < specs.size(); i++) {
            RuleSpec spec = specs.get(i);
            RuleOutcome outcome = evaluateRule(spec, split, frames, latestTelemetry, confirmedActions, initialState, f1Score, predictionLocked, hasChange, noUpstreamObserved, targetSpecs, matchedChanges, missingTargets, canonicalServices);
            if (outcome.passed) passedCount++;
            ObjectNode r = rulesArr.addObject()
                    .put("id", "rule-" + (i + 1))
                    .put("label", spec.label)
                    .put("metric", spec.metric)
                    .put("target", spec.target)
                    .put("operator", spec.operator)
                    .put("threshold", spec.threshold)
                    .put("passed", outcome.passed)
                    .put("reason", outcome.reason);
            if (outcome.observedValue != null) {
                r.put("observedValue", round2(outcome.observedValue));
            } else {
                r.putNull("observedValue");
            }
        }

        if ("SCALE_UNDER_LOAD".equals(exerciseType)
                || (criteria != null && criteria.path("minReplicas").isArray() && !criteria.path("minReplicas").isEmpty())) {
            attachScaleSummary(out, criteria, initialState, control, frames, latestTelemetry, confirmedActions);
        }
        if ("CIRCUIT_BREAKER".equals(exerciseType)
                || (initialState != null && initialState.path("stoppedServices").isArray() && !initialState.path("stoppedServices").isEmpty())) {
            attachOutageSummary(out, criteria, initialState, control, frames, latestTelemetry, confirmedActions);
        }
        if ("CONFIG_REGRESSION".equals(exerciseType)
                || (initialState != null && initialState.path("cpuLimits").isObject() && !initialState.path("cpuLimits").isEmpty())) {
            attachCpuSummary(out, criteria, initialState, control, frames, latestTelemetry, confirmedActions);
        }

        int totalRules = specs.size();
        boolean predictionReady = !predictionRequired || (predictionLocked && (hasChange || (isRootCauseMode && !rootCauseExpected.isEmpty())));
        boolean evaluated = hasTelemetry && predictionReady;
        int autoScorePercent;
        boolean passed;
        if (totalRules == 0) {
            if (predictionRequired && f1Score != null) {
                autoScorePercent = (int) Math.round(f1Score * 100.0);
                passed = evaluated && f1Score >= DEFAULT_MIN_IMPACT_F1;
            } else {
                autoScorePercent = hasTelemetry && hasChange ? 100 : 0;
                passed = false;
            }
        } else {
            autoScorePercent = (int) Math.round(100.0 * passedCount / totalRules);
            passed = evaluated && passedCount == totalRules;
        }

        out.put("passedRules", passedCount);
        out.put("totalRules", totalRules);
        out.put("evaluated", evaluated);
        out.put("autoScorePercent", autoScorePercent);
        out.put("passed", passed);
        return out;
    }

    private record WindowSplit(List<JsonNode> before, List<JsonNode> after) {}

    private static final class ServiceImpact {
        final String service;
        final Set<String> reasons = new LinkedHashSet<>();
        Double errorDeltaPct;
        Double p95DeltaMs;
        Integer replicasBefore;
        Integer replicasAfter;

        ServiceImpact(String service) {
            this.service = service;
        }
    }

    private record RuleSpec(String label, String metric, String target, String operator, double threshold) {}

    private record RuleOutcome(Double observedValue, boolean passed, String reason) {}

    private static List<JsonNode> collectConfirmedActions(JsonNode control) {
        if (control == null || !control.path("actions").isArray()) return List.of();
        List<JsonNode> confirmed = new ArrayList<>();
        for (JsonNode a : control.path("actions")) {
            if ("CONFIRMED".equals(a.path("status").asText()) && !a.path("systemSetup").asBoolean(false)) {
                confirmed.add(a);
            }
        }
        return confirmed;
    }

    private static List<JsonNode> collectTargetActionSpecs(JsonNode criteria) {
        List<JsonNode> specs = new ArrayList<>();
        if (criteria == null || !criteria.isObject()) return specs;
        if (criteria.path("targetChangeActions").isArray() && !criteria.path("targetChangeActions").isEmpty()) {
            for (JsonNode entry : criteria.path("targetChangeActions")) {
                if (entry != null && entry.isObject() && !entry.path("service").asText("").isBlank()) {
                    specs.add(entry);
                }
            }
        }
        if (specs.isEmpty() && criteria.path("targetChangeAction").isObject()
                && !criteria.path("targetChangeAction").path("service").asText("").isBlank()) {
            specs.add(criteria.path("targetChangeAction"));
        }
        return specs;
    }

    private static List<JsonNode> selectMatchedChangeActions(List<JsonNode> targetSpecs, List<JsonNode> confirmedActions) {
        if (targetSpecs.isEmpty() || confirmedActions.isEmpty()) return List.of();
        List<JsonNode> matched = new ArrayList<>();
        for (JsonNode spec : targetSpecs) {
            String wantedAction = spec.path("action").asText("").trim().toUpperCase(Locale.ROOT);
            String wantedService = spec.path("service").asText("").trim();
            for (JsonNode a : confirmedActions) {
                boolean actionMatch = wantedAction.isBlank() || wantedAction.equalsIgnoreCase(a.path("action").asText(""));
                boolean svcMatch = wantedService.isBlank() || wantedService.equals(a.path("service").asText(""));
                if (actionMatch && svcMatch) {
                    matched.add(a);
                    break;
                }
            }
        }
        return matched;
    }

    private static JsonNode selectPrimaryChangeAction(JsonNode criteria, List<JsonNode> confirmedActions) {
        if (confirmedActions.isEmpty()) return null;
        JsonNode target = criteria != null ? criteria.path("targetChangeAction") : null;
        if (target != null && target.isObject()) {
            String wantedAction = target.path("action").asText("").trim().toUpperCase(Locale.ROOT);
            String wantedService = target.path("service").asText("").trim();
            for (JsonNode a : confirmedActions) {
                boolean actionMatch = wantedAction.isBlank() || wantedAction.equalsIgnoreCase(a.path("action").asText(""));
                boolean svcMatch = wantedService.isBlank() || wantedService.equals(a.path("service").asText(""));
                if (actionMatch && svcMatch) return a;
            }
        }
        return confirmedActions.get(0);
    }

    private static WindowSplit splitBeforeAfter(
            List<JsonNode> history,
            List<JsonNode> matchedChanges,
            JsonNode changeAction,
            List<JsonNode> confirmedActions,
            JsonNode latestTelemetry) {
        List<JsonNode> all = new ArrayList<>(history);
        if (all.isEmpty() && latestTelemetry != null && latestTelemetry.isObject()) {
            return new WindowSplit(List.of(), List.of(latestTelemetry));
        }
        List<JsonNode> activeChanges = !matchedChanges.isEmpty()
                ? matchedChanges
                : (changeAction != null ? List.of(changeAction) : List.of());
        if (activeChanges.isEmpty()) {
            return new WindowSplit(all.isEmpty() ? List.of() : List.of(all.get(0)), all);
        }
        Instant changeStart = null;
        Instant changeEnd = null;
        Set<String> faultServices = new LinkedHashSet<>();
        for (JsonNode actNode : activeChanges) {
            Instant s = parseInstant(actNode.path("requestedAt").asText(""));
            Instant e = parseInstant(actNode.path("completedAt").asText(""));
            if (e == null) e = s;
            if (s != null && (changeStart == null || s.isBefore(changeStart))) changeStart = s;
            if (e != null && (changeEnd == null || e.isAfter(changeEnd))) changeEnd = e;
            String kind = actNode.path("action").asText("").trim().toUpperCase(Locale.ROOT);
            String svc = actNode.path("service").asText("").trim();
            if (("PAUSE".equals(kind) || "STOP".equals(kind)) && !svc.isBlank()) {
                faultServices.add(svc);
            }
        }
        if (changeEnd == null) changeEnd = changeStart;
        if (changeStart == null) {
            int mid = Math.max(1, all.size() / 2);
            return new WindowSplit(all.subList(0, mid), all.subList(mid, all.size()));
        }
        List<JsonNode> before = new ArrayList<>();
        List<JsonNode> after = new ArrayList<>();
        Instant beforeFloor = changeStart.minusSeconds(30);
        Instant afterCeiling = changeEnd.plusSeconds(30);
        // Stop the post-fault window before a subsequent RESUME/START recovery on a faulted target dilutes the observed impact.
        if (!faultServices.isEmpty() && confirmedActions != null) {
            for (JsonNode candidate : confirmedActions) {
                if (activeChanges.contains(candidate)) continue;
                String act = candidate.path("action").asText("").trim().toUpperCase(Locale.ROOT);
                String svc = candidate.path("service").asText("").trim();
                if (!faultServices.contains(svc) || !("RESUME".equals(act) || "START".equals(act))) continue;
                Instant recoveryStart = parseInstant(candidate.path("requestedAt").asText(""));
                if (recoveryStart != null && recoveryStart.isAfter(changeEnd) && recoveryStart.isBefore(afterCeiling)) {
                    afterCeiling = recoveryStart;
                }
            }
        }
        for (JsonNode frame : all) {
            Instant ts = parseInstant(frame.path("observedAt").asText(""));
            if (ts == null) continue;
            if (!ts.isAfter(changeStart) && !ts.isBefore(beforeFloor)) {
                before.add(frame);
            } else if (!ts.isBefore(changeEnd) && !ts.isAfter(afterCeiling)) {
                after.add(frame);
            }
        }
        if (after.isEmpty() && latestTelemetry != null && latestTelemetry.isObject()) {
            after.add(latestTelemetry);
        }
        return new WindowSplit(before, after);
    }

    private static Map<String, ServiceImpact> detectObservedAffectedServices(
            List<JsonNode> confirmedActions,
            JsonNode primaryChange,
            List<JsonNode> beforeFrames,
            List<JsonNode> afterFrames,
            JsonNode latestTelemetry,
            Map<String, String> canonicalServices) {
        Map<String, ServiceImpact> map = new TreeMap<>();

        // 1. Direct container / replica / CPU faults from confirmed actions
        for (JsonNode action : confirmedActions) {
            String type = action.path("action").asText("").toUpperCase(Locale.ROOT);
            String svc = action.path("service").asText("").trim();
            if (svc.isBlank()) continue;
            JsonNode res = action.path("result");
            int repBefore = res.path("replicasBefore").asInt(-1);
            int repAfter = res.path("replicasAfter").asInt(-1);
            if (("STOP".equals(type) || "PAUSE".equals(type)) && repBefore > 0 && repAfter < repBefore) {
                ServiceImpact imp = map.computeIfAbsent(svc, ServiceImpact::new);
                imp.reasons.add(type.equals("PAUSE") ? "CONTAINER_PAUSED" : "CONTAINER_STOPPED");
                imp.replicasBefore = repBefore;
                imp.replicasAfter = repAfter;
            } else if ("THROTTLE_CPU".equals(type) && res.path("metricsAfter").path("cpuPercent").asInt(100) < 100) {
                ServiceImpact imp = map.computeIfAbsent(svc, ServiceImpact::new);
                imp.reasons.add("CPU_THROTTLED_" + res.path("metricsAfter").path("cpuPercent").asInt() + "PCT");
            }
            // Action-level workload error/latency delta
            double errBefore = res.path("metricsBefore").path("errorRatePercent").asDouble(Double.NaN);
            double errAfter = res.path("metricsAfter").path("errorRatePercent").asDouble(Double.NaN);
            if (Double.isFinite(errBefore) && Double.isFinite(errAfter) && (errAfter - errBefore) >= ERROR_DELTA_THRESHOLD_PCT) {
                ServiceImpact imp = map.computeIfAbsent(svc, ServiceImpact::new);
                imp.reasons.add("WORKLOAD_ERROR_SPIKE");
                imp.errorDeltaPct = maxAbs(imp.errorDeltaPct, errAfter - errBefore);
            }
            double p95Before = res.path("metricsBefore").path("p95LatencyMs").asDouble(Double.NaN);
            double p95After = res.path("metricsAfter").path("p95LatencyMs").asDouble(Double.NaN);
            if (isLatencyRegression(p95Before, p95After)) {
                ServiceImpact imp = map.computeIfAbsent(svc, ServiceImpact::new);
                imp.reasons.add("WORKLOAD_LATENCY_SPIKE");
                imp.p95DeltaMs = maxAbs(imp.p95DeltaMs, p95After - p95Before);
            }
        }

        // 2. Service replica drops comparing before baseline vs latest telemetry
        Map<String, Integer> baselineReplicas = readReplicas(beforeFrames.isEmpty() ? null : beforeFrames.get(0));
        Map<String, Integer> latestReplicas = readReplicas(latestTelemetry);
        for (var entry : latestReplicas.entrySet()) {
            String svc = entry.getKey();
            int now = entry.getValue();
            Integer prev = baselineReplicas.get(svc);
            if (prev != null && now < prev) {
                ServiceImpact imp = map.computeIfAbsent(svc, ServiceImpact::new);
                imp.reasons.add("REPLICAS_DROPPED");
                imp.replicasBefore = prev;
                imp.replicasAfter = now;
            }
        }

        // 3. Before vs After serviceGraph edge deltas (propagated caller + callee impact)
        Map<String, EdgeAgg> beforeEdges = aggregateEdges(beforeFrames, canonicalServices);
        Map<String, EdgeAgg> afterEdges = aggregateEdges(afterFrames, canonicalServices);
        for (var entry : afterEdges.entrySet()) {
            EdgeAgg after = entry.getValue();
            EdgeAgg before = beforeEdges.get(entry.getKey());
            double prevErr = before != null ? before.avgErrorPct() : 0.0;
            double curErr = after.avgErrorPct();
            double errDelta = curErr - prevErr;
            if (errDelta >= ERROR_DELTA_THRESHOLD_PCT) {
                for (String endpoint : List.of(after.client, after.server)) {
                    if (isIgnoredServiceEndpoint(endpoint)) continue;
                    ServiceImpact imp = map.computeIfAbsent(endpoint, ServiceImpact::new);
                    imp.reasons.add("EDGE_ERROR_PROPAGATION:" + after.client + "->" + after.server);
                    imp.errorDeltaPct = maxAbs(imp.errorDeltaPct, errDelta);
                }
            }
            Double prevP95 = before != null ? before.avgP95() : null;
            Double curP95 = after.avgP95();
            if (prevP95 != null && curP95 != null && isLatencyRegression(prevP95, curP95)) {
                double delta = curP95 - prevP95;
                // Only attribute pure latency jump to caller (and callee if already impacted) so client thread contention never blames healthy sibling servers.
                if (!isIgnoredServiceEndpoint(after.client)) {
                    ServiceImpact imp = map.computeIfAbsent(after.client, ServiceImpact::new);
                    imp.reasons.add("EDGE_LATENCY_DEGRADATION:" + after.client + "->" + after.server);
                    imp.p95DeltaMs = maxAbs(imp.p95DeltaMs, delta);
                }
                if (!isIgnoredServiceEndpoint(after.server) && map.containsKey(after.server)) {
                    ServiceImpact imp = map.get(after.server);
                    imp.reasons.add("EDGE_LATENCY_DEGRADATION:" + after.client + "->" + after.server);
                    imp.p95DeltaMs = maxAbs(imp.p95DeltaMs, delta);
                }
            }
        }

        // 4. Before vs After probe per-route deltas
        Map<String, RouteAgg> beforeRoutes = aggregateProbeRoutes(beforeFrames);
        Map<String, RouteAgg> afterRoutes = aggregateProbeRoutes(afterFrames);
        for (var entry : afterRoutes.entrySet()) {
            String svc = entry.getKey();
            if (isIgnoredServiceEndpoint(svc)) continue;
            RouteAgg after = entry.getValue();
            RouteAgg before = beforeRoutes.get(svc);
            double prevErr = before != null ? before.avgErrorPct() : 0.0;
            double errDelta = after.avgErrorPct() - prevErr;
            if (errDelta >= ERROR_DELTA_THRESHOLD_PCT) {
                ServiceImpact imp = map.computeIfAbsent(svc, ServiceImpact::new);
                imp.reasons.add("PROBE_ERROR_SPIKE");
                imp.errorDeltaPct = maxAbs(imp.errorDeltaPct, errDelta);
            }
            Double prevP95 = before != null ? before.avgP95() : null;
            Double curP95 = after.avgP95();
            if (prevP95 != null && curP95 != null && isLatencyRegression(prevP95, curP95)) {
                ServiceImpact imp = map.computeIfAbsent(svc, ServiceImpact::new);
                imp.reasons.add("PROBE_LATENCY_SPIKE");
                imp.p95DeltaMs = maxAbs(imp.p95DeltaMs, curP95 - prevP95);
            }
        }

        // 5. Latest telemetry error spans (catches upstream caller returning 5xx when downstream stops/pauses)
        if (latestTelemetry != null && latestTelemetry.path("spans").isArray()) {
            Map<String, int[]> spanCounts = new LinkedHashMap<>();
            for (JsonNode span : latestTelemetry.path("spans")) {
                String svc = normalizeServiceName(span.path("runtimeService").asText(""), canonicalServices);
                if (isIgnoredServiceEndpoint(svc)) continue;
                int[] counts = spanCounts.computeIfAbsent(svc, k -> new int[2]);
                counts[0]++;
                boolean isErr = "ERROR".equalsIgnoreCase(span.path("spanStatus").asText(""))
                        || span.path("circuitOpen").asBoolean(false)
                        || span.path("httpStatusCode").asInt(0) >= 500;
                if (isErr) counts[1]++;
            }
            for (var entry : spanCounts.entrySet()) {
                int total = entry.getValue()[0];
                int errs = entry.getValue()[1];
                double pct = total > 0 ? (100.0 * errs / total) : 0.0;
                if (pct >= ERROR_DELTA_THRESHOLD_PCT) {
                    ServiceImpact imp = map.computeIfAbsent(entry.getKey(), ServiceImpact::new);
                    imp.reasons.add("ERROR_SPANS_OBSERVED");
                    imp.errorDeltaPct = maxAbs(imp.errorDeltaPct, pct);
                }
            }
        }

        return map;
    }

    private static Set<String> resolveRootCauseTargets(
            JsonNode initialState,
            JsonNode criteria,
            Map<String, String> canonicalServices) {
        Set<String> targets = new TreeSet<>();
        if (initialState != null && initialState.isObject()) {
            if (initialState.path("stoppedServices").isArray()) {
                for (JsonNode s : initialState.path("stoppedServices")) {
                    String svc = s.asText("").trim();
                    if (!svc.isBlank()) targets.add(normalizeServiceName(svc, canonicalServices));
                }
            }
            if (initialState.path("cpuLimits").isObject()) {
                initialState.path("cpuLimits").fields().forEachRemaining(entry -> {
                    String svc = entry.getKey() == null ? "" : entry.getKey().trim();
                    if (!svc.isBlank() && entry.getValue().asInt(100) < 100) {
                        targets.add(normalizeServiceName(svc, canonicalServices));
                    }
                });
            }
        }
        if (targets.isEmpty() && criteria != null && criteria.path("targetChangeAction").isObject()) {
            String svc = criteria.path("targetChangeAction").path("service").asText("").trim();
            if (!svc.isBlank()) targets.add(normalizeServiceName(svc, canonicalServices));
        }
        return targets;
    }

    private static List<String> collectMissingTargetLabels(List<JsonNode> targetSpecs, List<JsonNode> confirmedActions) {
        if (targetSpecs.isEmpty()) return List.of();
        List<String> missing = new ArrayList<>();
        for (JsonNode spec : targetSpecs) {
            String wantedAction = spec.path("action").asText("").trim().toUpperCase(Locale.ROOT);
            String wantedService = spec.path("service").asText("").trim();
            boolean found = false;
            for (JsonNode a : confirmedActions) {
                boolean actionMatch = wantedAction.isBlank() || wantedAction.equalsIgnoreCase(a.path("action").asText(""));
                boolean svcMatch = wantedService.isBlank() || wantedService.equals(a.path("service").asText(""));
                if (actionMatch && svcMatch) {
                    found = true;
                    break;
                }
            }
            if (!found) {
                missing.add((wantedAction.isBlank() ? "" : wantedAction + " ") + wantedService);
            }
        }
        return missing;
    }

    private static void attachTierEvaluation(
            ObjectNode impactNode,
            JsonNode prediction,
            Set<String> targetServicesLower,
            Set<String> effectiveObserved,
            List<String> tp,
            WindowSplit split,
            JsonNode latestTelemetry,
            Map<String, String> canonicalServices) {
        Set<String> predDirect = new TreeSet<>();
        for (JsonNode n : prediction.path("directServices")) {
            String s = normalizeServiceName(n.asText(""), canonicalServices);
            if (!s.isBlank()) predDirect.add(s);
        }
        Set<String> predCascading = new TreeSet<>();
        for (JsonNode n : prediction.path("cascadingServices")) {
            String s = normalizeServiceName(n.asText(""), canonicalServices);
            if (!s.isBlank() && !predDirect.contains(s)) predCascading.add(s);
        }
        if (predDirect.isEmpty() && predCascading.isEmpty()) return;

        // Observed Hop 1 = any affected service that directly called a target service in observed frames.
        Set<String> observedDirect = new TreeSet<>();
        List<JsonNode> allFrames = new ArrayList<>();
        allFrames.addAll(split.before());
        allFrames.addAll(split.after());
        if (latestTelemetry != null && latestTelemetry.isObject()) allFrames.add(latestTelemetry);
        for (JsonNode frame : allFrames) {
            for (JsonNode sg : frame.path("serviceGraph")) {
                String client = normalizeServiceName(sg.path("client").asText(""), canonicalServices);
                String server = normalizeServiceName(sg.path("server").asText(""), canonicalServices);
                if (effectiveObserved.contains(client) && targetServicesLower.contains(server.toLowerCase(Locale.ROOT))) {
                    observedDirect.add(client);
                }
            }
            for (JsonNode edge : frame.path("interactions")) {
                String client = normalizeServiceName(edge.path("fromService").asText(""), canonicalServices);
                String server = normalizeServiceName(edge.path("toService").asText(""), canonicalServices);
                if (effectiveObserved.contains(client) && targetServicesLower.contains(server.toLowerCase(Locale.ROOT))) {
                    observedDirect.add(client);
                }
            }
        }
        Set<String> observedCascading = new TreeSet<>();
        for (String svc : effectiveObserved) {
            if (!observedDirect.contains(svc)) observedCascading.add(svc);
        }
        List<String> directCorrect = predDirect.stream().filter(observedDirect::contains).sorted().toList();
        List<String> cascadingCorrect = predCascading.stream().filter(observedCascading::contains).sorted().toList();
        List<String> tierSwapped = tp.stream()
                .filter(svc -> (predDirect.contains(svc) && observedCascading.contains(svc))
                        || (predCascading.contains(svc) && observedDirect.contains(svc)))
                .sorted()
                .toList();
        int gradedTp = directCorrect.size() + cascadingCorrect.size() + tierSwapped.size();
        double tierAccuracy = gradedTp > 0 ? round4((double) (directCorrect.size() + cascadingCorrect.size()) / gradedTp) : 0.0;

        ObjectNode tierNode = impactNode.putObject("tierEvaluation");
        ArrayNode dObs = tierNode.putArray("directObserved");
        observedDirect.forEach(dObs::add);
        ArrayNode cObs = tierNode.putArray("cascadingObserved");
        observedCascading.forEach(cObs::add);
        ArrayNode dOk = tierNode.putArray("directCorrect");
        directCorrect.forEach(dOk::add);
        ArrayNode cOk = tierNode.putArray("cascadingCorrect");
        cascadingCorrect.forEach(cOk::add);
        ArrayNode swapped = tierNode.putArray("tierSwapped");
        tierSwapped.forEach(swapped::add);
        tierNode.put("tierAccuracy", tierAccuracy);
    }

    private static List<RuleSpec> extractRuleSpecs(JsonNode criteria, JsonNode initialState, boolean predictionRequired, boolean isRootCauseMode, List<JsonNode> requiredImpactTargets) {
        List<RuleSpec> specs = new ArrayList<>();
        if (criteria == null || !criteria.isObject()) return specs;

        if (criteria.hasNonNull("maxErrorRatePercent")) {
            double v = criteria.path("maxErrorRatePercent").asDouble();
            specs.add(new RuleSpec("Global error rate <= " + formatNum(v) + "%", "ERROR_RATE", "ALL", "LTE", v));
        }
        if (criteria.hasNonNull("maxP95Ms")) {
            double v = criteria.path("maxP95Ms").asDouble();
            specs.add(new RuleSpec("Global p95 latency <= " + formatNum(v) + " ms", "P95_MS", "ALL", "LTE", v));
        }
        if (criteria.path("requiredTraceEdge").isObject()) {
            String from = criteria.path("requiredTraceEdge").path("from").asText("").trim();
            String to = criteria.path("requiredTraceEdge").path("to").asText("").trim();
            if (!from.isBlank() && !to.isBlank()) {
                specs.add(new RuleSpec("Observed trace " + from + " -> " + to, "TRACE_EDGE", from + "->" + to, "GTE", 1.0));
            }
        }
        if (criteria.path("minReplicas").isArray()) {
            for (JsonNode rep : criteria.path("minReplicas")) {
                String svc = rep.path("service").asText("").trim();
                int count = rep.path("count").asInt(0);
                if (!svc.isBlank() && count > 0) {
                    specs.add(new RuleSpec("Replicas(" + svc + ") >= " + count, "REPLICAS", svc, "GTE", count));
                }
            }
        }
        boolean hasExplicitF1Rule = false;
        boolean hasExplicitLoadRule = false;
        if (criteria.path("rules").isArray()) {
            for (JsonNode r : criteria.path("rules")) {
                if (!r.isObject()) continue;
                String metric = r.path("metric").asText("").trim().toUpperCase(Locale.ROOT);
                String target = r.path("target").asText("ALL").trim();
                String op = r.path("operator").asText("LTE").trim().toUpperCase(Locale.ROOT);
                if (metric.isBlank() || !r.path("threshold").isNumber()) continue;
                double threshold = r.path("threshold").asDouble();
                String label = r.path("label").asText("").trim();
                if (label.isBlank()) {
                    label = metric + "(" + target + ") " + opSymbol(op) + " " + formatNum(threshold);
                }
                if ("IMPACT_F1".equals(metric)) hasExplicitF1Rule = true;
                if ("LOAD_RPS".equals(metric)) hasExplicitLoadRule = true;
                specs.add(new RuleSpec(label, metric, target, op, threshold));
            }
        }
        Integer requiredLoadRps = resolveRequiredLoadRps(criteria, initialState);
        if (requiredLoadRps != null && !hasExplicitLoadRule) {
            specs.add(new RuleSpec("Active load >= " + requiredLoadRps + " RPS", "LOAD_RPS", "ALL", "GTE", requiredLoadRps));
        }
        if (initialState != null && initialState.path("stoppedServices").isArray() && !initialState.path("stoppedServices").isEmpty()) {
            Set<String> existingReplicaTargets = new HashSet<>();
            for (RuleSpec existing : specs) {
                if ("REPLICAS".equals(existing.metric) && existing.target != null) {
                    existingReplicaTargets.add(existing.target.trim().toLowerCase(Locale.ROOT));
                }
            }
            for (JsonNode s : initialState.path("stoppedServices")) {
                String svc = s.asText("").trim();
                if (!svc.isBlank() && existingReplicaTargets.add(svc.toLowerCase(Locale.ROOT))) {
                    specs.add(new RuleSpec("Recovered(" + svc + ") >= 1", "REPLICAS", svc, "GTE", 1.0));
                }
            }
        }
        if (initialState != null && initialState.path("cpuLimits").isObject() && !initialState.path("cpuLimits").isEmpty()) {
            Set<String> existingCpuTargets = new HashSet<>();
            for (RuleSpec existing : specs) {
                if ("CPU_QUOTA".equals(existing.metric) && existing.target != null) {
                    existingCpuTargets.add(existing.target.trim().toLowerCase(Locale.ROOT));
                }
            }
            initialState.path("cpuLimits").fields().forEachRemaining(entry -> {
                String svc = entry.getKey() == null ? "" : entry.getKey().trim();
                int pct = entry.getValue().asInt(100);
                if (!svc.isBlank() && pct >= 10 && pct < 100 && existingCpuTargets.add(svc.toLowerCase(Locale.ROOT))) {
                    specs.add(new RuleSpec("CPU Restored(" + svc + ") >= 100%", "CPU_QUOTA", svc, "GTE", 100.0));
                }
            });
        }
        if (requiredImpactTargets != null && !requiredImpactTargets.isEmpty()) {
            specs.add(new RuleSpec(
                    "Required target actions executed (" + requiredImpactTargets.size() + ")",
                    "TARGET_ACTIONS",
                    "TARGETS",
                    "GTE",
                    requiredImpactTargets.size()));
        }
        if ((predictionRequired || criteria.hasNonNull("minImpactF1")) && !hasExplicitF1Rule) {
            double minF1 = criteria.hasNonNull("minImpactF1")
                    ? criteria.path("minImpactF1").asDouble(DEFAULT_MIN_IMPACT_F1)
                    : DEFAULT_MIN_IMPACT_F1;
            String f1Label = isRootCauseMode
                    ? "Root Cause Diagnosis F1 >= " + formatNum(minF1)
                    : "Change Impact F1 >= " + formatNum(minF1);
            specs.add(new RuleSpec(f1Label, "IMPACT_F1", "PREDICTION", "GTE", minF1));
        }
        return specs;
    }

    private static Integer resolveRequiredLoadRps(JsonNode criteria, JsonNode initialState) {
        if (criteria == null || initialState == null || !initialState.isObject()) return null;
        String exType = criteria.path("exerciseType").asText("").trim().toUpperCase(Locale.ROOT);
        if (!"SCALE_UNDER_LOAD".equals(exType)
                && !"CONFIG_REGRESSION".equals(exType)
                && !"CUSTOM".equals(exType)) return null;
        if (!initialState.has("initialLoadRps") || !initialState.get("initialLoadRps").isIntegralNumber()) return null;
        int rps = initialState.get("initialLoadRps").asInt();
        return (rps >= 5 && rps <= 50) ? rps : null;
    }

    private static RuleOutcome evaluateRule(
            RuleSpec spec,
            WindowSplit split,
            List<JsonNode> allFrames,
            JsonNode latestTelemetry,
            List<JsonNode> confirmedActions,
            JsonNode initialState,
            Double f1Score,
            boolean predictionLocked,
            boolean hasChange,
            boolean noUpstreamObserved,
            List<JsonNode> targetSpecs,
            List<JsonNode> matchedChanges,
            List<String> missingTargets,
            Map<String, String> canonicalServices) {
        if ("TARGET_ACTIONS".equals(spec.metric)) {
            int total = targetSpecs.size();
            int done = matchedChanges.size();
            boolean passed = missingTargets.isEmpty() && done >= total;
            String reason = passed
                    ? "Executed all " + done + "/" + total + " required target actions"
                    : "Executed " + done + "/" + total + " target actions (missing: " + String.join(", ", missingTargets) + ")";
            return new RuleOutcome((double) done, passed, reason);
        }
        Double observed = switch (spec.metric) {
            case "IMPACT_F1" -> f1Score;
            case "REPLICAS" -> resolveReplicas(spec.target, latestTelemetry, confirmedActions);
            case "CPU_QUOTA" -> resolveCpuQuotaPercent(spec.target, latestTelemetry, confirmedActions, initialState);
            case "LOAD_RPS" -> resolveLoadRps(latestTelemetry, confirmedActions, initialState);
            case "TRACE_EDGE" -> resolveTraceEdgeObserved(spec.target, latestTelemetry, split, canonicalServices);
            case "ERROR_RATE" -> resolveErrorRate(spec.target, latestTelemetry, split.after(), confirmedActions, canonicalServices);
            case "EDGE_ERROR_RATE" -> resolveEdgeErrorRate(spec.target, latestTelemetry, split.after(), canonicalServices);
            case "P95_MS" -> resolveP95Ms(spec.target, latestTelemetry, split.after(), confirmedActions, canonicalServices);
            case "P95_DELTA_PCT" -> resolveP95DeltaPct(spec.target, split, allFrames, latestTelemetry, confirmedActions, canonicalServices);
            default -> null;
        };

        if ("IMPACT_F1".equals(spec.metric) && observed == null) {
            boolean rootCauseRule = spec.label != null && spec.label.toLowerCase(Locale.ROOT).contains("root cause");
            boolean hasCpuTraps = initialState != null && initialState.path("cpuLimits").isObject() && !initialState.path("cpuLimits").isEmpty();
            boolean hasStoppedTraps = initialState != null && initialState.path("stoppedServices").isArray() && !initialState.path("stoppedServices").isEmpty();
            String msg = !predictionLocked
                    ? (rootCauseRule
                            ? (hasCpuTraps && !hasStoppedTraps
                                    ? "Lock your Root Cause diagnosis before restoring CPU quota"
                                    : "Lock your Root Cause diagnosis before recovering the incident")
                            : "Lock your Change Impact prediction before running the change")
                    : (!hasChange
                            ? (rootCauseRule
                                    ? (hasCpuTraps && hasStoppedTraps
                                            ? "Remediate the diagnosed outage (START) and CPU-throttled service(s) (100% CPU)"
                                            : hasCpuTraps
                                                    ? "Restore CPU quota to 100% on the throttled service(s)"
                                                    : "Run START on the diagnosed service(s) to recover the outage")
                                    : "Apply the required change action(s) to measure real impact")
                            : (noUpstreamObserved
                                    ? "No upstream degradation observed in runtime telemetry — verify Probe API covers target(s) and allow propagation window"
                                    : "Waiting for impact telemetry"));
            return new RuleOutcome(null, false, msg);
        }
        if (observed == null || !Double.isFinite(observed)) {
            return new RuleOutcome(null, false, "No observed samples yet for " + spec.target);
        }
        boolean passed = compare(observed, spec.operator, spec.threshold);
        String reason = "Observed " + formatNum(observed) + " (expected " + opSymbol(spec.operator) + " " + formatNum(spec.threshold) + ")";
        return new RuleOutcome(observed, passed, reason);
    }

    private static Double resolveReplicas(String service, JsonNode latestTelemetry, List<JsonNode> confirmedActions) {
        if (latestTelemetry != null && latestTelemetry.path("services").isArray()) {
            for (JsonNode s : latestTelemetry.path("services")) {
                if (service.equals(s.path("service").asText())) {
                    return s.path("runningReplicas").asDouble();
                }
            }
        }
        for (int i = confirmedActions.size() - 1; i >= 0; i--) {
            JsonNode a = confirmedActions.get(i);
            if (service.equals(a.path("service").asText())) {
                JsonNode repAfter = a.path("result").path("replicasAfter");
                if (repAfter.isNumber()) {
                    return repAfter.asDouble();
                }
                String kind = a.path("action").asText("").trim().toUpperCase(Locale.ROOT);
                if ("START".equals(kind) || "RESUME".equals(kind)) return 1.0;
                if ("STOP".equals(kind) || "PAUSE".equals(kind)) return 0.0;
                if ("SCALE".equals(kind) && a.path("replicas").isNumber()) return a.path("replicas").asDouble();
            }
        }
        return null;
    }

    private static Double resolveLoadRps(JsonNode latestTelemetry, List<JsonNode> confirmedActions, JsonNode initialState) {
        JsonNode lastLoad = null;
        for (int i = confirmedActions.size() - 1; i >= 0; i--) {
            JsonNode a = confirmedActions.get(i);
            if ("SET_LOAD".equalsIgnoreCase(a.path("action").asText(""))) {
                lastLoad = a;
                break;
            }
        }
        Double actionRps = null;
        Instant actionTs = null;
        if (lastLoad != null) {
            if (lastLoad.path("targetRps").isNumber()) {
                actionRps = lastLoad.path("targetRps").asDouble();
            } else if (lastLoad.path("result").path("metricsAfter").path("targetRps").isNumber()) {
                actionRps = lastLoad.path("result").path("metricsAfter").path("targetRps").asDouble();
            }
            actionTs = parseInstant(lastLoad.path("completedAt").asText(lastLoad.path("requestedAt").asText("")));
        }
        Double probeTargetRps = latestTelemetry != null && latestTelemetry.path("probe").path("targetRps").isNumber()
                ? latestTelemetry.path("probe").path("targetRps").asDouble()
                : null;
        Instant telemetryTs = latestTelemetry != null ? parseInstant(latestTelemetry.path("observedAt").asText("")) : null;
        if (actionRps != null && (probeTargetRps == null || (actionTs != null && telemetryTs != null && actionTs.isAfter(telemetryTs)))) {
            return actionRps;
        }
        if (probeTargetRps != null && probeTargetRps > 0) {
            return probeTargetRps;
        }
        if (latestTelemetry != null && initialState != null && initialState.path("initialLoadRps").isNumber()) {
            double initRps = initialState.path("initialLoadRps").asDouble();
            if (initRps > 0) return initRps;
        }
        return null;
    }

    private static void attachScaleSummary(
            ObjectNode out,
            JsonNode criteria,
            JsonNode initialState,
            JsonNode control,
            List<JsonNode> frames,
            JsonNode latestTelemetry,
            List<JsonNode> confirmedActions) {
        ObjectNode summary = out.putObject("scaleSummary");
        if (initialState != null && initialState.path("initialLoadRps").isIntegralNumber()) {
            int reqRps = initialState.path("initialLoadRps").asInt();
            if (reqRps >= 1) summary.put("requiredLoadRps", reqRps);
        }
        Double finalTargetRps = resolveLoadRps(latestTelemetry, confirmedActions, initialState);
        if (finalTargetRps != null && Double.isFinite(finalTargetRps)) {
            summary.put("finalTargetRps", round2(finalTargetRps));
        }
        if (latestTelemetry != null && latestTelemetry.path("probe").path("rps").isNumber()) {
            summary.put("finalActualRps", round2(latestTelemetry.path("probe").path("rps").asDouble()));
        }

        List<JsonNode> scaleActions = confirmedActions.stream()
                .filter(a -> "SCALE".equalsIgnoreCase(a.path("action").asText("")))
                .toList();
        Double p95Before = null;
        Double p95After = null;
        Double errBefore = null;
        Double errAfter = null;
        if (!scaleActions.isEmpty()) {
            JsonNode firstScale = scaleActions.get(0);
            JsonNode lastScale = scaleActions.get(scaleActions.size() - 1);
            Instant firstStart = parseInstant(firstScale.path("requestedAt").asText(""));
            Instant lastEnd = parseInstant(lastScale.path("completedAt").asText(lastScale.path("requestedAt").asText("")));
            // Anchor pre-scale baseline after any earlier SET_LOAD so Before reflects high-load latency before scaling.
            Instant loadFloorTs = null;
            if (firstStart != null) {
                for (JsonNode act : confirmedActions) {
                    if (!"SET_LOAD".equalsIgnoreCase(act.path("action").asText(""))) continue;
                    Instant ts = parseInstant(act.path("completedAt").asText(act.path("requestedAt").asText("")));
                    if (ts != null && !ts.isAfter(firstStart) && (loadFloorTs == null || ts.isAfter(loadFloorTs))) {
                        loadFloorTs = ts;
                    }
                }
            }
            List<JsonNode> beforeFrames = new ArrayList<>();
            List<JsonNode> afterFrames = new ArrayList<>();
            for (JsonNode f : frames) {
                Instant ts = parseInstant(f.path("observedAt").asText(""));
                if (ts == null) continue;
                if (firstStart != null && !ts.isAfter(firstStart) && (loadFloorTs == null || !ts.isBefore(loadFloorTs))) {
                    beforeFrames.add(f);
                } else if (lastEnd != null && !ts.isBefore(lastEnd)) {
                    afterFrames.add(f);
                }
            }
            List<JsonNode> settledAfter = settledAfterFrames(afterFrames, lastEnd);
            p95Before = avgWindowP95("ALL", beforeFrames, Map.of());
            if (p95Before == null && firstScale.path("result").path("metricsBefore").path("p95LatencyMs").isNumber()) {
                p95Before = firstScale.path("result").path("metricsBefore").path("p95LatencyMs").asDouble();
            }
            p95After = avgWindowP95("ALL", settledAfter, Map.of());
            if (p95After == null && latestTelemetry != null && latestTelemetry.path("probe").path("p95Ms").isNumber()) {
                p95After = latestTelemetry.path("probe").path("p95Ms").asDouble();
            }
            if (p95After == null && lastScale.path("result").path("metricsAfter").path("p95LatencyMs").isNumber()) {
                p95After = lastScale.path("result").path("metricsAfter").path("p95LatencyMs").asDouble();
            }
            errBefore = avgWindowErrorPct(beforeFrames);
            if (errBefore == null && firstScale.path("result").path("metricsBefore").path("errorRatePercent").isNumber()) {
                errBefore = firstScale.path("result").path("metricsBefore").path("errorRatePercent").asDouble();
            }
            errAfter = avgWindowErrorPct(settledAfter);
            if (errAfter == null && latestTelemetry != null && latestTelemetry.path("probe").path("errorRatePercent").isNumber()) {
                errAfter = latestTelemetry.path("probe").path("errorRatePercent").asDouble();
            }
            if (errAfter == null && lastScale.path("result").path("metricsAfter").path("errorRatePercent").isNumber()) {
                errAfter = lastScale.path("result").path("metricsAfter").path("errorRatePercent").asDouble();
            }
        } else if (latestTelemetry != null && latestTelemetry.path("probe").isObject()) {
            if (latestTelemetry.path("probe").path("p95Ms").isNumber()) {
                p95After = latestTelemetry.path("probe").path("p95Ms").asDouble();
            }
            if (latestTelemetry.path("probe").path("errorRatePercent").isNumber()) {
                errAfter = latestTelemetry.path("probe").path("errorRatePercent").asDouble();
            }
        }
        if (p95Before != null && Double.isFinite(p95Before)) summary.put("p95BeforeMs", round2(p95Before));
        if (p95After != null && Double.isFinite(p95After)) summary.put("p95AfterMs", round2(p95After));
        if (errBefore != null && Double.isFinite(errBefore)) summary.put("errorRateBeforePct", round2(errBefore));
        if (errAfter != null && Double.isFinite(errAfter)) summary.put("errorRateAfterPct", round2(errAfter));

        ArrayNode targetsArr = summary.putArray("targets");
        if (criteria != null && criteria.path("minReplicas").isArray()) {
            for (JsonNode rep : criteria.path("minReplicas")) {
                String svc = rep.path("service").asText("").trim();
                int reqCount = rep.path("count").asInt(0);
                if (svc.isBlank() || reqCount <= 0) continue;
                Double obs = resolveReplicas(svc, latestTelemetry, confirmedActions);
                ObjectNode tNode = targetsArr.addObject()
                        .put("service", svc)
                        .put("requiredReplicas", reqCount)
                        .put("passed", obs != null && obs >= reqCount);
                if (obs != null) {
                    tNode.put("observedReplicas", (int) Math.round(obs));
                } else {
                    tNode.putNull("observedReplicas");
                }
            }
        }

        int actionsUsed = 0;
        if (control != null && control.path("actions").isArray()) {
            for (JsonNode a : control.path("actions")) {
                if (a.path("systemSetup").asBoolean(false)) continue;
                if ("SET_LOAD".equalsIgnoreCase(a.path("action").asText(""))) continue;
                String st = a.path("status").asText("");
                if ("CONFIRMED".equals(st) || "RUNNING".equals(st) || "PENDING".equals(st)) actionsUsed++;
            }
        }
        summary.put("actionsUsed", actionsUsed);
        if (criteria != null && criteria.path("maxActions").isIntegralNumber() && criteria.path("maxActions").asInt() >= 1) {
            summary.put("maxActions", criteria.path("maxActions").asInt());
        }
        Map<String, Integer> reps = readReplicas(latestTelemetry);
        if (reps.isEmpty()) {
            for (JsonNode a : confirmedActions) {
                if ("SCALE".equalsIgnoreCase(a.path("action").asText(""))) {
                    String s = a.path("service").asText("").trim();
                    int afterRep = a.path("result").path("replicasAfter").asInt(a.path("replicas").asInt(1));
                    if (!s.isBlank()) reps.put(s, afterRep);
                }
            }
        }
        int extraPodsUsed = 0;
        for (int rep : reps.values()) extraPodsUsed += Math.max(0, rep - 1);
        summary.put("extraPodsUsed", extraPodsUsed);
        if (criteria != null && criteria.path("maxExtraReplicas").isIntegralNumber() && criteria.path("maxExtraReplicas").asInt() >= 0) {
            summary.put("maxExtraReplicas", criteria.path("maxExtraReplicas").asInt());
        }
    }

    private static void attachOutageSummary(
            ObjectNode out,
            JsonNode criteria,
            JsonNode initialState,
            JsonNode control,
            List<JsonNode> frames,
            JsonNode latestTelemetry,
            List<JsonNode> confirmedActions) {
        ObjectNode summary = out.putObject("outageSummary");
        List<JsonNode> recoveryActions = confirmedActions.stream()
                .filter(a -> {
                    String kind = a.path("action").asText("").trim().toUpperCase(Locale.ROOT);
                    return "START".equals(kind) || "RESUME".equals(kind);
                })
                .toList();

        Double errBefore = null;
        Double errAfter = null;
        Double p95Before = null;
        Double p95After = null;
        Instant firstFrameTs = null;
        for (JsonNode f : frames) {
            Instant ts = parseInstant(f.path("observedAt").asText(""));
            if (ts != null && (firstFrameTs == null || ts.isBefore(firstFrameTs))) {
                firstFrameTs = ts;
            }
        }
        Instant lastRecoveryEnd = null;
        if (!recoveryActions.isEmpty()) {
            JsonNode firstRec = recoveryActions.get(0);
            JsonNode lastRec = recoveryActions.get(recoveryActions.size() - 1);
            Instant firstStart = parseInstant(firstRec.path("requestedAt").asText(""));
            lastRecoveryEnd = parseInstant(lastRec.path("completedAt").asText(lastRec.path("requestedAt").asText("")));
            List<JsonNode> beforeFrames = new ArrayList<>();
            List<JsonNode> afterFrames = new ArrayList<>();
            for (JsonNode f : frames) {
                Instant ts = parseInstant(f.path("observedAt").asText(""));
                if (ts == null) continue;
                if (firstStart != null && !ts.isAfter(firstStart)) {
                    beforeFrames.add(f);
                } else if (lastRecoveryEnd != null && !ts.isBefore(lastRecoveryEnd)) {
                    afterFrames.add(f);
                }
            }
            List<JsonNode> settledAfter = settledAfterFrames(afterFrames, lastRecoveryEnd);
            errBefore = avgWindowErrorPct(beforeFrames);
            if (errBefore == null && firstRec.path("result").path("metricsBefore").path("errorRatePercent").isNumber()) {
                errBefore = firstRec.path("result").path("metricsBefore").path("errorRatePercent").asDouble();
            }
            errAfter = avgWindowErrorPct(settledAfter);
            if (errAfter == null && latestTelemetry != null && latestTelemetry.path("probe").path("errorRatePercent").isNumber()) {
                errAfter = latestTelemetry.path("probe").path("errorRatePercent").asDouble();
            }
            if (errAfter == null && lastRec.path("result").path("metricsAfter").path("errorRatePercent").isNumber()) {
                errAfter = lastRec.path("result").path("metricsAfter").path("errorRatePercent").asDouble();
            }
            p95Before = avgWindowP95("ALL", beforeFrames, Map.of());
            if (p95Before == null && firstRec.path("result").path("metricsBefore").path("p95LatencyMs").isNumber()) {
                p95Before = firstRec.path("result").path("metricsBefore").path("p95LatencyMs").asDouble();
            }
            p95After = avgWindowP95("ALL", settledAfter, Map.of());
            if (p95After == null && latestTelemetry != null && latestTelemetry.path("probe").path("p95Ms").isNumber()) {
                p95After = latestTelemetry.path("probe").path("p95Ms").asDouble();
            }
            if (p95After == null && lastRec.path("result").path("metricsAfter").path("p95LatencyMs").isNumber()) {
                p95After = lastRec.path("result").path("metricsAfter").path("p95LatencyMs").asDouble();
            }
        } else if (latestTelemetry != null && latestTelemetry.path("probe").isObject()) {
            if (latestTelemetry.path("probe").path("errorRatePercent").isNumber()) {
                errAfter = latestTelemetry.path("probe").path("errorRatePercent").asDouble();
            }
            if (latestTelemetry.path("probe").path("p95Ms").isNumber()) {
                p95After = latestTelemetry.path("probe").path("p95Ms").asDouble();
            }
        }
        if (errBefore != null && Double.isFinite(errBefore)) summary.put("errorRateBeforePct", round2(errBefore));
        if (errAfter != null && Double.isFinite(errAfter)) summary.put("errorRateAfterPct", round2(errAfter));
        if (p95Before != null && Double.isFinite(p95Before)) summary.put("p95BeforeMs", round2(p95Before));
        if (p95After != null && Double.isFinite(p95After)) summary.put("p95AfterMs", round2(p95After));

        Set<String> targetServices = new LinkedHashSet<>();
        if (initialState != null && initialState.path("stoppedServices").isArray()) {
            for (JsonNode s : initialState.path("stoppedServices")) {
                String svc = s.asText("").trim();
                if (!svc.isBlank()) targetServices.add(svc);
            }
        }
        if (targetServices.isEmpty()) {
            for (JsonNode act : recoveryActions) {
                String svc = act.path("service").asText("").trim();
                if (!svc.isBlank()) targetServices.add(svc);
            }
        }
        ArrayNode targetsArr = summary.putArray("targets");
        boolean allRecovered = !targetServices.isEmpty();
        for (String svc : targetServices) {
            Double obs = resolveReplicas(svc, latestTelemetry, confirmedActions);
            boolean rec = obs != null && obs >= 1.0;
            if (!rec) allRecovered = false;
            ObjectNode tNode = targetsArr.addObject()
                    .put("service", svc)
                    .put("requiredReplicas", 1)
                    .put("recovered", rec);
            if (obs != null) {
                tNode.put("observedReplicas", (int) Math.round(obs));
            } else {
                tNode.putNull("observedReplicas");
            }
        }

        int actionsUsed = 0;
        if (control != null && control.path("actions").isArray()) {
            for (JsonNode a : control.path("actions")) {
                if (a.path("systemSetup").asBoolean(false)) continue;
                if ("SET_LOAD".equalsIgnoreCase(a.path("action").asText(""))) continue;
                String st = a.path("status").asText("");
                if ("CONFIRMED".equals(st) || "RUNNING".equals(st) || "PENDING".equals(st)) actionsUsed++;
            }
        }
        summary.put("actionsUsed", actionsUsed);
        if (criteria != null && criteria.path("maxActions").isIntegralNumber() && criteria.path("maxActions").asInt() >= 1) {
            summary.put("maxActions", criteria.path("maxActions").asInt());
        }
        if (allRecovered && lastRecoveryEnd != null) {
            Instant startAnchor = firstFrameTs != null
                    ? firstFrameTs
                    : parseInstant(recoveryActions.get(0).path("requestedAt").asText(""));
            if (startAnchor != null) {
                long secs = Math.max(0L, java.time.Duration.between(startAnchor, lastRecoveryEnd).getSeconds());
                summary.put("mttrSeconds", secs);
            }
        }
    }

    private static Double resolveCpuQuotaPercent(
            String service,
            JsonNode latestTelemetry,
            List<JsonNode> confirmedActions,
            JsonNode initialState) {
        if (latestTelemetry != null && latestTelemetry.path("services").isArray()) {
            for (JsonNode s : latestTelemetry.path("services")) {
                if (service.equals(s.path("service").asText()) && s.path("cpuQuotaPercent").isNumber()) {
                    return s.path("cpuQuotaPercent").asDouble();
                }
            }
        }
        for (int i = confirmedActions.size() - 1; i >= 0; i--) {
            JsonNode a = confirmedActions.get(i);
            if (service.equals(a.path("service").asText())
                    && "THROTTLE_CPU".equalsIgnoreCase(a.path("action").asText(""))) {
                JsonNode afterPct = a.path("result").path("metricsAfter").path("cpuPercent");
                if (afterPct.isNumber()) return afterPct.asDouble();
                if (a.path("cpuPercent").isNumber()) return a.path("cpuPercent").asDouble();
            }
        }
        if (initialState != null && initialState.path("cpuLimits").isObject()
                && initialState.path("cpuLimits").path(service).isNumber()) {
            return initialState.path("cpuLimits").path(service).asDouble();
        }
        return null;
    }

    private static void attachCpuSummary(
            ObjectNode out,
            JsonNode criteria,
            JsonNode initialState,
            JsonNode control,
            List<JsonNode> frames,
            JsonNode latestTelemetry,
            List<JsonNode> confirmedActions) {
        ObjectNode summary = out.putObject("cpuSummary");
        if (initialState != null && initialState.path("initialLoadRps").isIntegralNumber()) {
            int reqRps = initialState.path("initialLoadRps").asInt();
            if (reqRps >= 1) summary.put("requiredLoadRps", reqRps);
        }
        Double finalTargetRps = resolveLoadRps(latestTelemetry, confirmedActions, initialState);
        if (finalTargetRps != null && Double.isFinite(finalTargetRps)) {
            summary.put("finalTargetRps", round2(finalTargetRps));
        }
        if (latestTelemetry != null && latestTelemetry.path("probe").path("rps").isNumber()) {
            summary.put("finalActualRps", round2(latestTelemetry.path("probe").path("rps").asDouble()));
        }

        List<JsonNode> cpuActions = confirmedActions.stream()
                .filter(a -> "THROTTLE_CPU".equalsIgnoreCase(a.path("action").asText("")))
                .toList();
        Double p95Before = null;
        Double p95After = null;
        Double errBefore = null;
        Double errAfter = null;
        Instant firstFrameTs = null;
        for (JsonNode f : frames) {
            Instant ts = parseInstant(f.path("observedAt").asText(""));
            if (ts != null && (firstFrameTs == null || ts.isBefore(firstFrameTs))) {
                firstFrameTs = ts;
            }
        }
        Instant lastCpuEnd = null;
        if (!cpuActions.isEmpty()) {
            JsonNode firstCpu = cpuActions.get(0);
            JsonNode lastCpu = cpuActions.get(cpuActions.size() - 1);
            Instant firstStart = parseInstant(firstCpu.path("requestedAt").asText(""));
            lastCpuEnd = parseInstant(lastCpu.path("completedAt").asText(lastCpu.path("requestedAt").asText("")));
            List<JsonNode> beforeFrames = new ArrayList<>();
            List<JsonNode> afterFrames = new ArrayList<>();
            for (JsonNode f : frames) {
                Instant ts = parseInstant(f.path("observedAt").asText(""));
                if (ts == null) continue;
                if (firstStart != null && !ts.isAfter(firstStart)) {
                    beforeFrames.add(f);
                } else if (lastCpuEnd != null && !ts.isBefore(lastCpuEnd)) {
                    afterFrames.add(f);
                }
            }
            List<JsonNode> settledAfter = settledAfterFrames(afterFrames, lastCpuEnd);
            p95Before = avgWindowP95("ALL", beforeFrames, Map.of());
            if (p95Before == null && firstCpu.path("result").path("metricsBefore").path("p95LatencyMs").isNumber()) {
                p95Before = firstCpu.path("result").path("metricsBefore").path("p95LatencyMs").asDouble();
            }
            p95After = avgWindowP95("ALL", settledAfter, Map.of());
            if (p95After == null && latestTelemetry != null && latestTelemetry.path("probe").path("p95Ms").isNumber()) {
                p95After = latestTelemetry.path("probe").path("p95Ms").asDouble();
            }
            if (p95After == null && lastCpu.path("result").path("metricsAfter").path("p95LatencyMs").isNumber()) {
                p95After = lastCpu.path("result").path("metricsAfter").path("p95LatencyMs").asDouble();
            }
            errBefore = avgWindowErrorPct(beforeFrames);
            if (errBefore == null && firstCpu.path("result").path("metricsBefore").path("errorRatePercent").isNumber()) {
                errBefore = firstCpu.path("result").path("metricsBefore").path("errorRatePercent").asDouble();
            }
            errAfter = avgWindowErrorPct(settledAfter);
            if (errAfter == null && latestTelemetry != null && latestTelemetry.path("probe").path("errorRatePercent").isNumber()) {
                errAfter = latestTelemetry.path("probe").path("errorRatePercent").asDouble();
            }
            if (errAfter == null && lastCpu.path("result").path("metricsAfter").path("errorRatePercent").isNumber()) {
                errAfter = lastCpu.path("result").path("metricsAfter").path("errorRatePercent").asDouble();
            }
        } else if (latestTelemetry != null && latestTelemetry.path("probe").isObject()) {
            if (latestTelemetry.path("probe").path("p95Ms").isNumber()) {
                p95After = latestTelemetry.path("probe").path("p95Ms").asDouble();
            }
            if (latestTelemetry.path("probe").path("errorRatePercent").isNumber()) {
                errAfter = latestTelemetry.path("probe").path("errorRatePercent").asDouble();
            }
        }
        if (p95Before != null && Double.isFinite(p95Before)) summary.put("p95BeforeMs", round2(p95Before));
        if (p95After != null && Double.isFinite(p95After)) summary.put("p95AfterMs", round2(p95After));
        if (errBefore != null && Double.isFinite(errBefore)) summary.put("errorRateBeforePct", round2(errBefore));
        if (errAfter != null && Double.isFinite(errAfter)) summary.put("errorRateAfterPct", round2(errAfter));

        Map<String, Integer> plantedCpu = new LinkedHashMap<>();
        if (initialState != null && initialState.path("cpuLimits").isObject()) {
            initialState.path("cpuLimits").fields().forEachRemaining(entry -> {
                String svc = entry.getKey() == null ? "" : entry.getKey().trim();
                int pct = entry.getValue().asInt(100);
                if (!svc.isBlank() && pct >= 10 && pct < 100) {
                    plantedCpu.put(svc, pct);
                }
            });
        }
        if (plantedCpu.isEmpty()) {
            for (JsonNode act : cpuActions) {
                String svc = act.path("service").asText("").trim();
                int pct = act.path("cpuPercent").asInt(100);
                if (!svc.isBlank()) plantedCpu.putIfAbsent(svc, pct);
            }
        }
        ArrayNode targetsArr = summary.putArray("targets");
        boolean allRestored = !plantedCpu.isEmpty();
        for (var entry : plantedCpu.entrySet()) {
            String svc = entry.getKey();
            int initPct = entry.getValue();
            Double obs = resolveCpuQuotaPercent(svc, latestTelemetry, confirmedActions, initialState);
            boolean restored = obs != null && obs >= 100.0;
            if (!restored) allRestored = false;
            ObjectNode tNode = targetsArr.addObject()
                    .put("service", svc)
                    .put("initialCpuPercent", initPct)
                    .put("restored", restored);
            if (obs != null) {
                tNode.put("observedCpuPercent", (int) Math.round(obs));
            } else {
                tNode.putNull("observedCpuPercent");
            }
        }

        int actionsUsed = 0;
        if (control != null && control.path("actions").isArray()) {
            for (JsonNode a : control.path("actions")) {
                if (a.path("systemSetup").asBoolean(false)) continue;
                if ("SET_LOAD".equalsIgnoreCase(a.path("action").asText(""))) continue;
                String st = a.path("status").asText("");
                if ("CONFIRMED".equals(st) || "RUNNING".equals(st) || "PENDING".equals(st)) actionsUsed++;
            }
        }
        summary.put("actionsUsed", actionsUsed);
        if (criteria != null && criteria.path("maxActions").isIntegralNumber() && criteria.path("maxActions").asInt() >= 1) {
            summary.put("maxActions", criteria.path("maxActions").asInt());
        }
        if (allRestored && lastCpuEnd != null) {
            Instant startAnchor = firstFrameTs != null
                    ? firstFrameTs
                    : parseInstant(cpuActions.get(0).path("requestedAt").asText(""));
            if (startAnchor != null) {
                long secs = Math.max(0L, java.time.Duration.between(startAnchor, lastCpuEnd).getSeconds());
                summary.put("mttrSeconds", secs);
            }
        }
    }

    private static Double avgWindowErrorPct(List<JsonNode> frames) {
        if (frames.isEmpty()) return null;
        double sum = 0;
        int count = 0;
        for (JsonNode f : frames) {
            if (f.path("probe").path("errorRatePercent").isNumber()) {
                sum += f.path("probe").path("errorRatePercent").asDouble();
                count++;
            }
        }
        return count > 0 ? sum / count : null;
    }

    private static Double resolveTraceEdgeObserved(String edgeTarget, JsonNode latestTelemetry, WindowSplit split, Map<String, String> canonicalServices) {
        String[] parts = edgeTarget.split("->");
        if (parts.length != 2) return 0.0;
        String from = normalizeServiceName(parts[0], canonicalServices);
        String to = normalizeServiceName(parts[1], canonicalServices);
        if (hasTraceEdgeInFrame(latestTelemetry, from, to, canonicalServices)) {
            return 1.0;
        }
        for (JsonNode frame : split.after()) {
            if (hasTraceEdgeInFrame(frame, from, to, canonicalServices)) return 1.0;
        }
        // When target service is PAUSED/STOPPED it stops emitting server spans (so post-fault OTel logs caller -> unknown); baseline frames prove the edge was exercised.
        for (JsonNode frame : split.before()) {
            if (hasTraceEdgeInFrame(frame, from, to, canonicalServices)) return 1.0;
        }
        return 0.0;
    }

    private static boolean hasTraceEdgeInFrame(JsonNode frame, String from, String to, Map<String, String> canonicalServices) {
        if (frame == null) return false;
        for (JsonNode edge : frame.path("interactions")) {
            if (from.equals(normalizeServiceName(edge.path("fromService").asText(), canonicalServices))
                    && to.equals(normalizeServiceName(edge.path("toService").asText(), canonicalServices))) {
                return true;
            }
        }
        for (JsonNode sg : frame.path("serviceGraph")) {
            if (sg.path("stale").asBoolean(false)) continue;
            if (from.equals(normalizeServiceName(sg.path("client").asText(), canonicalServices))
                    && to.equals(normalizeServiceName(sg.path("server").asText(), canonicalServices))
                    && sg.path("rps").asDouble(0) > 0) {
                return true;
            }
        }
        return false;
    }

    private static boolean isGlobalTarget(String target) {
        if (target == null || target.isBlank()) return true;
        String trimmed = target.trim();
        return "ALL".equalsIgnoreCase(trimmed)
                || "gateway".equalsIgnoreCase(trimmed)
                || "*".equals(trimmed);
    }

    private static boolean routeMatchesService(String target, String routeService, Map<String, String> canonicalServices) {
        if (target == null || routeService == null) return false;
        if (target.equalsIgnoreCase(routeService)) return true;
        return normalizeServiceName(target, canonicalServices)
                .equals(normalizeServiceName(routeService, canonicalServices));
    }

    private static Double resolveErrorRate(String target, JsonNode latestTelemetry, List<JsonNode> afterFrames, List<JsonNode> confirmedActions, Map<String, String> canonicalServices) {
        if (target.contains("->")) {
            return resolveEdgeErrorRate(target, latestTelemetry, afterFrames, canonicalServices);
        }
        if (isGlobalTarget(target)) {
            if (latestTelemetry != null && latestTelemetry.path("probe").isObject()
                    && latestTelemetry.path("probe").path("requests").asInt(0) > 0) {
                return latestTelemetry.path("probe").path("errorRatePercent").asDouble();
            }
            if (!confirmedActions.isEmpty()) {
                JsonNode lastAfter = confirmedActions.get(confirmedActions.size() - 1).path("result").path("metricsAfter");
                if (lastAfter.path("errorRatePercent").isNumber()) {
                    return lastAfter.path("errorRatePercent").asDouble();
                }
            }
            return spanErrorRate(null, latestTelemetry, canonicalServices);
        }
        if (latestTelemetry != null && latestTelemetry.path("probe").path("routes").isArray()) {
            double reqs = 0, errs = 0;
            for (JsonNode r : latestTelemetry.path("probe").path("routes")) {
                if (routeMatchesService(target, r.path("service").asText(""), canonicalServices)) {
                    reqs += r.path("requests").asDouble(0);
                    errs += r.path("errors").asDouble(0);
                }
            }
            if (reqs > 0) return (100.0 * errs) / reqs;
        }
        return spanErrorRate(target, latestTelemetry, canonicalServices);
    }

    private static Double resolveEdgeErrorRate(String edgeTarget, JsonNode latestTelemetry, List<JsonNode> afterFrames, Map<String, String> canonicalServices) {
        String[] parts = edgeTarget.split("->");
        if (parts.length != 2) return null;
        String key = normalizeServiceName(parts[0], canonicalServices) + "->" + normalizeServiceName(parts[1], canonicalServices);
        Map<String, EdgeAgg> agg = aggregateEdges(afterFrames, canonicalServices);
        if (agg.containsKey(key)) return agg.get(key).avgErrorPct();
        if (latestTelemetry != null && latestTelemetry.path("serviceGraph").isArray()) {
            for (JsonNode sg : latestTelemetry.path("serviceGraph")) {
                if (sg.path("stale").asBoolean(false)) continue;
                String sgKey = normalizeServiceName(sg.path("client").asText(""), canonicalServices) + "->"
                        + normalizeServiceName(sg.path("server").asText(""), canonicalServices);
                if (key.equals(sgKey) && sg.path("errorRatePercent").isNumber()) {
                    return sg.path("errorRatePercent").asDouble();
                }
            }
        }
        return null;
    }

    private static Double resolveP95Ms(String target, JsonNode latestTelemetry, List<JsonNode> afterFrames, List<JsonNode> confirmedActions, Map<String, String> canonicalServices) {
        if (target.contains("->")) {
            String[] parts = target.split("->");
            if (parts.length != 2) return null;
            String key = normalizeServiceName(parts[0], canonicalServices) + "->" + normalizeServiceName(parts[1], canonicalServices);
            Map<String, EdgeAgg> agg = aggregateEdges(afterFrames, canonicalServices);
            if (agg.containsKey(key) && agg.get(key).avgP95() != null) return agg.get(key).avgP95();
            if (latestTelemetry != null && latestTelemetry.path("serviceGraph").isArray()) {
                for (JsonNode sg : latestTelemetry.path("serviceGraph")) {
                    if (sg.path("stale").asBoolean(false)) continue;
                    String sgKey = normalizeServiceName(sg.path("client").asText(""), canonicalServices) + "->"
                            + normalizeServiceName(sg.path("server").asText(""), canonicalServices);
                    if (key.equals(sgKey) && sg.path("p95Ms").isNumber()) return sg.path("p95Ms").asDouble();
                }
            }
            return null;
        }
        if (isGlobalTarget(target)) {
            if (latestTelemetry != null && latestTelemetry.path("probe").isObject()
                    && latestTelemetry.path("probe").path("p95Ms").isNumber()) {
                return latestTelemetry.path("probe").path("p95Ms").asDouble();
            }
            if (!confirmedActions.isEmpty()) {
                JsonNode lastAfter = confirmedActions.get(confirmedActions.size() - 1).path("result").path("metricsAfter");
                if (lastAfter.path("p95LatencyMs").isNumber()) {
                    return lastAfter.path("p95LatencyMs").asDouble();
                }
            }
            return spanP95Ms(null, latestTelemetry, canonicalServices);
        }
        if (latestTelemetry != null && latestTelemetry.path("probe").path("routes").isArray()) {
            double maxP95 = -1;
            for (JsonNode r : latestTelemetry.path("probe").path("routes")) {
                if (routeMatchesService(target, r.path("service").asText(""), canonicalServices) && r.path("p95Ms").isNumber()) {
                    maxP95 = Math.max(maxP95, r.path("p95Ms").asDouble());
                }
            }
            if (maxP95 >= 0) return maxP95;
        }
        return spanP95Ms(target, latestTelemetry, canonicalServices);
    }

    private static Double resolveP95DeltaPct(
            String target,
            WindowSplit split,
            List<JsonNode> allFrames,
            JsonNode latestTelemetry,
            List<JsonNode> confirmedActions,
            Map<String, String> canonicalServices) {
        Double beforeP95 = avgWindowP95(target, split.before(), canonicalServices);
        Double afterP95 = null;
        // For multi-step remediations, compare baseline before the first action against steady state after the last action.
        if (confirmedActions.size() > 1 && allFrames != null && !allFrames.isEmpty()) {
            JsonNode lastAction = confirmedActions.get(confirmedActions.size() - 1);
            Instant lastEnd = parseInstant(lastAction.path("completedAt").asText(""));
            if (lastEnd == null) lastEnd = parseInstant(lastAction.path("requestedAt").asText(""));
            if (lastEnd != null) {
                List<JsonNode> postLast = new ArrayList<>();
                for (JsonNode f : allFrames) {
                    Instant ts = parseInstant(f.path("observedAt").asText(""));
                    if (ts != null && !ts.isBefore(lastEnd)) {
                        postLast.add(f);
                    }
                }
                if (!postLast.isEmpty()) {
                    afterP95 = avgWindowP95(target, postLast, canonicalServices);
                }
            }
        }
        if (afterP95 == null) {
            afterP95 = avgWindowP95(target, split.after(), canonicalServices);
        }
        if (afterP95 == null && latestTelemetry != null && latestTelemetry.isObject()) {
            afterP95 = avgWindowP95(target, List.of(latestTelemetry), canonicalServices);
        }
        if ((beforeP95 == null || afterP95 == null) && !confirmedActions.isEmpty()) {
            JsonNode first = confirmedActions.get(0).path("result");
            JsonNode last = confirmedActions.get(confirmedActions.size() - 1).path("result");
            if (beforeP95 == null && first.path("metricsBefore").path("p95LatencyMs").isNumber()) {
                beforeP95 = first.path("metricsBefore").path("p95LatencyMs").asDouble();
            }
            if (afterP95 == null && last.path("metricsAfter").path("p95LatencyMs").isNumber()) {
                afterP95 = last.path("metricsAfter").path("p95LatencyMs").asDouble();
            }
        }
        if (beforeP95 == null || afterP95 == null || beforeP95 <= 0.0) return null;
        return ((afterP95 - beforeP95) / beforeP95) * 100.0;
    }

    // Skip transient post-action rolling-window frames so After metrics align with settled SLA telemetry.
    private static List<JsonNode> settledAfterFrames(List<JsonNode> afterFrames, Instant lastActionEnd) {
        if (afterFrames == null || afterFrames.size() <= 3) return afterFrames == null ? List.of() : afterFrames;
        List<JsonNode> sorted = new ArrayList<>(afterFrames);
        sorted.sort(Comparator.comparing(f -> {
            Instant ts = parseInstant(f.path("observedAt").asText(""));
            return ts == null ? Instant.EPOCH : ts;
        }));
        if (lastActionEnd != null) {
            Instant settleCutoff = lastActionEnd.plusSeconds(8);
            List<JsonNode> settled = sorted.stream()
                    .filter(f -> {
                        Instant ts = parseInstant(f.path("observedAt").asText(""));
                        return ts != null && !ts.isBefore(settleCutoff);
                    })
                    .toList();
            if (!settled.isEmpty()) {
                return settled.size() > 3 ? settled.subList(settled.size() - 3, settled.size()) : settled;
            }
        }
        return sorted.subList(sorted.size() - 3, sorted.size());
    }

    private static Double avgWindowP95(String target, List<JsonNode> frames, Map<String, String> canonicalServices) {
        if (frames.isEmpty()) return null;
        List<Double> values = new ArrayList<>();
        for (JsonNode f : frames) {
            if (isGlobalTarget(target)) {
                if (f.path("probe").path("p95Ms").isNumber()) {
                    values.add(f.path("probe").path("p95Ms").asDouble());
                }
            } else if (f.path("probe").path("routes").isArray()) {
                for (JsonNode r : f.path("probe").path("routes")) {
                    if (routeMatchesService(target, r.path("service").asText(""), canonicalServices) && r.path("p95Ms").isNumber()) {
                        values.add(r.path("p95Ms").asDouble());
                    }
                }
            }
        }
        if (values.isEmpty()) return null;
        // Drop a JVM/Spring cold-start outlier in the very first frame if steady-state samples follow.
        if (values.size() >= 3) {
            List<Double> rest = new ArrayList<>(values.subList(1, values.size()));
            Collections.sort(rest);
            double medianRest = rest.get(rest.size() / 2);
            if (medianRest > 0 && values.get(0) > medianRest * 2.5) {
                values = values.subList(1, values.size());
            }
        }
        double sum = 0;
        for (double v : values) sum += v;
        return sum / values.size();
    }

    private static Double spanErrorRate(String service, JsonNode telemetry, Map<String, String> canonicalServices) {
        if (telemetry == null || !telemetry.path("spans").isArray()) return null;
        String expected = service != null ? normalizeServiceName(service, canonicalServices) : null;
        int total = 0, errs = 0;
        for (JsonNode span : telemetry.path("spans")) {
            if (expected != null && !expected.equals(normalizeServiceName(span.path("runtimeService").asText(""), canonicalServices))) continue;
            total++;
            boolean isErr = "ERROR".equalsIgnoreCase(span.path("spanStatus").asText(""))
                    || span.path("circuitOpen").asBoolean(false)
                    || span.path("httpStatusCode").asInt(0) >= 500;
            if (isErr) errs++;
        }
        return total > 0 ? (100.0 * errs / total) : null;
    }

    private static Double spanP95Ms(String service, JsonNode telemetry, Map<String, String> canonicalServices) {
        if (telemetry == null || !telemetry.path("spans").isArray()) return null;
        String expected = service != null ? normalizeServiceName(service, canonicalServices) : null;
        List<Double> ms = new ArrayList<>();
        for (JsonNode span : telemetry.path("spans")) {
            if (expected != null && !expected.equals(normalizeServiceName(span.path("runtimeService").asText(""), canonicalServices))) continue;
            String raw = span.path("durationNanoseconds").asText("");
            if (raw.isBlank()) continue;
            try {
                long ns = Long.parseLong(raw);
                if (ns >= 0) ms.add(ns / 1_000_000.0);
            } catch (NumberFormatException ignored) {}
        }
        if (ms.isEmpty()) return null;
        Collections.sort(ms);
        int idx = Math.max(0, Math.min(ms.size() - 1, (int) Math.ceil(ms.size() * 0.95) - 1));
        return ms.get(idx);
    }

    private static Map<String, Integer> readReplicas(JsonNode telemetry) {
        Map<String, Integer> map = new LinkedHashMap<>();
        if (telemetry == null || !telemetry.path("services").isArray()) return map;
        for (JsonNode s : telemetry.path("services")) {
            String name = s.path("service").asText("").trim();
            if (!name.isBlank()) map.put(name, s.path("runningReplicas").asInt(0));
        }
        return map;
    }

    private static final class EdgeAgg {
        final String client;
        final String server;
        double errSum;
        int errCount;
        double p95Sum;
        int p95Count;

        EdgeAgg(String client, String server) {
            this.client = client;
            this.server = server;
        }

        double avgErrorPct() { return errCount > 0 ? errSum / errCount : 0.0; }
        Double avgP95() { return p95Count > 0 ? p95Sum / p95Count : null; }
    }

    private static Map<String, EdgeAgg> aggregateEdges(List<JsonNode> frames, Map<String, String> canonicalServices) {
        Map<String, EdgeAgg> map = new LinkedHashMap<>();
        for (JsonNode frame : frames) {
            if (!frame.path("serviceGraph").isArray()) continue;
            for (JsonNode sg : frame.path("serviceGraph")) {
                if (sg.path("stale").asBoolean(false)) continue;
                String c = normalizeServiceName(sg.path("client").asText(""), canonicalServices);
                String s = normalizeServiceName(sg.path("server").asText(""), canonicalServices);
                if (c.isBlank() || s.isBlank()) continue;
                EdgeAgg agg = map.computeIfAbsent(c + "->" + s, k -> new EdgeAgg(c, s));
                if (sg.path("errorRatePercent").isNumber()) {
                    agg.errSum += sg.path("errorRatePercent").asDouble();
                    agg.errCount++;
                }
                if (sg.path("p95Ms").isNumber()) {
                    agg.p95Sum += sg.path("p95Ms").asDouble();
                    agg.p95Count++;
                }
            }
        }
        return map;
    }

    private static Map<String, String> buildCanonicalServiceIndex(
            List<JsonNode> confirmedActions,
            List<JsonNode> frames,
            JsonNode latestTelemetry) {
        Set<String> canonical = new LinkedHashSet<>();
        for (JsonNode a : confirmedActions) {
            String svc = a.path("service").asText("").trim();
            if (!svc.isBlank()) canonical.add(svc);
        }
        collectServicesFromFrame(latestTelemetry, canonical);
        for (JsonNode frame : frames) collectServicesFromFrame(frame, canonical);
        Map<String, String> index = new HashMap<>();
        Set<String> ambiguous = new HashSet<>();
        for (String svc : canonical) {
            String norm = alnumLower(svc);
            if (norm.isEmpty()) continue;
            String existing = index.putIfAbsent(norm, svc);
            if (existing != null && !existing.equalsIgnoreCase(svc)) ambiguous.add(norm);
        }
        ambiguous.forEach(index::remove);
        return index;
    }

    private static void collectServicesFromFrame(JsonNode frame, Set<String> out) {
        if (frame == null || !frame.path("services").isArray()) return;
        for (JsonNode s : frame.path("services")) {
            String name = s.path("service").asText("").trim();
            if (!name.isBlank()) out.add(name);
        }
    }

    private static String normalizeServiceName(String raw, Map<String, String> canonicalIndex) {
        if (raw == null) return "";
        String trimmed = raw.trim();
        if (trimmed.isBlank()) return "";
        if (canonicalIndex == null || canonicalIndex.isEmpty()) return trimmed;
        String resolved = canonicalIndex.get(alnumLower(trimmed));
        return resolved != null ? resolved : trimmed;
    }

    private static boolean isIgnoredServiceEndpoint(String endpoint) {
        if (endpoint == null || endpoint.isBlank()) return true;
        String lower = endpoint.trim().toLowerCase(Locale.ROOT);
        // Exclude telemetry collector, unknown spans, and external synthetic actors not selectable in the service picker.
        return "mavis-collector".equals(lower)
                || "unknown".equals(lower)
                || "unknown_service".equals(lower)
                || lower.startsWith("unknown_service:")
                || "user".equals(lower)
                || "client".equals(lower)
                || "browser".equals(lower)
                || "internet".equals(lower)
                || "external".equals(lower)
                || "loadgen".equals(lower)
                || "load-generator".equals(lower)
                || "probe".equals(lower)
                || "mavis-probe".equals(lower)
                || "mavis-scenario".equals(lower);
    }

    private static String alnumLower(String value) {
        StringBuilder sb = new StringBuilder(value.length());
        for (int i = 0; i < value.length(); i++) {
            char c = value.charAt(i);
            if (Character.isLetterOrDigit(c)) sb.append(Character.toLowerCase(c));
        }
        return sb.toString();
    }

    private static final class RouteAgg {
        double errSum;
        int errCount;
        double p95Sum;
        int p95Count;

        double avgErrorPct() { return errCount > 0 ? errSum / errCount : 0.0; }
        Double avgP95() { return p95Count > 0 ? p95Sum / p95Count : null; }
    }

    private static Map<String, RouteAgg> aggregateProbeRoutes(List<JsonNode> frames) {
        Map<String, RouteAgg> map = new LinkedHashMap<>();
        for (JsonNode frame : frames) {
            JsonNode routes = frame.path("probe").path("routes");
            if (!routes.isArray()) continue;
            for (JsonNode r : routes) {
                String svc = r.path("service").asText("").trim();
                if (svc.isBlank()) continue;
                RouteAgg agg = map.computeIfAbsent(svc, k -> new RouteAgg());
                if (r.path("errorRatePercent").isNumber()) {
                    agg.errSum += r.path("errorRatePercent").asDouble();
                    agg.errCount++;
                }
                if (r.path("p95Ms").isNumber()) {
                    agg.p95Sum += r.path("p95Ms").asDouble();
                    agg.p95Count++;
                }
            }
        }
        return map;
    }

    private static boolean isLatencyRegression(double beforeMs, double afterMs) {
        if (!Double.isFinite(beforeMs) || !Double.isFinite(afterMs) || beforeMs <= 0.0) return false;
        return (afterMs - beforeMs) >= P95_ABSOLUTE_JUMP_MS
                && ((afterMs - beforeMs) / beforeMs) >= P95_RELATIVE_JUMP;
    }

    private static boolean compare(double observed, String operator, double threshold) {
        return switch (operator) {
            case "LT" -> observed < threshold;
            case "LTE" -> observed <= threshold;
            case "GT" -> observed > threshold;
            case "GTE" -> observed >= threshold;
            case "EQ" -> Math.abs(observed - threshold) < 1e-6;
            default -> false;
        };
    }

    private static String opSymbol(String op) {
        return switch (op) {
            case "LT" -> "<";
            case "LTE" -> "<=";
            case "GT" -> ">";
            case "GTE" -> ">=";
            case "EQ" -> "=";
            default -> op;
        };
    }

    private static Instant parseInstant(String value) {
        if (value == null || value.isBlank()) return null;
        try {
            return OffsetDateTime.parse(value).toInstant();
        } catch (Exception ignored) {
            try {
                return Instant.parse(value);
            } catch (Exception ignored2) {
                return null;
            }
        }
    }

    private static double maxAbs(Double existing, double candidate) {
        return existing == null || Math.abs(candidate) > Math.abs(existing) ? candidate : existing;
    }

    private static double round2(double v) {
        return Math.round(v * 100.0) / 100.0;
    }

    private static double round4(double v) {
        return Math.round(v * 10_000.0) / 10_000.0;
    }

    private static String formatNum(double v) {
        if (Math.abs(v - Math.rint(v)) < 1e-6) return String.valueOf((long) Math.rint(v));
        return String.format(Locale.ROOT, "%.2f", v);
    }
}
