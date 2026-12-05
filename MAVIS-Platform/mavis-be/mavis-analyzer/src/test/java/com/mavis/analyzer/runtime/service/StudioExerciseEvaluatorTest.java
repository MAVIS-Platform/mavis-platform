package com.mavis.analyzer.runtime.service;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ArrayNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import org.junit.jupiter.api.Test;

import java.util.List;

import static org.junit.jupiter.api.Assertions.*;

class StudioExerciseEvaluatorTest {

    private final ObjectMapper mapper = new ObjectMapper();

    @Test
    void changeImpactComputesExactPrecisionRecallAndF1FromObservedEdgeAndReplicaDeltas() {
        ObjectNode criteria = mapper.createObjectNode();
        criteria.put("exerciseType", "CHANGE_IMPACT");
        criteria.put("predictionRequired", true);
        criteria.put("minImpactF1", 0.7);
        criteria.putObject("targetChangeAction").put("action", "PAUSE").put("service", "payment");

        ObjectNode control = mapper.createObjectNode();
        ObjectNode pred = control.putObject("prediction");
        pred.putArray("predictedServices").add("payment").add("orders").add("catalog");
        pred.put("rationale", "Orders calls payment synchronously");
        pred.put("lockedAt", "2026-11-21T10:00:00Z");

        ArrayNode actions = control.putArray("actions");
        ObjectNode pause = actions.addObject()
                .put("actionId", "a1")
                .put("action", "PAUSE")
                .put("service", "payment")
                .put("status", "CONFIRMED")
                .put("requestedAt", "2026-11-21T10:00:10Z")
                .put("completedAt", "2026-11-21T10:00:12Z");
        pause.putObject("result")
                .put("action", "PAUSE")
                .put("service", "payment")
                .put("replicasBefore", 1)
                .put("replicasAfter", 0)
                .put("confirmed", true);

        ObjectNode beforeFrame = frame("2026-11-21T10:00:05Z", 1, 1, 0.0, 25.0, 0.0, 18.0);
        ObjectNode afterFrame = frame("2026-11-21T10:00:20Z", 1, 0, 80.0, 420.0, 75.0, 390.0);

        ObjectNode eval = StudioExerciseEvaluator.evaluate(mapper, criteria, control, afterFrame, List.of(beforeFrame, afterFrame));

        assertTrue(eval.path("predictionLocked").asBoolean());
        assertTrue(eval.path("evaluated").asBoolean());
        // Observed: orders + payment (catalog unaffected -> 1 FP, 2 TP, 0 FN)
        assertEquals(2, eval.path("impact").path("truePositives").size());
        assertEquals(1, eval.path("impact").path("falsePositives").size());
        assertEquals("catalog", eval.path("impact").path("falsePositives").get(0).asText());
        assertEquals(0, eval.path("impact").path("falseNegatives").size());
        // precision = 2/3 = 0.6667, recall = 2/2 = 1.0, f1 = 4/5 = 0.8
        assertEquals(0.6667, eval.path("impact").path("precision").asDouble(), 0.001);
        assertEquals(1.0, eval.path("impact").path("recall").asDouble(), 0.001);
        assertEquals(0.8, eval.path("impact").path("f1Score").asDouble(), 0.001);
        assertTrue(eval.path("passed").asBoolean());
        assertEquals(100, eval.path("autoScorePercent").asInt());
    }

    @Test
    void declarativeRulesEvaluateScaleOutLatencyDropReplicasAndEdgeErrors() {
        ObjectNode criteria = mapper.createObjectNode();
        criteria.put("exerciseType", "SCALE_UNDER_LOAD");
        criteria.put("maxErrorRatePercent", 5);
        criteria.putArray("minReplicas").addObject().put("service", "orders").put("count", 2);
        ArrayNode rules = criteria.putArray("rules");
        rules.addObject().put("metric", "P95_DELTA_PCT").put("target", "ALL").put("operator", "LTE").put("threshold", -20.0);
        rules.addObject().put("metric", "P95_MS").put("target", "orders").put("operator", "LT").put("threshold", 150.0);
        rules.addObject().put("metric", "EDGE_ERROR_RATE").put("target", "orders->payment").put("operator", "LTE").put("threshold", 1.0);

        ObjectNode control = mapper.createObjectNode();
        ObjectNode scale = control.putArray("actions").addObject()
                .put("action", "SCALE").put("service", "orders").put("status", "CONFIRMED")
                .put("requestedAt", "2026-11-21T10:00:10Z").put("completedAt", "2026-11-21T10:00:15Z");
        scale.putObject("result").put("replicasBefore", 1).put("replicasAfter", 2).put("confirmed", true);

        ObjectNode beforeFrame = frame("2026-11-21T10:00:05Z", 1, 1, 0.0, 200.0, 0.0, 40.0);
        ObjectNode afterFrame = frame("2026-11-21T10:00:25Z", 2, 1, 0.0, 110.0, 0.0, 35.0);

        ObjectNode eval = StudioExerciseEvaluator.evaluate(mapper, criteria, control, afterFrame, List.of(beforeFrame, afterFrame));

        assertTrue(eval.path("evaluated").asBoolean());
        assertTrue(eval.path("passed").asBoolean());
        assertEquals(5, eval.path("totalRules").asInt());
        assertEquals(5, eval.path("passedRules").asInt());
        assertEquals(100, eval.path("autoScorePercent").asInt());
        JsonNode deltaRule = findRule(eval, "P95_DELTA_PCT");
        assertNotNull(deltaRule);
        assertEquals(-45.0, deltaRule.path("observedValue").asDouble(), 0.1);
        assertTrue(deltaRule.path("passed").asBoolean());
    }

    @Test
    void predictionRequiredFailsGracefullyUntilLockedAndChangeApplied() {
        ObjectNode criteria = mapper.createObjectNode();
        criteria.put("exerciseType", "CHANGE_IMPACT");
        criteria.put("predictionRequired", true);
        ObjectNode control = mapper.createObjectNode();
        control.putArray("actions");
        ObjectNode telemetry = frame("2026-11-21T10:00:05Z", 1, 1, 0.0, 25.0, 0.0, 15.0);

        ObjectNode eval = StudioExerciseEvaluator.evaluate(mapper, criteria, control, telemetry, List.of(telemetry));

        assertFalse(eval.path("predictionLocked").asBoolean());
        assertFalse(eval.path("evaluated").asBoolean());
        assertFalse(eval.path("passed").asBoolean());
        assertEquals(0, eval.path("passedRules").asInt());
        assertEquals(1, eval.path("totalRules").asInt());
        assertTrue(eval.path("rules").get(0).path("reason").asText().contains("Lock your Change Impact prediction"));
    }

    @Test
    void resumeRecoveryDoesNotDilutePauseChangeImpactF1() {
        ObjectNode criteria = mapper.createObjectNode()
                .put("exerciseType", "CHANGE_IMPACT")
                .put("predictionRequired", true)
                .put("minImpactF1", 0.70);
        criteria.putObject("targetChangeAction").put("action", "PAUSE").put("service", "payment");

        ObjectNode control = mapper.createObjectNode();
        control.putObject("prediction").putArray("predictedServices").add("orders").add("payment");
        ArrayNode actions = control.putArray("actions");
        ObjectNode pause = actions.addObject()
                .put("action", "PAUSE").put("service", "payment").put("status", "CONFIRMED")
                .put("requestedAt", "2026-11-21T10:00:10Z").put("completedAt", "2026-11-21T10:00:12Z");
        pause.putObject("result").put("replicasBefore", 1).put("replicasAfter", 0);
        ObjectNode resume = actions.addObject()
                .put("action", "RESUME").put("service", "payment").put("status", "CONFIRMED")
                .put("requestedAt", "2026-11-21T10:00:20Z").put("completedAt", "2026-11-21T10:00:21Z");
        resume.putObject("result").put("replicasBefore", 0).put("replicasAfter", 1);

        ObjectNode beforeFrame = frame("2026-11-21T10:00:05Z", 1, 1, 0.0, 20.0, 0.0, 12.0);
        ObjectNode faultFrame = frame("2026-11-21T10:00:15Z", 1, 0, 100.0, 3000.0, 100.0, 3000.0);
        ObjectNode recovered1 = frame("2026-11-21T10:00:23Z", 1, 1, 0.0, 18.0, 0.0, 10.0);
        ObjectNode recovered2 = frame("2026-11-21T10:00:26Z", 1, 1, 0.0, 18.0, 0.0, 10.0);

        ObjectNode eval = StudioExerciseEvaluator.evaluate(
                mapper, criteria, control, recovered2, List.of(beforeFrame, faultFrame, recovered1, recovered2));

        assertEquals(1.0, eval.path("impact").path("f1Score").asDouble(), 0.001);
        assertTrue(eval.path("passed").asBoolean());
    }

    @Test
    void changeImpactNormalizesOtelServiceNamesAndIgnoresUnknownEndpoints() {
        ObjectNode criteria = mapper.createObjectNode()
                .put("exerciseType", "CHANGE_IMPACT")
                .put("predictionRequired", true)
                .put("minImpactF1", 0.70);
        criteria.putObject("targetChangeAction").put("action", "PAUSE").put("service", "fruit-catalog-api");

        ObjectNode control = mapper.createObjectNode();
        control.putObject("prediction").putArray("predictedServices").add("api-gateway").add("fruit-catalog-api");
        ArrayNode actions = control.putArray("actions");
        ObjectNode pause = actions.addObject()
                .put("action", "PAUSE").put("service", "fruit-catalog-api").put("status", "CONFIRMED")
                .put("requestedAt", "2026-11-21T10:00:10Z").put("completedAt", "2026-11-21T10:00:12Z");
        pause.putObject("result").put("replicasBefore", 1).put("replicasAfter", 0);

        ObjectNode beforeFrame = mapper.createObjectNode().put("observedAt", "2026-11-21T10:00:05Z");
        ArrayNode beforeSvcs = beforeFrame.putArray("services");
        beforeSvcs.addObject().put("service", "api-gateway").put("replicas", 1).put("runningReplicas", 1);
        beforeSvcs.addObject().put("service", "fruit-catalog-api").put("replicas", 1).put("runningReplicas", 1);
        beforeFrame.putArray("serviceGraph").addObject()
                .put("client", "ApiGateway").put("server", "FruitCatalog.API")
                .put("rps", 1.0).put("errorRatePercent", 0.0).put("p95Ms", 15.0);

        ObjectNode afterFrame = mapper.createObjectNode().put("observedAt", "2026-11-21T10:00:18Z");
        ArrayNode afterSvcs = afterFrame.putArray("services");
        afterSvcs.addObject().put("service", "api-gateway").put("replicas", 1).put("runningReplicas", 1);
        afterSvcs.addObject().put("service", "fruit-catalog-api").put("replicas", 1).put("runningReplicas", 0);
        afterFrame.putArray("serviceGraph").addObject()
                .put("client", "ApiGateway").put("server", "unknown")
                .put("rps", 1.0).put("errorRatePercent", 100.0).put("p95Ms", 3000.0);

        ObjectNode eval = StudioExerciseEvaluator.evaluate(
                mapper, criteria, control, afterFrame, List.of(beforeFrame, afterFrame));

        assertEquals(1.0, eval.path("impact").path("f1Score").asDouble(), 0.001);
        assertEquals(0, eval.path("impact").path("falsePositives").size());
        assertEquals(0, eval.path("impact").path("falseNegatives").size());
        assertTrue(eval.path("passed").asBoolean());
    }

    @Test
    void changeImpactIgnoresExternalUserAndClientActorsInServiceGraph() {
        ObjectNode criteria = mapper.createObjectNode()
                .put("exerciseType", "CHANGE_IMPACT")
                .put("predictionRequired", true)
                .put("minImpactF1", 0.70);
        criteria.putObject("targetChangeAction").put("action", "PAUSE").put("service", "payment-service");

        ObjectNode control = mapper.createObjectNode();
        control.putObject("prediction").putArray("predictedServices")
                .add("api-gateway").add("order-service").add("payment-service");
        ArrayNode actions = control.putArray("actions");
        ObjectNode pause = actions.addObject()
                .put("action", "PAUSE").put("service", "payment-service").put("status", "CONFIRMED")
                .put("requestedAt", "2026-11-21T10:00:10Z").put("completedAt", "2026-11-21T10:00:12Z");
        pause.putObject("result").put("replicasBefore", 1).put("replicasAfter", 0);

        ObjectNode beforeFrame = mapper.createObjectNode().put("observedAt", "2026-11-21T10:00:05Z");
        ArrayNode beforeSvcs = beforeFrame.putArray("services");
        beforeSvcs.addObject().put("service", "api-gateway").put("replicas", 1).put("runningReplicas", 1);
        beforeSvcs.addObject().put("service", "order-service").put("replicas", 1).put("runningReplicas", 1);
        beforeSvcs.addObject().put("service", "payment-service").put("replicas", 1).put("runningReplicas", 1);
        beforeFrame.putArray("serviceGraph")
                .addObject().put("client", "user").put("server", "api-gateway").put("rps", 5.0).put("errorRatePercent", 0.0).put("p95Ms", 15.0);
        ((ArrayNode) beforeFrame.get("serviceGraph"))
                .addObject().put("client", "api-gateway").put("server", "order-service").put("rps", 5.0).put("errorRatePercent", 0.0).put("p95Ms", 10.0);

        ObjectNode afterFrame = mapper.createObjectNode().put("observedAt", "2026-11-21T10:00:18Z");
        ArrayNode afterSvcs = afterFrame.putArray("services");
        afterSvcs.addObject().put("service", "api-gateway").put("replicas", 1).put("runningReplicas", 1);
        afterSvcs.addObject().put("service", "order-service").put("replicas", 1).put("runningReplicas", 1);
        afterSvcs.addObject().put("service", "payment-service").put("replicas", 1).put("runningReplicas", 0);
        ArrayNode afterGraph = afterFrame.putArray("serviceGraph");
        afterGraph.addObject().put("client", "user").put("server", "api-gateway").put("rps", 5.0).put("errorRatePercent", 100.0).put("p95Ms", 3000.0);
        afterGraph.addObject().put("client", "api-gateway").put("server", "order-service").put("rps", 5.0).put("errorRatePercent", 100.0).put("p95Ms", 3000.0);

        ObjectNode eval = StudioExerciseEvaluator.evaluate(
                mapper, criteria, control, afterFrame, List.of(beforeFrame, afterFrame));

        assertEquals(1.0, eval.path("impact").path("f1Score").asDouble(), 0.001);
        assertEquals(0, eval.path("impact").path("falseNegatives").size());
        assertEquals(0, eval.path("impact").path("falsePositives").size());
        assertTrue(eval.path("passed").asBoolean());
    }

    @Test
    void changeImpactAwardsFullF1WhenStudentPredictsUpstreamCallersWithoutTargetService() {
        ObjectNode criteria = mapper.createObjectNode()
                .put("exerciseType", "CHANGE_IMPACT")
                .put("predictionRequired", true)
                .put("minImpactF1", 0.85);
        criteria.putObject("targetChangeAction").put("action", "PAUSE").put("service", "payment-service");

        ObjectNode control = mapper.createObjectNode();
        control.putObject("prediction").putArray("predictedServices")
                .add("api-gateway").add("order-service");
        ObjectNode pause = control.putArray("actions").addObject()
                .put("action", "PAUSE").put("service", "payment-service").put("status", "CONFIRMED")
                .put("requestedAt", "2026-11-21T10:00:10Z").put("completedAt", "2026-11-21T10:00:12Z");
        pause.putObject("result").put("replicasBefore", 1).put("replicasAfter", 0);

        ObjectNode beforeFrame = mapper.createObjectNode().put("observedAt", "2026-11-21T10:00:05Z");
        ArrayNode beforeSvcs = beforeFrame.putArray("services");
        beforeSvcs.addObject().put("service", "api-gateway").put("replicas", 1).put("runningReplicas", 1);
        beforeSvcs.addObject().put("service", "order-service").put("replicas", 1).put("runningReplicas", 1);
        beforeSvcs.addObject().put("service", "payment-service").put("replicas", 1).put("runningReplicas", 1);
        beforeFrame.putArray("serviceGraph")
                .addObject().put("client", "api-gateway").put("server", "order-service").put("rps", 5.0).put("errorRatePercent", 0.0).put("p95Ms", 10.0);

        ObjectNode afterFrame = mapper.createObjectNode().put("observedAt", "2026-11-21T10:00:18Z");
        ArrayNode afterSvcs = afterFrame.putArray("services");
        afterSvcs.addObject().put("service", "api-gateway").put("replicas", 1).put("runningReplicas", 1);
        afterSvcs.addObject().put("service", "order-service").put("replicas", 1).put("runningReplicas", 1);
        afterSvcs.addObject().put("service", "payment-service").put("replicas", 1).put("runningReplicas", 0);
        afterFrame.putArray("serviceGraph")
                .addObject().put("client", "api-gateway").put("server", "order-service").put("rps", 5.0).put("errorRatePercent", 100.0).put("p95Ms", 2400.0);

        ObjectNode eval = StudioExerciseEvaluator.evaluate(
                mapper, criteria, control, afterFrame, List.of(beforeFrame, afterFrame));

        assertEquals(1.0, eval.path("impact").path("f1Score").asDouble(), 0.001);
        assertEquals(0, eval.path("impact").path("falseNegatives").size());
        assertTrue(eval.path("passed").asBoolean());
    }

    @Test
    void pauseTargetStillSatisfiesRequiredTraceEdgeFromBaselineAndIgnoresHealthySiblingJitter() {
        ObjectNode criteria = mapper.createObjectNode()
                .put("exerciseType", "CHANGE_IMPACT")
                .put("predictionRequired", true)
                .put("minImpactF1", 0.70);
        criteria.putObject("targetChangeAction").put("action", "PAUSE").put("service", "payment-service");
        criteria.putObject("requiredTraceEdge").put("from", "order-service").put("to", "payment-service");

        ObjectNode control = mapper.createObjectNode();
        control.putObject("prediction").putArray("predictedServices").add("api-gateway").add("order-service");
        ObjectNode pause = control.putArray("actions").addObject()
                .put("action", "PAUSE").put("service", "payment-service").put("status", "CONFIRMED")
                .put("requestedAt", "2026-11-27T10:00:10Z").put("completedAt", "2026-11-27T10:00:12Z");
        pause.putObject("result").put("replicasBefore", 1).put("replicasAfter", 0);

        ObjectNode beforeFrame = mapper.createObjectNode().put("observedAt", "2026-11-27T10:00:05Z");
        ArrayNode beforeSvcs = beforeFrame.putArray("services");
        beforeSvcs.addObject().put("service", "api-gateway").put("replicas", 1).put("runningReplicas", 1);
        beforeSvcs.addObject().put("service", "order-service").put("replicas", 1).put("runningReplicas", 1);
        beforeSvcs.addObject().put("service", "payment-service").put("replicas", 1).put("runningReplicas", 1);
        beforeSvcs.addObject().put("service", "cart-service").put("replicas", 1).put("runningReplicas", 1);
        ArrayNode beforeSg = beforeFrame.putArray("serviceGraph");
        beforeSg.addObject().put("client", "api-gateway").put("server", "order-service").put("rps", 1.0).put("errorRatePercent", 0.0).put("p95Ms", 15.0);
        beforeSg.addObject().put("client", "order-service").put("server", "payment-service").put("rps", 1.0).put("errorRatePercent", 0.0).put("p95Ms", 12.0);
        beforeSg.addObject().put("client", "order-service").put("server", "cart-service").put("rps", 1.0).put("errorRatePercent", 0.0).put("p95Ms", 14.0);

        ObjectNode afterFrame = mapper.createObjectNode().put("observedAt", "2026-11-27T10:00:18Z");
        ArrayNode afterSvcs = afterFrame.putArray("services");
        afterSvcs.addObject().put("service", "api-gateway").put("replicas", 1).put("runningReplicas", 1);
        afterSvcs.addObject().put("service", "order-service").put("replicas", 1).put("runningReplicas", 1);
        afterSvcs.addObject().put("service", "payment-service").put("replicas", 1).put("runningReplicas", 0);
        afterSvcs.addObject().put("service", "cart-service").put("replicas", 1).put("runningReplicas", 1);
        ArrayNode afterSg = afterFrame.putArray("serviceGraph");
        afterSg.addObject().put("client", "api-gateway").put("server", "order-service").put("rps", 1.0).put("errorRatePercent", 100.0).put("p95Ms", 2300.0);
        afterSg.addObject().put("client", "order-service").put("server", "unknown").put("rps", 1.0).put("errorRatePercent", 100.0).put("p95Ms", 2200.0);
        // Healthy sibling experiences mild +120ms client-side contention jitter without error
        afterSg.addObject().put("client", "order-service").put("server", "cart-service").put("rps", 1.0).put("errorRatePercent", 0.0).put("p95Ms", 134.0);

        ObjectNode eval = StudioExerciseEvaluator.evaluate(mapper, criteria, control, afterFrame, List.of(beforeFrame, afterFrame));

        assertEquals(1.0, eval.path("impact").path("f1Score").asDouble(), 0.001);
        assertEquals(0, eval.path("impact").path("falseNegatives").size());
        JsonNode traceRule = findRule(eval, "TRACE_EDGE");
        assertNotNull(traceRule);
        assertTrue(traceRule.path("passed").asBoolean());
        assertEquals(1.0, traceRule.path("observedValue").asDouble(), 0.001);
        assertTrue(eval.path("passed").asBoolean());
    }

    @Test
    void canonicalizesCaseVariantPredictedServiceNamesAgainstTelemetryBeforeF1() {
        ObjectNode criteria = mapper.createObjectNode()
                .put("exerciseType", "CHANGE_IMPACT")
                .put("predictionRequired", true)
                .put("minImpactF1", 0.70);
        criteria.putObject("targetChangeAction").put("action", "PAUSE").put("service", "FruitCatalog.API");

        ObjectNode control = mapper.createObjectNode();
        control.putObject("prediction").putArray("predictedServices")
                .add("apigateway")
                .add("fruitordering.api");
        ObjectNode pause = control.putArray("actions").addObject()
                .put("action", "PAUSE").put("service", "FruitCatalog.API").put("status", "CONFIRMED")
                .put("requestedAt", "2026-11-27T10:00:10Z").put("completedAt", "2026-11-27T10:00:12Z");
        pause.putObject("result").put("replicasBefore", 1).put("replicasAfter", 0);

        ObjectNode beforeFrame = mapper.createObjectNode().put("observedAt", "2026-11-27T10:00:05Z");
        ArrayNode beforeSvcs = beforeFrame.putArray("services");
        beforeSvcs.addObject().put("service", "ApiGateway").put("replicas", 1).put("runningReplicas", 1);
        beforeSvcs.addObject().put("service", "FruitOrdering.API").put("replicas", 1).put("runningReplicas", 1);
        beforeSvcs.addObject().put("service", "FruitCatalog.API").put("replicas", 1).put("runningReplicas", 1);
        beforeFrame.putArray("serviceGraph")
                .addObject().put("client", "ApiGateway").put("server", "FruitOrdering.API").put("rps", 2.0).put("errorRatePercent", 0.0).put("p95Ms", 20.0);

        ObjectNode afterFrame = mapper.createObjectNode().put("observedAt", "2026-11-27T10:00:18Z");
        ArrayNode afterSvcs = afterFrame.putArray("services");
        afterSvcs.addObject().put("service", "ApiGateway").put("replicas", 1).put("runningReplicas", 1);
        afterSvcs.addObject().put("service", "FruitOrdering.API").put("replicas", 1).put("runningReplicas", 1);
        afterSvcs.addObject().put("service", "FruitCatalog.API").put("replicas", 1).put("runningReplicas", 0);
        afterFrame.putArray("serviceGraph")
                .addObject().put("client", "ApiGateway").put("server", "FruitOrdering.API").put("rps", 2.0).put("errorRatePercent", 100.0).put("p95Ms", 1800.0);

        ObjectNode eval = StudioExerciseEvaluator.evaluate(mapper, criteria, control, afterFrame, List.of(beforeFrame, afterFrame));
        assertEquals(1.0, eval.path("impact").path("f1Score").asDouble(), 0.001);
        assertEquals("ApiGateway", eval.path("predictedServices").get(0).asText());
        assertEquals("FruitOrdering.API", eval.path("predictedServices").get(1).asText());
        assertTrue(eval.path("passed").asBoolean());
    }

    @Test
    void rootCauseDiagnosisScoresPreSeededStoppedAndCpuThrottledCulpritsAndDropsColdStartOutlier() {
        ObjectNode criteria = mapper.createObjectNode()
                .put("exerciseType", "CUSTOM")
                .put("blindMode", true)
                .put("predictionRequired", true)
                .put("predictionMode", "ROOT_CAUSE")
                .put("minImpactF1", 0.70)
                .put("maxErrorRatePercent", 0)
                .put("maxP95Ms", 500);
        ObjectNode initialState = mapper.createObjectNode();
        initialState.putArray("stoppedServices").add("fraud-service");
        initialState.putObject("cpuLimits").put("pricing-service", 25);

        ObjectNode control = mapper.createObjectNode();
        control.putObject("prediction").putArray("predictedServices")
                .add("fraud-service")
                .add("pricing-service");
        ArrayNode compoundActions = control.putArray("actions");
        compoundActions.addObject()
                .put("action", "START").put("service", "fraud-service").put("status", "CONFIRMED")
                .put("requestedAt", "2026-11-28T01:00:10Z").put("completedAt", "2026-11-28T01:00:12Z");
        compoundActions.addObject()
                .put("action", "THROTTLE_CPU").put("service", "pricing-service").put("cpuPercent", 100).put("status", "CONFIRMED")
                .put("requestedAt", "2026-11-28T01:00:13Z").put("completedAt", "2026-11-28T01:00:14Z");

        // Frame 0 has a boot-time cold-start p95 spike (4460ms) followed by warm steady-state frames (~80ms)
        ObjectNode coldSpike = frame("2026-11-28T01:00:02Z", 1, 1, 0.0, 4460.0, 0.0, 20.0);
        ObjectNode warm1 = frame("2026-11-28T01:00:15Z", 1, 1, 0.0, 82.0, 0.0, 15.0);
        ObjectNode warm2 = frame("2026-11-28T01:00:18Z", 1, 1, 0.0, 78.0, 0.0, 14.0);
        ObjectNode warm3 = frame("2026-11-28T01:00:21Z", 1, 1, 0.0, 80.0, 0.0, 16.0);

        ObjectNode eval = StudioExerciseEvaluator.evaluate(
                mapper, criteria, control, warm3, List.of(coldSpike, warm1, warm2, warm3), initialState);

        assertEquals("ROOT_CAUSE", eval.path("predictionMode").asText());
        assertEquals(1.0, eval.path("impact").path("f1Score").asDouble(), 0.001);
        JsonNode impactRule = findRule(eval, "IMPACT_F1");
        assertNotNull(impactRule);
        assertTrue(impactRule.path("label").asText().contains("Root Cause"));
        JsonNode p95Rule = findRule(eval, "P95_MS");
        assertNotNull(p95Rule);
        assertTrue(p95Rule.path("passed").asBoolean());
        assertTrue(p95Rule.path("observedValue").asDouble() < 150.0, "Cold-start frame0 spike must not pollute steady-state p95");
        assertTrue(eval.path("passed").asBoolean());
    }

    @Test
    void gatewayTargetAliasesGlobalProbeAndMeasuresMultiActionP95DeltaAcrossAllSteps() {
        ObjectNode criteria = mapper.createObjectNode()
                .put("exerciseType", "CUSTOM")
                .put("maxErrorRatePercent", 0)
                .put("maxP95Ms", 1500);
        ArrayNode rules = criteria.putArray("rules");
        rules.addObject().put("metric", "ERROR_RATE").put("target", "gateway").put("operator", "LTE").put("threshold", 0);
        rules.addObject().put("metric", "P95_DELTA_PCT").put("target", "gateway").put("operator", "LTE").put("threshold", -20);
        rules.addObject().put("metric", "P95_MS").put("target", "gateway").put("operator", "LTE").put("threshold", 200);

        ObjectNode control = mapper.createObjectNode();
        ArrayNode actions = control.putArray("actions");
        actions.addObject().put("action", "START").put("service", "payment").put("status", "CONFIRMED")
                .put("requestedAt", "2026-11-28T01:00:10Z").put("completedAt", "2026-11-28T01:00:15Z");
        actions.addObject().put("action", "THROTTLE_CPU").put("service", "orders").put("status", "CONFIRMED")
                .put("requestedAt", "2026-11-28T01:00:55Z").put("completedAt", "2026-11-28T01:01:00Z");

        ObjectNode before1 = frame("2026-11-28T01:00:05Z", 1, 0, 50.0, 500.0, 50.0, 500.0);
        ObjectNode mid1 = frame("2026-11-28T01:00:25Z", 1, 1, 0.0, 480.0, 0.0, 480.0);
        ObjectNode afterLast = frame("2026-11-28T01:01:05Z", 1, 1, 0.0, 100.0, 0.0, 100.0);

        ObjectNode eval = StudioExerciseEvaluator.evaluate(
                mapper, criteria, control, afterLast, List.of(before1, mid1, afterLast));

        JsonNode deltaRule = findRule(eval, "P95_DELTA_PCT");
        assertNotNull(deltaRule);
        assertTrue(deltaRule.path("passed").asBoolean(), "Multi-step delta should compare before-first (500ms) vs after-last (100ms) = -80%");
        assertEquals(-80.0, deltaRule.path("observedValue").asDouble(), 0.5);
        for (JsonNode r : eval.path("rules")) {
            assertTrue(r.path("passed").asBoolean(), "Expected rule to pass: " + r);
        }
        assertTrue(eval.path("passed").asBoolean());
    }

    @Test
    void multiTargetChangeImpactEvaluatesCombinedBlastRadiusAcrossAllTargets() {
        ObjectNode criteria = mapper.createObjectNode()
                .put("exerciseType", "CHANGE_IMPACT")
                .put("predictionRequired", true)
                .put("minImpactF1", 0.70);
        ArrayNode targets = criteria.putArray("targetChangeActions");
        targets.addObject().put("action", "STOP").put("service", "catalog-service");
        targets.addObject().put("action", "PAUSE").put("service", "payment-service");

        ObjectNode control = mapper.createObjectNode();
        control.putObject("prediction").putArray("predictedServices")
                .add("api-gateway")
                .add("cart-service")
                .add("order-service");
        ArrayNode actions = control.putArray("actions");
        actions.addObject()
                .put("action", "STOP").put("service", "catalog-service").put("status", "CONFIRMED")
                .put("requestedAt", "2026-12-05T07:00:10Z").put("completedAt", "2026-12-05T07:00:12Z")
                .putObject("result").put("replicasBefore", 1).put("replicasAfter", 0);
        actions.addObject()
                .put("action", "PAUSE").put("service", "payment-service").put("status", "CONFIRMED")
                .put("requestedAt", "2026-12-05T07:00:18Z").put("completedAt", "2026-12-05T07:00:20Z")
                .putObject("result").put("replicasBefore", 1).put("replicasAfter", 0);

        ObjectNode beforeFrame = mapper.createObjectNode().put("observedAt", "2026-12-05T07:00:05Z");
        ArrayNode bSg = beforeFrame.putArray("serviceGraph");
        bSg.addObject().put("client", "cart-service").put("server", "catalog-service").put("rps", 5.0).put("errorRatePercent", 0.0).put("p95Ms", 15.0);
        bSg.addObject().put("client", "order-service").put("server", "payment-service").put("rps", 5.0).put("errorRatePercent", 0.0).put("p95Ms", 20.0);
        bSg.addObject().put("client", "api-gateway").put("server", "order-service").put("rps", 5.0).put("errorRatePercent", 0.0).put("p95Ms", 25.0);

        ObjectNode afterFrame = mapper.createObjectNode().put("observedAt", "2026-12-05T07:00:26Z");
        ArrayNode aSg = afterFrame.putArray("serviceGraph");
        aSg.addObject().put("client", "cart-service").put("server", "catalog-service").put("rps", 5.0).put("errorRatePercent", 100.0).put("p95Ms", 200.0);
        aSg.addObject().put("client", "order-service").put("server", "payment-service").put("rps", 5.0).put("errorRatePercent", 100.0).put("p95Ms", 2000.0);
        aSg.addObject().put("client", "api-gateway").put("server", "order-service").put("rps", 5.0).put("errorRatePercent", 100.0).put("p95Ms", 2100.0);

        ObjectNode eval = StudioExerciseEvaluator.evaluate(mapper, criteria, control, afterFrame, List.of(beforeFrame, afterFrame));
        assertEquals(1.0, eval.path("impact").path("f1Score").asDouble(), 0.001);
        assertTrue(eval.path("passed").asBoolean());
        JsonNode targetRule = findRule(eval, "TARGET_ACTIONS");
        assertNotNull(targetRule);
        assertTrue(targetRule.path("passed").asBoolean());
    }

    @Test
    void changeImpactFailsWhenOnlyOneOfTwoRequiredTargetsExecuted() {
        ObjectNode criteria = mapper.createObjectNode()
                .put("exerciseType", "CHANGE_IMPACT")
                .put("predictionRequired", true)
                .put("minImpactF1", 0.70);
        ArrayNode targets = criteria.putArray("targetChangeActions");
        targets.addObject().put("action", "STOP").put("service", "catalog-service");
        targets.addObject().put("action", "PAUSE").put("service", "payment-service");

        ObjectNode control = mapper.createObjectNode();
        control.putObject("prediction").putArray("predictedServices").add("cart-service");
        control.putArray("actions").addObject()
                .put("action", "STOP").put("service", "catalog-service").put("status", "CONFIRMED")
                .put("requestedAt", "2026-12-05T07:00:10Z").put("completedAt", "2026-12-05T07:00:12Z")
                .putObject("result").put("replicasBefore", 1).put("replicasAfter", 0);

        ObjectNode beforeFrame = mapper.createObjectNode().put("observedAt", "2026-12-05T07:00:05Z");
        beforeFrame.putArray("serviceGraph").addObject()
                .put("client", "cart-service").put("server", "catalog-service").put("rps", 5.0).put("errorRatePercent", 0.0).put("p95Ms", 15.0);
        ObjectNode afterFrame = mapper.createObjectNode().put("observedAt", "2026-12-05T07:00:22Z");
        afterFrame.putArray("serviceGraph").addObject()
                .put("client", "cart-service").put("server", "catalog-service").put("rps", 5.0).put("errorRatePercent", 100.0).put("p95Ms", 200.0);

        ObjectNode eval = StudioExerciseEvaluator.evaluate(mapper, criteria, control, afterFrame, List.of(beforeFrame, afterFrame));
        assertFalse(eval.path("passed").asBoolean(), "Executing only 1/2 required targets must fail");
        assertEquals(1, eval.path("missingTargetActions").size());
        assertEquals("PAUSE payment-service", eval.path("missingTargetActions").get(0).asText());
        JsonNode targetRule = findRule(eval, "TARGET_ACTIONS");
        assertNotNull(targetRule);
        assertFalse(targetRule.path("passed").asBoolean());
    }

    @Test
    void changeImpactDoesNotScoreZeroAgainstHiddenTargetWhenNoUpstreamDegraded() {
        ObjectNode criteria = mapper.createObjectNode()
                .put("exerciseType", "CHANGE_IMPACT")
                .put("predictionRequired", true)
                .put("minImpactF1", 0.70);
        criteria.putArray("targetChangeActions").addObject().put("action", "STOP").put("service", "catalog-service");

        ObjectNode control = mapper.createObjectNode();
        control.putObject("prediction").putArray("predictedServices").add("api-gateway").add("cart-service");
        control.putArray("actions").addObject()
                .put("action", "STOP").put("service", "catalog-service").put("status", "CONFIRMED")
                .put("requestedAt", "2026-12-05T07:00:10Z").put("completedAt", "2026-12-05T07:00:12Z")
                .putObject("result").put("replicasBefore", 1).put("replicasAfter", 0);

        ObjectNode beforeFrame = mapper.createObjectNode().put("observedAt", "2026-12-05T07:00:05Z");
        beforeFrame.putArray("services").addObject().put("service", "catalog-service").put("runningReplicas", 1);
        ObjectNode afterFrame = mapper.createObjectNode().put("observedAt", "2026-12-05T07:00:16Z");
        afterFrame.putArray("services").addObject().put("service", "catalog-service").put("runningReplicas", 0);

        ObjectNode eval = StudioExerciseEvaluator.evaluate(mapper, criteria, control, afterFrame, List.of(beforeFrame, afterFrame));
        assertFalse(eval.path("upstreamDegradationObserved").asBoolean(true));
        assertFalse(eval.has("impact"), "Must not fabricate a 0% F1 by grading upstream chips against hidden target itself");
        JsonNode f1Rule = findRule(eval, "IMPACT_F1");
        assertNotNull(f1Rule);
        assertTrue(f1Rule.path("reason").asText().contains("No upstream degradation observed"));
    }

    @Test
    void changeImpactGradesDirectVsCascadingTierPriority() {
        ObjectNode criteria = mapper.createObjectNode()
                .put("exerciseType", "CHANGE_IMPACT")
                .put("predictionRequired", true)
                .put("minImpactF1", 0.70);
        criteria.putArray("targetChangeActions").addObject().put("action", "STOP").put("service", "catalog-service");

        ObjectNode control = mapper.createObjectNode();
        ObjectNode pred = control.putObject("prediction");
        pred.putArray("predictedServices").add("api-gateway").add("cart-service").add("order-service");
        pred.putArray("directServices").add("cart-service");
        pred.putArray("cascadingServices").add("order-service").add("api-gateway");
        control.putArray("actions").addObject()
                .put("action", "STOP").put("service", "catalog-service").put("status", "CONFIRMED")
                .put("requestedAt", "2026-12-05T07:00:10Z").put("completedAt", "2026-12-05T07:00:12Z")
                .putObject("result").put("replicasBefore", 1).put("replicasAfter", 0);

        ObjectNode beforeFrame = mapper.createObjectNode().put("observedAt", "2026-12-05T07:00:05Z");
        ArrayNode bSg = beforeFrame.putArray("serviceGraph");
        bSg.addObject().put("client", "cart-service").put("server", "catalog-service").put("rps", 5.0).put("errorRatePercent", 0.0).put("p95Ms", 15.0);
        bSg.addObject().put("client", "order-service").put("server", "cart-service").put("rps", 5.0).put("errorRatePercent", 0.0).put("p95Ms", 20.0);
        bSg.addObject().put("client", "api-gateway").put("server", "order-service").put("rps", 5.0).put("errorRatePercent", 0.0).put("p95Ms", 25.0);

        ObjectNode afterFrame = mapper.createObjectNode().put("observedAt", "2026-12-05T07:00:25Z");
        ArrayNode aSg = afterFrame.putArray("serviceGraph");
        aSg.addObject().put("client", "cart-service").put("server", "catalog-service").put("rps", 5.0).put("errorRatePercent", 100.0).put("p95Ms", 200.0);
        aSg.addObject().put("client", "order-service").put("server", "cart-service").put("rps", 5.0).put("errorRatePercent", 100.0).put("p95Ms", 250.0);
        aSg.addObject().put("client", "api-gateway").put("server", "order-service").put("rps", 5.0).put("errorRatePercent", 100.0).put("p95Ms", 300.0);

        ObjectNode eval = StudioExerciseEvaluator.evaluate(mapper, criteria, control, afterFrame, List.of(beforeFrame, afterFrame));
        JsonNode tier = eval.path("impact").path("tierEvaluation");
        assertTrue(tier.isObject());
        assertEquals(1.0, tier.path("tierAccuracy").asDouble(), 0.001);
        assertEquals("cart-service", tier.path("directObserved").get(0).asText());
        assertEquals(2, tier.path("cascadingObserved").size());
        assertEquals(0, tier.path("tierSwapped").size());
    }

    @Test
    void scaleUnderLoadFailsWhenStudentDropsLoadBelowRequiredFloor() {
        ObjectNode criteria = mapper.createObjectNode()
                .put("exerciseType", "SCALE_UNDER_LOAD")
                .put("maxErrorRatePercent", 5)
                .put("maxP95Ms", 500);
        criteria.putArray("minReplicas").addObject().put("service", "orders").put("count", 2);
        ObjectNode initialState = mapper.createObjectNode().put("initialLoadRps", 30);

        ObjectNode control = mapper.createObjectNode();
        ArrayNode actions = control.putArray("actions");
        actions.addObject()
                .put("action", "SET_LOAD").put("service", "orders").put("targetRps", 1).put("status", "CONFIRMED")
                .put("requestedAt", "2026-12-05T08:00:05Z").put("completedAt", "2026-12-05T08:00:06Z");
        actions.addObject()
                .put("action", "SCALE").put("service", "orders").put("replicas", 2).put("status", "CONFIRMED")
                .put("requestedAt", "2026-12-05T08:00:10Z").put("completedAt", "2026-12-05T08:00:15Z")
                .putObject("result").put("replicasBefore", 1).put("replicasAfter", 2);

        ObjectNode latest = frame("2026-12-05T08:00:25Z", 2, 1, 0.0, 45.0, 0.0, 20.0);
        ((ObjectNode) latest.get("probe")).put("targetRps", 1).put("rps", 1.0);

        ObjectNode eval = StudioExerciseEvaluator.evaluate(mapper, criteria, control, latest, List.of(latest), initialState);
        assertFalse(eval.path("passed").asBoolean(), "Dropping load to 1 RPS must fail the Scale-Out lab");
        JsonNode loadRule = findRule(eval, "LOAD_RPS");
        assertNotNull(loadRule);
        assertFalse(loadRule.path("passed").asBoolean());
        assertEquals(1.0, loadRule.path("observedValue").asDouble(), 0.01);
        assertEquals(30.0, loadRule.path("threshold").asDouble(), 0.01);
    }

    @Test
    void scaleUnderLoadPassesAtRequiredLoadAndBuildsScaleSummaryBeforeAfter() {
        ObjectNode criteria = mapper.createObjectNode()
                .put("exerciseType", "SCALE_UNDER_LOAD")
                .put("maxErrorRatePercent", 5)
                .put("maxP95Ms", 500)
                .put("maxActions", 4)
                .put("maxExtraReplicas", 3);
        ArrayNode minRep = criteria.putArray("minReplicas");
        minRep.addObject().put("service", "orders").put("count", 2);
        minRep.addObject().put("service", "payment").put("count", 2);
        ObjectNode initialState = mapper.createObjectNode().put("initialLoadRps", 30);

        ObjectNode control = mapper.createObjectNode();
        ArrayNode actions = control.putArray("actions");
        actions.addObject()
                .put("action", "SET_LOAD").put("service", "orders").put("targetRps", 30).put("status", "CONFIRMED")
                .put("requestedAt", "2026-12-05T08:00:05Z").put("completedAt", "2026-12-05T08:00:06Z");
        actions.addObject()
                .put("action", "SCALE").put("service", "orders").put("replicas", 2).put("status", "CONFIRMED")
                .put("requestedAt", "2026-12-05T08:00:15Z").put("completedAt", "2026-12-05T08:00:18Z")
                .putObject("result").put("replicasBefore", 1).put("replicasAfter", 2);
        actions.addObject()
                .put("action", "SCALE").put("service", "payment").put("replicas", 2).put("status", "CONFIRMED")
                .put("requestedAt", "2026-12-05T08:00:20Z").put("completedAt", "2026-12-05T08:00:23Z")
                .putObject("result").put("replicasBefore", 1).put("replicasAfter", 2);

        ObjectNode lowLoad = frame("2026-12-05T08:00:02Z", 1, 1, 0.0, 80.0, 0.0, 30.0);
        ((ObjectNode) lowLoad.get("probe")).put("targetRps", 15).put("rps", 15.0);
        ObjectNode preScaleHighLoad = frame("2026-12-05T08:00:12Z", 1, 1, 12.0, 680.0, 10.0, 420.0);
        ((ObjectNode) preScaleHighLoad.get("probe")).put("targetRps", 30).put("rps", 29.0);
        ObjectNode postScale = frame("2026-12-05T08:00:30Z", 2, 2, 0.0, 190.0, 0.0, 90.0);
        ((ObjectNode) postScale.get("probe")).put("targetRps", 30).put("rps", 30.0);

        ObjectNode eval = StudioExerciseEvaluator.evaluate(
                mapper, criteria, control, postScale, List.of(lowLoad, preScaleHighLoad, postScale), initialState);
        assertTrue(eval.path("passed").asBoolean());
        JsonNode summary = eval.path("scaleSummary");
        assertTrue(summary.isObject());
        assertEquals(30, summary.path("requiredLoadRps").asInt());
        assertEquals(30.0, summary.path("finalTargetRps").asDouble(), 0.01);
        assertEquals(30.0, summary.path("finalActualRps").asDouble(), 0.01);
        // Must anchor p95BeforeMs at preScaleHighLoad (680ms), NOT lowLoad (80ms) before SET_LOAD
        assertEquals(680.0, summary.path("p95BeforeMs").asDouble(), 0.1);
        assertEquals(190.0, summary.path("p95AfterMs").asDouble(), 0.1);
        assertEquals(12.0, summary.path("errorRateBeforePct").asDouble(), 0.1);
        assertEquals(0.0, summary.path("errorRateAfterPct").asDouble(), 0.1);
        assertEquals(2, summary.path("targets").size());
        assertEquals(2, summary.path("actionsUsed").asInt());
        assertEquals(4, summary.path("maxActions").asInt());
        assertEquals(2, summary.path("extraPodsUsed").asInt());
        assertEquals(3, summary.path("maxExtraReplicas").asInt());
    }

    @Test
    void outageRecoveryRequiresEveryStoppedServiceRecoveredAndBuildsOutageSummary() {
        ObjectNode criteria = mapper.createObjectNode()
                .put("exerciseType", "CIRCUIT_BREAKER")
                .put("blindMode", true)
                .put("predictionRequired", true)
                .put("predictionMode", "ROOT_CAUSE")
                .put("minImpactF1", 0.70)
                .put("maxErrorRatePercent", 0)
                .put("maxActions", 3);
        ObjectNode initialState = mapper.createObjectNode();
        initialState.putArray("stoppedServices").add("payment").add("notification");

        ObjectNode control = mapper.createObjectNode();
        control.putObject("prediction").putArray("predictedServices").add("payment").add("notification");
        ArrayNode actions = control.putArray("actions");
        actions.addObject()
                .put("action", "START").put("service", "payment").put("status", "CONFIRMED")
                .put("requestedAt", "2026-12-05T10:00:20Z").put("completedAt", "2026-12-05T10:00:25Z")
                .putObject("result").put("replicasBefore", 0).put("replicasAfter", 1);

        ObjectNode beforeOutage = frame("2026-12-05T10:00:05Z", 1, 0, 100.0, 920.0, 100.0, 800.0);
        ((ArrayNode) beforeOutage.get("services")).addObject().put("service", "notification").put("replicas", 1).put("runningReplicas", 0);

        // Only payment recovered while notification is still 0x (even though global error dropped to 0%) -> MUST FAIL
        ObjectNode partialLatest = frame("2026-12-05T10:00:30Z", 1, 1, 0.0, 65.0, 0.0, 22.0);
        ((ArrayNode) partialLatest.get("services")).addObject().put("service", "notification").put("replicas", 1).put("runningReplicas", 0);

        ObjectNode partialEval = StudioExerciseEvaluator.evaluate(
                mapper, criteria, control, partialLatest, List.of(beforeOutage, partialLatest), initialState);
        assertFalse(partialEval.path("passed").asBoolean(), "Leaving second stopped service at 0x must fail Outage Recovery");
        assertTrue(partialEval.path("outageSummary").isObject());
        assertEquals(2, partialEval.path("outageSummary").path("targets").size());
        assertTrue(partialEval.path("outageSummary").path("targets").get(0).path("recovered").asBoolean());
        assertFalse(partialEval.path("outageSummary").path("targets").get(1).path("recovered").asBoolean());
        assertFalse(partialEval.path("outageSummary").has("mttrSeconds"));

        // Recover second stopped service -> PASS + full outageSummary with MTTR
        actions.addObject()
                .put("action", "START").put("service", "notification").put("status", "CONFIRMED")
                .put("requestedAt", "2026-12-05T10:00:35Z").put("completedAt", "2026-12-05T10:00:45Z")
                .putObject("result").put("replicasBefore", 0).put("replicasAfter", 1);
        ObjectNode fullLatest = frame("2026-12-05T10:00:50Z", 1, 1, 0.0, 58.0, 0.0, 18.0);
        ((ArrayNode) fullLatest.get("services")).addObject().put("service", "notification").put("replicas", 1).put("runningReplicas", 1);

        ObjectNode fullEval = StudioExerciseEvaluator.evaluate(
                mapper, criteria, control, fullLatest, List.of(beforeOutage, partialLatest, fullLatest), initialState);
        assertTrue(fullEval.path("passed").asBoolean());
        JsonNode summary = fullEval.path("outageSummary");
        assertEquals(100.0, summary.path("errorRateBeforePct").asDouble(), 0.1);
        assertEquals(0.0, summary.path("errorRateAfterPct").asDouble(), 0.1);
        assertEquals(920.0, summary.path("p95BeforeMs").asDouble(), 0.1);
        assertEquals(58.0, summary.path("p95AfterMs").asDouble(), 0.1);
        assertEquals(2, summary.path("actionsUsed").asInt());
        assertEquals(3, summary.path("maxActions").asInt());
        assertEquals(40, summary.path("mttrSeconds").asInt());
    }

    @Test
    void cpuDegradationRequiresEveryThrottledServiceRestoredTo100AndBuildsCpuSummary() {
        ObjectNode criteria = mapper.createObjectNode()
                .put("exerciseType", "CONFIG_REGRESSION")
                .put("blindMode", true)
                .put("predictionRequired", true)
                .put("predictionMode", "ROOT_CAUSE")
                .put("minImpactF1", 0.70)
                .put("maxErrorRatePercent", 0)
                .put("maxP95Ms", 500)
                .put("maxActions", 3);
        ObjectNode initialState = mapper.createObjectNode().put("initialLoadRps", 15);
        initialState.putObject("cpuLimits").put("payment", 10).put("inventory", 10);

        ObjectNode control = mapper.createObjectNode();
        control.putObject("prediction").putArray("predictedServices").add("payment").add("inventory");
        ArrayNode actions = control.putArray("actions");
        actions.addObject()
                .put("action", "THROTTLE_CPU").put("service", "payment").put("cpuPercent", 100).put("status", "CONFIRMED")
                .put("requestedAt", "2026-12-05T11:00:20Z").put("completedAt", "2026-12-05T11:00:24Z")
                .putObject("result").put("replicasBefore", 1).put("replicasAfter", 1);

        ObjectNode beforeThrottle = frame("2026-12-05T11:00:05Z", 1, 1, 0.0, 980.0, 0.0, 820.0);
        ((ObjectNode) beforeThrottle.get("probe")).put("targetRps", 15).put("rps", 14.2);
        ((ObjectNode) beforeThrottle.get("services").get(1)).put("cpuQuotaPercent", 10);
        ((ArrayNode) beforeThrottle.get("services")).addObject().put("service", "inventory").put("replicas", 1).put("runningReplicas", 1).put("cpuQuotaPercent", 10);

        // Only payment restored to 100% while inventory stays at 10% (even if p95 dropped below 500ms) -> MUST FAIL CPU_QUOTA(inventory)
        ObjectNode partialLatest = frame("2026-12-05T11:00:28Z", 1, 1, 0.0, 320.0, 0.0, 120.0);
        ((ObjectNode) partialLatest.get("probe")).put("targetRps", 15).put("rps", 15.0);
        ((ObjectNode) partialLatest.get("services").get(1)).put("cpuQuotaPercent", 100);
        ((ArrayNode) partialLatest.get("services")).addObject().put("service", "inventory").put("replicas", 1).put("runningReplicas", 1).put("cpuQuotaPercent", 10);

        ObjectNode partialEval = StudioExerciseEvaluator.evaluate(
                mapper, criteria, control, partialLatest, List.of(beforeThrottle, partialLatest), initialState);
        assertFalse(partialEval.path("passed").asBoolean(), "Leaving inventory at 10% CPU must fail CONFIG_REGRESSION");
        assertTrue(partialEval.path("cpuSummary").isObject());
        assertEquals(2, partialEval.path("cpuSummary").path("targets").size());
        assertTrue(partialEval.path("cpuSummary").path("targets").get(0).path("restored").asBoolean());
        assertFalse(partialEval.path("cpuSummary").path("targets").get(1).path("restored").asBoolean());
        assertFalse(partialEval.path("cpuSummary").has("mttrSeconds"));

        // Restore inventory to 100% -> PASS + full cpuSummary with MTTR
        actions.addObject()
                .put("action", "THROTTLE_CPU").put("service", "inventory").put("cpuPercent", 100).put("status", "CONFIRMED")
                .put("requestedAt", "2026-12-05T11:00:35Z").put("completedAt", "2026-12-05T11:00:40Z")
                .putObject("result").put("replicasBefore", 1).put("replicasAfter", 1);
        ObjectNode fullLatest = frame("2026-12-05T11:00:45Z", 1, 1, 0.0, 95.0, 0.0, 30.0);
        ((ObjectNode) fullLatest.get("probe")).put("targetRps", 15).put("rps", 15.0);
        ((ObjectNode) fullLatest.get("services").get(1)).put("cpuQuotaPercent", 100);
        ((ArrayNode) fullLatest.get("services")).addObject().put("service", "inventory").put("replicas", 1).put("runningReplicas", 1).put("cpuQuotaPercent", 100);

        ObjectNode fullEval = StudioExerciseEvaluator.evaluate(
                mapper, criteria, control, fullLatest, List.of(beforeThrottle, partialLatest, fullLatest), initialState);
        assertTrue(fullEval.path("passed").asBoolean());
        JsonNode summary = fullEval.path("cpuSummary");
        assertEquals(15, summary.path("requiredLoadRps").asInt());
        assertEquals(15.0, summary.path("finalTargetRps").asDouble(), 0.01);
        assertEquals(980.0, summary.path("p95BeforeMs").asDouble(), 0.1);
        assertEquals(95.0, summary.path("p95AfterMs").asDouble(), 0.1);
        assertEquals(0.0, summary.path("errorRateAfterPct").asDouble(), 0.1);
        assertEquals(2, summary.path("actionsUsed").asInt());
        assertEquals(3, summary.path("maxActions").asInt());
        assertEquals(35, summary.path("mttrSeconds").asInt());
    }

    @Test
    void cpuSummarySkipsTransientPostRecoveryRollingWindowFrames() {
        ObjectNode criteria = mapper.createObjectNode()
                .put("exerciseType", "CONFIG_REGRESSION")
                .put("maxErrorRatePercent", 0)
                .put("maxP95Ms", 500)
                .put("maxActions", 3);
        ObjectNode initialState = mapper.createObjectNode().put("initialLoadRps", 15);
        initialState.putObject("cpuLimits").put("payment", 10);

        ObjectNode control = mapper.createObjectNode();
        control.putArray("actions").addObject()
                .put("action", "THROTTLE_CPU").put("service", "payment").put("cpuPercent", 100).put("status", "CONFIRMED")
                .put("requestedAt", "2026-12-06T02:10:00Z").put("completedAt", "2026-12-06T02:10:02Z")
                .putObject("result").put("replicasBefore", 1).put("replicasAfter", 1);

        ObjectNode before = frame("2026-12-06T02:09:50Z", 1, 1, 100.0, 2276.0, 100.0, 2200.0);
        ((ObjectNode) before.get("probe")).put("targetRps", 15).put("rps", 13.0);
        ((ObjectNode) before.get("services").get(1)).put("cpuQuotaPercent", 10);

        // First 6s after THROTTLE_CPU still drain 10%-CPU timeouts in LiveProbe's rolling window
        ObjectNode transient1 = frame("2026-12-06T02:10:04Z", 1, 1, 100.0, 2270.0, 100.0, 2200.0);
        ObjectNode transient2 = frame("2026-12-06T02:10:06Z", 1, 1, 80.0, 1900.0, 80.0, 1800.0);
        // Settled frames >= 8s after lastActionEnd reflect true steady state matching SLA
        ObjectNode settled1 = frame("2026-12-06T02:10:11Z", 1, 1, 0.0, 220.0, 0.0, 40.0);
        ObjectNode settled2 = frame("2026-12-06T02:10:15Z", 1, 1, 0.0, 260.0, 0.0, 45.0);
        ((ObjectNode) settled2.get("probe")).put("targetRps", 15).put("rps", 14.5);
        ((ObjectNode) settled2.get("services").get(1)).put("cpuQuotaPercent", 100);

        ObjectNode eval = StudioExerciseEvaluator.evaluate(
                mapper, criteria, control, settled2,
                List.of(before, transient1, transient2, settled1, settled2), initialState);

        assertTrue(eval.path("passed").asBoolean());
        JsonNode summary = eval.path("cpuSummary");
        assertEquals(2276.0, summary.path("p95BeforeMs").asDouble(), 0.1);
        assertEquals(240.0, summary.path("p95AfterMs").asDouble(), 0.1);
        assertEquals(100.0, summary.path("errorRateBeforePct").asDouble(), 0.1);
        assertEquals(0.0, summary.path("errorRateAfterPct").asDouble(), 0.1);
    }

    @Test
    void compoundExamEvaluatesOutageCpuScaleLoadAndAllThreeSummariesTogether() {
        ObjectNode criteria = mapper.createObjectNode()
                .put("exerciseType", "CUSTOM")
                .put("blindMode", true)
                .put("predictionRequired", true)
                .put("predictionMode", "ROOT_CAUSE")
                .put("minImpactF1", 0.70)
                .put("maxErrorRatePercent", 0)
                .put("maxP95Ms", 500)
                .put("maxActions", 5)
                .put("maxExtraReplicas", 2);
        criteria.putArray("minReplicas").addObject().put("service", "orders").put("count", 2);

        ObjectNode initialState = mapper.createObjectNode().put("initialLoadRps", 15);
        initialState.putArray("stoppedServices").add("cart");
        initialState.putObject("cpuLimits").put("payment", 10);

        ObjectNode control = mapper.createObjectNode();
        control.putObject("prediction").putArray("predictedServices").add("cart").add("payment");
        ArrayNode actions = control.putArray("actions");
        actions.addObject()
                .put("action", "START").put("service", "cart").put("status", "CONFIRMED")
                .put("requestedAt", "2026-12-06T02:20:20Z").put("completedAt", "2026-12-06T02:20:24Z")
                .putObject("result").put("replicasBefore", 0).put("replicasAfter", 1);
        actions.addObject()
                .put("action", "THROTTLE_CPU").put("service", "payment").put("cpuPercent", 100).put("status", "CONFIRMED")
                .put("requestedAt", "2026-12-06T02:20:30Z").put("completedAt", "2026-12-06T02:20:32Z")
                .putObject("result").put("replicasBefore", 1).put("replicasAfter", 1);
        actions.addObject()
                .put("action", "SCALE").put("service", "orders").put("replicas", 2).put("status", "CONFIRMED")
                .put("requestedAt", "2026-12-06T02:20:40Z").put("completedAt", "2026-12-06T02:20:44Z")
                .putObject("result").put("replicasBefore", 1).put("replicasAfter", 2);

        ObjectNode before = frame("2026-12-06T02:20:05Z", 1, 1, 100.0, 2200.0, 100.0, 2100.0);
        ((ObjectNode) before.get("probe")).put("targetRps", 15).put("rps", 13.0);
        ((ObjectNode) before.get("services").get(1)).put("cpuQuotaPercent", 10);
        ((ArrayNode) before.get("services")).addObject().put("service", "cart").put("replicas", 1).put("runningReplicas", 0);

        ObjectNode lowLoadLatest = frame("2026-12-06T02:20:55Z", 2, 1, 0.0, 190.0, 0.0, 35.0);
        ((ObjectNode) lowLoadLatest.get("probe")).put("targetRps", 5).put("rps", 5.0);
        ((ObjectNode) lowLoadLatest.get("services").get(1)).put("cpuQuotaPercent", 100);
        ((ArrayNode) lowLoadLatest.get("services")).addObject().put("service", "cart").put("replicas", 1).put("runningReplicas", 1);

        ObjectNode lowLoadEval = StudioExerciseEvaluator.evaluate(
                mapper, criteria, control, lowLoadLatest, List.of(before, lowLoadLatest), initialState);
        assertFalse(lowLoadEval.path("passed").asBoolean(), "Compound Exam with initialLoadRps=15 must fail if load drops to 5 RPS");
        JsonNode loadRule = findRule(lowLoadEval, "LOAD_RPS");
        assertNotNull(loadRule);
        assertFalse(loadRule.path("passed").asBoolean());

        ObjectNode settled = frame("2026-12-06T02:20:58Z", 2, 1, 0.0, 210.0, 0.0, 40.0);
        ((ObjectNode) settled.get("probe")).put("targetRps", 15).put("rps", 15.0);
        ((ObjectNode) settled.get("services").get(1)).put("cpuQuotaPercent", 100);
        ((ArrayNode) settled.get("services")).addObject().put("service", "cart").put("replicas", 1).put("runningReplicas", 1);

        ObjectNode fullEval = StudioExerciseEvaluator.evaluate(
                mapper, criteria, control, settled, List.of(before, settled), initialState);
        assertTrue(fullEval.path("passed").asBoolean());
        assertEquals(7, fullEval.path("totalRules").asInt());
        assertEquals(7, fullEval.path("passedRules").asInt());
        assertEquals(1.0, fullEval.path("impact").path("f1Score").asDouble(), 0.01);
        assertTrue(fullEval.path("outageSummary").isObject());
        assertTrue(fullEval.path("cpuSummary").isObject());
        assertTrue(fullEval.path("scaleSummary").isObject());
        assertEquals(1, fullEval.path("scaleSummary").path("extraPodsUsed").asInt());
        assertEquals(3, fullEval.path("cpuSummary").path("actionsUsed").asInt());
    }

    private ObjectNode frame(String observedAt, int ordersRep, int paymentRep,
                             double probeErr, double probeP95, double edgeErr, double edgeP95) {
        ObjectNode f = mapper.createObjectNode().put("observedAt", observedAt);
        ArrayNode svcs = f.putArray("services");
        svcs.addObject().put("service", "orders").put("replicas", Math.max(1, ordersRep)).put("runningReplicas", ordersRep);
        svcs.addObject().put("service", "payment").put("replicas", Math.max(1, paymentRep)).put("runningReplicas", paymentRep);
        ObjectNode probe = f.putObject("probe")
                .put("targetRps", 10)
                .put("rps", 10.0)
                .put("requests", 10)
                .put("errors", (int) Math.round(probeErr / 10.0))
                .put("errorRatePercent", probeErr)
                .put("p50Ms", probeP95 * 0.6)
                .put("p95Ms", probeP95)
                .put("p99Ms", probeP95 * 1.2);
        probe.putArray("routes").addObject()
                .put("stepId", "s1").put("service", "orders").put("method", "GET").put("path", "/orders")
                .put("requests", 10).put("errors", (int) Math.round(probeErr / 10.0))
                .put("errorRatePercent", probeErr).put("p95Ms", probeP95);
        f.putArray("serviceGraph").addObject()
                .put("client", "orders").put("server", "payment")
                .put("rps", 10.0).put("errorsPerSec", edgeErr / 10.0)
                .put("errorRatePercent", edgeErr).put("p95Ms", edgeP95);
        return f;
    }

    private static JsonNode findRule(ObjectNode eval, String metric) {
        for (JsonNode r : eval.path("rules")) {
            if (metric.equals(r.path("metric").asText())) return r;
        }
        return null;
    }
}
