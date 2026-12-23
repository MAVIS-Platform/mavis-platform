package com.mavis.analyzer.runtime.service;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import org.junit.jupiter.api.Test;

import java.util.UUID;

import static org.junit.jupiter.api.Assertions.*;

class StudioTelemetryHubTest {

    private final ObjectMapper mapper = new ObjectMapper();
    private final StudioTelemetryHub hub = new StudioTelemetryHub(mapper);

    private ObjectNode frame(String observedAt, String logText) {
        ObjectNode root = mapper.createObjectNode().put("observedAt", observedAt);
        root.putArray("services").addObject()
                .put("service", "orders")
                .put("replicas", 1)
                .put("runningReplicas", 1)
                .put("logs", logText);
        root.putArray("spans").addObject()
                .put("traceId", "a".repeat(32))
                .put("spanId", "1".repeat(16))
                .put("spanStatus", "Error")
                .put("httpStatusCode", 503);
        root.putObject("probe").put("rps", 5.0).put("p95Ms", 42.5);
        return root;
    }

    @Test
    void throttlesDbPersistenceToTenSecondWindowUnlessForced() {
        UUID id = UUID.randomUUID();
        long t0 = 1_000_000L;

        assertTrue(hub.publish(id, frame("t0", "boot"), "r0", false, t0));
        assertFalse(hub.publish(id, frame("t1", "ok"), "r1", false, t0 + 1_000L));
        assertFalse(hub.publish(id, frame("t2", "ok"), "r2", false, t0 + 9_999L));
        assertTrue(hub.publish(id, frame("t3", "ok"), "r3", false, t0 + 10_000L));
        assertTrue(hub.publish(id, frame("t4", "crash"), "r4", true, t0 + 10_500L));

        var latest = hub.latest(id).orElseThrow();
        assertEquals("t4", latest.latestTelemetry().path("observedAt").asText());
        assertEquals(5, latest.history().size());
        assertEquals(4, latest.recentObservedAt().size());

        // History frames keep probe + error counts but omit bulky logs.
        var lastCompact = latest.history().get(4);
        assertEquals(5.0, lastCompact.path("probe").path("rps").asDouble());
        assertEquals(1, lastCompact.path("spanCount").asInt());
        assertEquals(1, lastCompact.path("errorSpanCount").asInt());
        assertFalse(lastCompact.path("services").get(0).has("logs"));
    }

    @Test
    void framesCarryMonotonicSequenceAndFrameId() {
        UUID id = UUID.randomUUID();
        for (int i = 0; i < 3; i++) {
            var f = frame(String.format("2026-12-20T12:00:0%dZ", i), "log");
            f.put("actionRevision", i + 1);
            hub.publish(id, f, "r-" + i, false, i * 1000L);
        }
        var latest = hub.latest(id).orElseThrow();
        assertEquals(3, latest.history().size());
        for (int i = 0; i < 3; i++) {
            var historyFrame = latest.history().get(i);
            assertEquals(i + 1, historyFrame.path("sequence").asLong());
            assertEquals(id + "-" + (i + 1), historyFrame.path("frameId").asText());
            assertEquals(i + 1, historyFrame.path("actionRevision").asInt());
        }
        // A delayed older frame is rejected and must not consume a new sequence/frameId.
        assertFalse(hub.publish(id, frame("2026-12-20T12:00:01Z", "old"), "r-old", false, 4000L));
        assertEquals(3, hub.latest(id).orElseThrow().history().size());
    }

    @Test
    void ringBufferBoundsHistoryToMaxFrames() {
        UUID id = UUID.randomUUID();
        for (int i = 0; i < StudioTelemetryHub.MAX_HISTORY_FRAMES + 25; i++) {
            hub.publish(id, frame("f-" + i, "log"), "r-" + i, false, i * 1_000L);
        }
        var latest = hub.latest(id).orElseThrow();
        assertEquals(StudioTelemetryHub.MAX_HISTORY_FRAMES, latest.history().size());
        assertEquals("f-25", latest.history().get(0).path("observedAt").asText());
        assertEquals("f-" + (StudioTelemetryHub.MAX_HISTORY_FRAMES + 24),
                latest.history().get(StudioTelemetryHub.MAX_HISTORY_FRAMES - 1).path("observedAt").asText());
    }

    @Test
    void latestTelemetryCarriesIssuedFrameIdSequenceAndActionRevision() {
        UUID id = UUID.randomUUID();
        var f = frame("2026-12-20T12:00:00Z", "log");
        f.put("actionRevision", 7);
        hub.publish(id, f, "r0", false, 1_000L);
        var latest = hub.latest(id).orElseThrow().latestTelemetry();
        assertEquals(id + "-1", latest.path("frameId").asText());
        assertEquals(1L, latest.path("sequence").asLong());
        assertEquals(7, latest.path("actionRevision").asInt());
    }

    @Test
    void pinnedFramesExpireBySizeAndTtl() {
        UUID id = UUID.randomUUID();
        long t0 = 1_000_000L;
        hub.publish(id, frame("2026-12-20T12:00:00Z", "a"), "r0", false, t0);
        // Within TTL the exact frame resolves; past TTL it is expired even if still in the size window.
        assertTrue(hub.pinnedFrame(id, id + "-1", t0 + StudioTelemetryHub.PINNED_FRAME_TTL_MS - 1).isPresent());
        assertTrue(hub.pinnedFrame(id, id + "-1", t0 + StudioTelemetryHub.PINNED_FRAME_TTL_MS + 1).isEmpty());
        assertTrue(hub.pinnedFrameByObservedAt(id, "2026-12-20T12:00:00Z", t0 + StudioTelemetryHub.PINNED_FRAME_TTL_MS + 1).isEmpty());
        // Size bound: publishing more than the full-frame window evicts the oldest pinned frames.
        for (int i = 1; i <= StudioTelemetryHub.MAX_FULL_FRAME_HISTORY + 2; i++) {
            hub.publish(id, frame(String.format("2026-12-20T12:01:%02dZ", i), "x"), "r" + i, false, t0 + i * 1_000L);
        }
        assertTrue(hub.pinnedFrame(id, id + "-1", t0 + 20_000L).isEmpty());
        assertTrue(hub.pinnedFrame(id, id + "-" + (StudioTelemetryHub.MAX_FULL_FRAME_HISTORY + 3), t0 + 20_000L).isPresent());
    }

    @Test
    void delayedOrDuplicateFramesCannotReplaceTheLatestObservedState() {
        UUID id = UUID.randomUUID();
        var first = frame("2026-11-28T05:00:02Z", "new state");
        assertTrue(hub.publish(id, first, "received-new", false, 1_000L));

        assertFalse(hub.publish(id, frame("2026-11-28T05:00:01Z", "delayed old state"),
                "received-late", true, 12_000L));
        assertFalse(hub.publish(id, frame("2026-11-28T05:00:02Z", "duplicate"),
                "received-duplicate", true, 13_000L));

        var latest = hub.latest(id).orElseThrow();
        assertEquals("2026-11-28T05:00:02Z", latest.latestTelemetry().path("observedAt").asText());
        assertEquals("new state", latest.latestTelemetry().path("services").get(0).path("logs").asText());
        assertEquals("received-new", latest.receivedAt());
        assertEquals(1, latest.history().size());
        assertTrue(latest.recentObservedAt().isEmpty());
    }

    @Test
    void concurrentSubscribeClearAndNotifyOverSubscriberCapNeverThrows() throws Exception {
        UUID id = UUID.randomUUID();
        ObjectNode initial = mapper.createObjectNode().put("executionStatus", "RUNNING");
        int threads = 6;
        var pool = java.util.concurrent.Executors.newFixedThreadPool(threads);
        var errors = new java.util.concurrent.ConcurrentLinkedQueue<Throwable>();
        try {
            var futures = new java.util.ArrayList<java.util.concurrent.Future<?>>();
            for (int t = 0; t < threads; t++) {
                final int worker = t;
                futures.add(pool.submit(() -> {
                    try {
                        for (int i = 0; i < 40; i++) {
                            var em = hub.subscribe(id, initial, (worker + i) % 2 == 0);
                            hub.notifyState(id, initial, initial);
                            if (i % 7 == 0) {
                                hub.clear(id);
                            } else {
                                em.complete();
                            }
                        }
                    } catch (Throwable ex) {
                        errors.add(ex);
                    }
                }));
            }
            for (var f : futures) {
                f.get();
            }
            assertTrue(errors.isEmpty(), () -> "Unexpected concurrency errors: " + errors);
        } finally {
            hub.clear(id);
            pool.shutdownNow();
        }
    }

    @Test
    void notifyTerminalAndClearDropsStreamAndReleasesSubscriberCount() {
        UUID id = UUID.randomUUID();
        ObjectNode initial = mapper.createObjectNode().put("executionStatus", "RUNNING");
        ObjectNode terminal = mapper.createObjectNode().put("executionStatus", "COMPLETED");
        hub.publish(id, frame("2026-12-19T12:00:00Z", "ok"), "r-0", false, 1_000L);
        hub.subscribe(id, initial, true);
        assertEquals(1, hub.stats().activeStreams());
        assertEquals(1, hub.stats().totalSubscribers());

        hub.notifyTerminalAndClear(id, terminal, terminal);

        assertTrue(hub.latest(id).isEmpty());
        assertEquals(0, hub.stats().activeStreams());
        assertEquals(StudioTelemetryHub.MAX_GLOBAL_SUBSCRIBERS, hub.stats().maxGlobalSubscribers());
    }

    @Test
    void sendHeartbeatsRecordsUiHeartbeatWhenSubscriberAlive() throws Exception {
        var coordinator = org.mockito.Mockito.mock(
                com.mavis.analyzer.runtime.service.impl.RuntimeQueueCoordinator.class);
        hub.setQueueCoordinator(coordinator);
        UUID id = UUID.randomUUID();
        hub.subscribe(id, mapper.createObjectNode().put("executionStatus", "RUNNING"), true);
        hub.sendHeartbeats();
        org.mockito.Mockito.verify(coordinator, org.mockito.Mockito.timeout(2_000L).atLeastOnce())
                .recordUiHeartbeat(id);
        hub.clear(id);
    }
}
