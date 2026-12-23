package com.mavis.analyzer.runtime.service;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ArrayNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.mavis.analyzer.runtime.service.impl.RuntimeQueueCoordinator;
import com.mavis.common.exception.BusinessException;
import com.mavis.common.exception.ErrorCode;
import jakarta.annotation.PreDestroy;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.context.annotation.Lazy;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;
import org.springframework.web.servlet.mvc.method.annotation.SseEmitter;

import java.time.Instant;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Deque;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicInteger;

/**
 * In-memory ring buffer and SSE fan-out hub for live Studio telemetry.
 * Decouples 1-3s live telemetry frames from Postgres JSONB writes (snapshot every 10s or on capture/finish)
 * while pushing frames to open browser tabs in real time.
 */
@Component
@RequiredArgsConstructor
@Slf4j
public class StudioTelemetryHub {

    static final int MAX_HISTORY_FRAMES = 300;
    static final int MAX_FULL_FRAME_HISTORY = 12;
    /** LIVE-05: a pinned full frame stays resolvable for at most this long (in addition to the size bound). */
    static final long PINNED_FRAME_TTL_MS = 120_000L;
    static final int MAX_RECENT_OBSERVED_AT = 12;
    static final int MAX_SUBSCRIBERS_PER_SESSION = 8;
    static final int MAX_GLOBAL_SUBSCRIBERS = 200;
    static final int MAX_PENDING_EVENTS_PER_SUBSCRIBER = 32;
    static final long DB_SNAPSHOT_INTERVAL_MS = 10_000L;
    private static final long SSE_TIMEOUT_MS = 3_600_000L;
    private static final long IDLE_EVICT_MS = 65 * 60_000L;

    private final ObjectMapper mapper;
    private final ConcurrentHashMap<UUID, SessionStream> streams = new ConcurrentHashMap<>();
    private final AtomicInteger totalSubscribers = new AtomicInteger(0);
    // One virtual thread per subscriber drain task: a slow or stalled SSE socket can no longer
    // head-of-line block the other subscribers (previously a single shared 4-thread pool).
    private final ExecutorService dispatchExecutor = Executors.newThreadPerTaskExecutor(
            Thread.ofVirtual().name("mavis-studio-sse-", 0).factory());

    @Autowired(required = false)
    @Lazy
    private RuntimeQueueCoordinator queueCoordinator;

    void setQueueCoordinator(RuntimeQueueCoordinator queueCoordinator) {
        this.queueCoordinator = queueCoordinator;
    }

    public record TelemetryHubStats(int activeStreams, int totalSubscribers, int maxGlobalSubscribers) {}

    public TelemetryHubStats stats() {
        return new TelemetryHubStats(streams.size(), Math.max(0, totalSubscribers.get()), MAX_GLOBAL_SUBSCRIBERS);
    }

    public record SessionSnapshot(
            JsonNode latestTelemetry,
            String receivedAt,
            List<String> recentObservedAt,
            List<JsonNode> history) {}

    private static final class PendingEvent {
        final SseEmitter.SseEventBuilder builder;
        final UUID heartbeatSessionId;
        final boolean completeAfterSend;
        /** A full state snapshot: on queue overflow this is kept over older telemetry/keepalive events. */
        final boolean stateSnapshot;

        PendingEvent(SseEmitter.SseEventBuilder builder, UUID heartbeatSessionId, boolean completeAfterSend, boolean stateSnapshot) {
            this.builder = builder;
            this.heartbeatSessionId = heartbeatSessionId;
            this.completeAfterSend = completeAfterSend;
            this.stateSnapshot = stateSnapshot;
        }
    }

    private static final class Subscriber {
        final SseEmitter emitter;
        final boolean redactForStudent;
        final AtomicBoolean detached = new AtomicBoolean(false);
        final AtomicBoolean draining = new AtomicBoolean(false);
        final Deque<PendingEvent> pending = new ArrayDeque<>();

        Subscriber(SseEmitter emitter, boolean redactForStudent) {
            this.emitter = emitter;
            this.redactForStudent = redactForStudent;
        }
    }

    private static final class SessionStream {
        JsonNode latestTelemetry;
        String receivedAt;
        long lastPersistedAtMs = 0L;
        volatile long lastTouchedAtMs = System.currentTimeMillis();
        final Deque<String> recentObservedAt = new ArrayDeque<>();
        final Deque<JsonNode> history = new ArrayDeque<>();
        final Deque<PinnedFrame> fullHistory = new ArrayDeque<>();
        long nextFrameSeq;
        final CopyOnWriteArrayList<Subscriber> subscribers = new CopyOnWriteArrayList<>();
    }

    /** A full (uncompacted) telemetry frame retained for exact-frame capture pinning, with its receipt time for TTL expiry. */
    record PinnedFrame(JsonNode frame, long receivedAtMs) {}

    @PreDestroy
    public void shutdown() {
        dispatchExecutor.shutdownNow();
    }

    /**
     * Records a redacted telemetry frame in RAM, fans it out over SSE, and returns whether the caller
     * should persist a durable DB snapshot (first frame, forced, or >= 10s since the last DB snapshot).
     */
    public boolean publish(UUID sessionId, JsonNode redactedTelemetry, String receivedAt, boolean forcePersist) {
        return publish(sessionId, redactedTelemetry, receivedAt, forcePersist, null, System.currentTimeMillis());
    }

    public boolean publish(UUID sessionId, JsonNode redactedTelemetry, String receivedAt, boolean forcePersist, String executionStatus) {
        return publish(sessionId, redactedTelemetry, redactedTelemetry, receivedAt, forcePersist, executionStatus, System.currentTimeMillis());
    }

    public boolean publish(UUID sessionId, JsonNode redactedTelemetry, JsonNode studentTelemetry, String receivedAt, boolean forcePersist, String executionStatus) {
        return publish(sessionId, redactedTelemetry, studentTelemetry, receivedAt, forcePersist, executionStatus, System.currentTimeMillis());
    }

    boolean publish(UUID sessionId, JsonNode redactedTelemetry, String receivedAt, boolean forcePersist, long nowMs) {
        return publish(sessionId, redactedTelemetry, redactedTelemetry, receivedAt, forcePersist, null, nowMs);
    }

    boolean publish(UUID sessionId, JsonNode redactedTelemetry, String receivedAt, boolean forcePersist, String executionStatus, long nowMs) {
        return publish(sessionId, redactedTelemetry, redactedTelemetry, receivedAt, forcePersist, executionStatus, nowMs);
    }

    boolean publish(UUID sessionId, JsonNode redactedTelemetry, JsonNode studentTelemetry, String receivedAt, boolean forcePersist, String executionStatus, long nowMs) {
        SessionStream stream = streams.computeIfAbsent(sessionId, ignored -> new SessionStream());
        ObjectNode compactFrame = buildCompactFrame(redactedTelemetry);
        boolean shouldPersist;
        long frameSequence;
        String frameId;
        JsonNode storedTelemetry;
        synchronized (stream) {
            String prevObserved = stream.latestTelemetry != null
                    ? stream.latestTelemetry.path("observedAt").asText("")
                    : "";
            String nextObserved = redactedTelemetry.path("observedAt").asText("");
            if (!isStrictlyNewer(nextObserved, prevObserved)) {
                log.debug("Ignoring out-of-order Studio telemetry for session {}: observedAt={} latest={}",
                        sessionId, nextObserved, prevObserved);
                return false;
            }
            if (!prevObserved.isBlank()) {
                stream.recentObservedAt.addLast(prevObserved);
                while (stream.recentObservedAt.size() > MAX_RECENT_OBSERVED_AT) {
                    stream.recentObservedAt.removeFirst();
                }
            }
            frameSequence = ++stream.nextFrameSeq;
            frameId = sessionId + "-" + frameSequence;
            compactFrame.put("frameId", frameId);
            compactFrame.put("sequence", frameSequence);
            // Store a copy carrying the issued frameId/sequence so state views, SSE telemetry and
            // capture fallbacks expose the same additive identifiers as the compact history frame.
            // actionRevision was put on the redacted frame by the caller before publish (LIVE-05).
            storedTelemetry = redactedTelemetry.deepCopy();
            if (storedTelemetry instanceof ObjectNode storedObject)
            {
                storedObject.put("frameId", frameId);
                storedObject.put("sequence", frameSequence);
            }
            stream.latestTelemetry = storedTelemetry;
            stream.fullHistory.addLast(new PinnedFrame(storedTelemetry, nowMs));
            while (stream.fullHistory.size() > MAX_FULL_FRAME_HISTORY) stream.fullHistory.removeFirst();
            while (!stream.fullHistory.isEmpty()
                    && nowMs - stream.fullHistory.peekFirst().receivedAtMs() > PINNED_FRAME_TTL_MS) {
                stream.fullHistory.removeFirst();
            }
            stream.receivedAt = receivedAt;
            stream.lastTouchedAtMs = nowMs;
            stream.history.addLast(compactFrame);
            while (stream.history.size() > MAX_HISTORY_FRAMES) {
                stream.history.removeFirst();
            }
            shouldPersist = forcePersist
                    || stream.lastPersistedAtMs == 0L
                    || (nowMs - stream.lastPersistedAtMs) >= DB_SNAPSHOT_INTERVAL_MS;
            if (shouldPersist) {
                stream.lastPersistedAtMs = nowMs;
            }
        }
        if (!stream.subscribers.isEmpty()) {
            ObjectNode fullPayload = buildTelemetryEventPayload(storedTelemetry, compactFrame, receivedAt, executionStatus);
            JsonNode effectiveStudentTelemetry = studentTelemetry != null ? studentTelemetry : redactedTelemetry;
            ObjectNode studentCompact = effectiveStudentTelemetry == redactedTelemetry
                    ? compactFrame
                    : buildCompactFrame(effectiveStudentTelemetry);
            if (studentCompact != compactFrame)
            {
                studentCompact.put("frameId", frameId);
                studentCompact.put("sequence", frameSequence);
                if (compactFrame.hasNonNull("actionRevision")) {
                    studentCompact.put("actionRevision", compactFrame.path("actionRevision").asInt());
                }
            }
            ObjectNode studentPayload = effectiveStudentTelemetry == redactedTelemetry
                    ? fullPayload
                    : buildTelemetryEventPayload(effectiveStudentTelemetry, studentCompact, receivedAt, executionStatus);
            broadcast(stream, "telemetry", studentPayload, fullPayload);
        }
        return shouldPersist;
    }

    private ObjectNode buildTelemetryEventPayload(JsonNode telemetry, ObjectNode compactFrame, String receivedAt, String executionStatus) {
        ObjectNode payload = mapper.createObjectNode();
        payload.set("telemetry", telemetry);
        payload.put("telemetryReceivedAt", receivedAt);
        payload.set("frame", compactFrame);
        if (compactFrame.hasNonNull("frameId")) payload.put("frameId", compactFrame.path("frameId").asText());
        if (compactFrame.hasNonNull("sequence")) payload.put("sequence", compactFrame.path("sequence").asLong());
        if (compactFrame.hasNonNull("actionRevision")) payload.put("actionRevision", compactFrame.path("actionRevision").asInt());
        if (executionStatus != null && !executionStatus.isBlank()) {
            payload.put("executionStatus", executionStatus);
        }
        return payload;
    }

    private static boolean isStrictlyNewer(String candidate, String current) {
        if (candidate == null || candidate.isBlank() || current == null || current.isBlank()) {
            return true;
        }
        try {
            return Instant.parse(candidate).isAfter(Instant.parse(current));
        } catch (RuntimeException ignored) {
            // Keep compatibility with older/custom Runners whose observedAt was not strict ISO-8601.
            return true;
        }
    }

    /** Pushes a state transition (action submitted/acked, finish requested, terminal status) over SSE. */
    public void notifyState(UUID sessionId, JsonNode stateView) {
        notifyState(sessionId, stateView, stateView);
    }

    public void notifyState(UUID sessionId, JsonNode studentStateView, JsonNode fullStateView) {
        SessionStream stream = streams.get(sessionId);
        if (stream == null || stream.subscribers.isEmpty()) {
            return;
        }
        stream.lastTouchedAtMs = System.currentTimeMillis();
        broadcast(stream, "state", studentStateView, fullStateView);
    }

    public boolean hasNonStudentSubscriber(UUID sessionId) {
        SessionStream stream = streams.get(sessionId);
        if (stream == null || stream.subscribers.isEmpty()) return false;
        for (Subscriber sub : stream.subscribers) {
            if (!sub.redactForStudent) return true;
        }
        return false;
    }

    public Optional<SessionSnapshot> latest(UUID sessionId) {
        SessionStream stream = streams.get(sessionId);
        if (stream == null) {
            return Optional.empty();
        }
        synchronized (stream) {
            if (stream.latestTelemetry == null) {
                return Optional.empty();
            }
        return Optional.of(new SessionSnapshot(
                    stream.latestTelemetry.deepCopy(),
                    stream.receivedAt,
                    new ArrayList<>(stream.recentObservedAt),
                    new ArrayList<>(stream.history)));
        }
    }

    public SseEmitter subscribe(UUID sessionId, JsonNode initialState) {
        return subscribe(sessionId, initialState, true);
    }

    /** Returns a bounded full telemetry frame by frameId for capture pinning (empty when expired/unknown). */
    public Optional<JsonNode> pinnedFrame(UUID sessionId, String frameId) {
        return pinnedFrame(sessionId, frameId, System.currentTimeMillis());
    }

    public Optional<JsonNode> pinnedFrame(UUID sessionId, String frameId, long nowMs) {
        if (sessionId == null || frameId == null || frameId.isBlank()) return Optional.empty();
        SessionStream stream = streams.get(sessionId);
        if (stream == null) return Optional.empty();
        synchronized (stream) {
            for (PinnedFrame pinned : stream.fullHistory)
                if (nowMs - pinned.receivedAtMs() <= PINNED_FRAME_TTL_MS
                        && frameId.equals(pinned.frame().path("frameId").asText()))
                    return Optional.of(pinned.frame().deepCopy());
        }
        return Optional.empty();
    }

    /**
     * Backward-compatible pinning for clients that only send the observedAt they rendered.
     * Resolve that exact frame from the bounded history; callers must never accept a newer frame in its place.
     */
    public Optional<JsonNode> pinnedFrameByObservedAt(UUID sessionId, String observedAt) {
        return pinnedFrameByObservedAt(sessionId, observedAt, System.currentTimeMillis());
    }

    public Optional<JsonNode> pinnedFrameByObservedAt(UUID sessionId, String observedAt, long nowMs) {
        if (sessionId == null || observedAt == null || observedAt.isBlank()) return Optional.empty();
        SessionStream stream = streams.get(sessionId);
        if (stream == null) return Optional.empty();
        synchronized (stream) {
            for (PinnedFrame pinned : stream.fullHistory)
                if (nowMs - pinned.receivedAtMs() <= PINNED_FRAME_TTL_MS
                        && observedAt.equals(pinned.frame().path("observedAt").asText()))
                    return Optional.of(pinned.frame().deepCopy());
        }
        return Optional.empty();
    }

    public SseEmitter subscribe(UUID sessionId, JsonNode initialState, boolean redactForStudent) {
        if (totalSubscribers.get() >= MAX_GLOBAL_SUBSCRIBERS) {
            throw new BusinessException(ErrorCode.SERVICE_UNAVAILABLE,
                    "STUDIO_SSE_CAPACITY_EXCEEDED",
                    "Live telemetry stream capacity reached; please retry shortly.");
        }
        SseEmitter emitter = new SseEmitter(SSE_TIMEOUT_MS);
        Subscriber sub = new Subscriber(emitter, redactForStudent);
        final SessionStream[] holder = new SessionStream[1];
        final List<Subscriber> evicted = new ArrayList<>();
        // Atomic compute prevents subscribe() racing with evictIdleStreams() and attaching to an evicted stream.
        streams.compute(sessionId, (ignored, existing) -> {
            SessionStream stream = existing != null ? existing : new SessionStream();
            stream.lastTouchedAtMs = System.currentTimeMillis();
            while (stream.subscribers.size() >= MAX_SUBSCRIBERS_PER_SESSION && !stream.subscribers.isEmpty()) {
                Subscriber oldest = stream.subscribers.remove(0);
                if (detachSubscriber(stream, oldest)) {
                    evicted.add(oldest);
                }
            }
            stream.subscribers.add(sub);
            totalSubscribers.incrementAndGet();
            holder[0] = stream;
            return stream;
        });
        // Never perform network I/O (send/complete) while holding ConcurrentHashMap's bin lock.
        if (!evicted.isEmpty()) {
            dispatchExecutor.execute(() -> {
                for (Subscriber oldest : evicted) {
                    try {
                        oldest.emitter.send(SseEmitter.event().name("evicted").data(java.util.Map.of("reason", "MAX_SUBSCRIBERS_REACHED")));
                    } catch (Exception ignoredSend) {}
                    try { oldest.emitter.complete(); } catch (Exception ignoredComplete) {}
                }
            });
        }
        SessionStream stream = holder[0];
        Runnable detach = () -> detachSubscriber(stream, sub);
        emitter.onCompletion(detach);
        emitter.onTimeout(() -> {
            detach.run();
            try {
                emitter.complete();
            } catch (Exception ignored) {
            }
        });
        emitter.onError(ex -> detach.run());
        try {
            emitter.send(SseEmitter.event().name("state").data(initialState));
        } catch (Exception ex) {
            detach.run();
            emitter.completeWithError(ex);
        }
        return emitter;
    }

    public void notifyTerminalAndClear(UUID sessionId, JsonNode studentStateView, JsonNode fullStateView) {
        SessionStream removed = streams.remove(sessionId);
        if (removed == null) {
            return;
        }
        List<Subscriber> snapshot;
        synchronized (removed) {
            snapshot = new ArrayList<>(removed.subscribers);
            removed.subscribers.clear();
        }
        for (Subscriber sub : snapshot) {
            if (sub.detached.get()) continue;
            JsonNode payload = sub.redactForStudent ? studentStateView : fullStateView;
            enqueueEvent(removed, sub, SseEmitter.event().name("state").data(payload), null, true, true);
        }
    }

    public void clear(UUID sessionId) {
        SessionStream removed = streams.remove(sessionId);
        if (removed == null) {
            return;
        }
        List<Subscriber> snapshot;
        synchronized (removed) {
            snapshot = new ArrayList<>(removed.subscribers);
            removed.subscribers.clear();
        }
        for (Subscriber sub : snapshot) {
            if (sub.detached.compareAndSet(false, true)) {
                totalSubscribers.updateAndGet(v -> Math.max(0, v - 1));
            }
            synchronized (sub.pending) {
                sub.pending.clear();
            }
            try { sub.emitter.complete(); } catch (Exception ignored) {}
        }
    }

    @Scheduled(fixedDelay = 20_000L)
    public void sendHeartbeats() {
        for (var entry : streams.entrySet()) {
            UUID sessionId = entry.getKey();
            SessionStream stream = entry.getValue();
            if (stream.subscribers.isEmpty()) continue;
            for (Subscriber sub : stream.subscribers) {
                if (sub.detached.get()) continue;
                enqueueEvent(stream, sub, SseEmitter.event().comment("keepalive"), sessionId, false, false);
            }
        }
    }

    @Scheduled(fixedDelay = 60_000L)
    public void evictIdleStreams() {
        long cutoff = Instant.now().toEpochMilli() - IDLE_EVICT_MS;
        for (var entry : streams.entrySet()) {
            UUID sessionId = entry.getKey();
            streams.computeIfPresent(sessionId, (id, stream) ->
                    (stream.subscribers.isEmpty() && stream.lastTouchedAtMs < cutoff) ? null : stream);
        }
    }

    private void broadcast(SessionStream stream, String eventName, JsonNode studentPayload, JsonNode fullPayload) {
        for (Subscriber sub : stream.subscribers) {
            if (sub.detached.get()) continue;
            JsonNode payload = sub.redactForStudent ? studentPayload : fullPayload;
            enqueueEvent(stream, sub, SseEmitter.event().name(eventName).data(payload), null, false, "state".equals(eventName));
        }
    }

    private boolean detachSubscriber(SessionStream stream, Subscriber sub) {
        stream.subscribers.remove(sub);
        if (sub.detached.compareAndSet(false, true)) {
            totalSubscribers.updateAndGet(v -> Math.max(0, v - 1));
            synchronized (sub.pending) {
                sub.pending.clear();
            }
            return true;
        }
        return false;
    }

    private void enqueueEvent(SessionStream stream, Subscriber sub, SseEmitter.SseEventBuilder event, UUID heartbeatSessionId, boolean completeAfterSend, boolean stateSnapshot) {
        synchronized (sub.pending) {
            if (sub.detached.get()) return;
            // On overflow do not silently discard the oldest event blindly: a full state snapshot is
            // what re-syncs a slow client, so drop an older non-state event first and always keep the
            // newest state. Only if the queue is entirely state events do we evict the oldest one.
            while (sub.pending.size() >= MAX_PENDING_EVENTS_PER_SUBSCRIBER) {
                PendingEvent neutral = null;
                for (PendingEvent queued : sub.pending) {
                    if (!queued.stateSnapshot) { neutral = queued; break; }
                }
                sub.pending.remove(neutral != null ? neutral : sub.pending.peekFirst());
            }
            sub.pending.addLast(new PendingEvent(event, heartbeatSessionId, completeAfterSend, stateSnapshot));
        }
        if (sub.draining.compareAndSet(false, true)) {
            try {
                dispatchExecutor.execute(() -> drainSubscriber(stream, sub));
            } catch (Exception rejected) {
                sub.draining.set(false);
                // If executor is shutting down, detach cleanly without blocking caller.
                if (detachSubscriber(stream, sub)) {
                    try { sub.emitter.complete(); } catch (Exception ignored) {}
                }
            }
        }
    }

    private void drainSubscriber(SessionStream stream, Subscriber sub) {
        try {
            while (!sub.detached.get()) {
                PendingEvent next;
                synchronized (sub.pending) {
                    next = sub.pending.pollFirst();
                    if (next == null) {
                        sub.draining.set(false);
                        return;
                    }
                }
                try {
                    sub.emitter.send(next.builder);
                    if (next.heartbeatSessionId != null && queueCoordinator != null) {
                        try {
                            queueCoordinator.recordUiHeartbeat(next.heartbeatSessionId);
                        } catch (Exception ex) {
                            log.debug("Failed to record SSE UI heartbeat for session {}: {}", next.heartbeatSessionId, ex.getMessage());
                        }
                    }
                    if (next.completeAfterSend) {
                        if (detachSubscriber(stream, sub)) {
                            try { sub.emitter.complete(); } catch (Exception ignored) {}
                        }
                        return;
                    }
                } catch (Exception ex) {
                    if (detachSubscriber(stream, sub)) {
                        try { sub.emitter.complete(); } catch (Exception ignored) {}
                    }
                    return;
                }
            }
        } finally {
            sub.draining.set(false);
            if (!sub.detached.get()) {
                boolean hasMore;
                synchronized (sub.pending) {
                    hasMore = !sub.pending.isEmpty();
                }
                if (hasMore && sub.draining.compareAndSet(false, true)) {
                    try {
                        dispatchExecutor.execute(() -> drainSubscriber(stream, sub));
                    } catch (Exception ignored) {
                        sub.draining.set(false);
                    }
                }
            }
        }
    }

    /** Strips heavy logs and raw span lists from ring-buffer history frames to keep memory bounded. */
    private ObjectNode buildCompactFrame(JsonNode telemetry) {
        ObjectNode frame = mapper.createObjectNode();
        frame.put("observedAt", telemetry.path("observedAt").asText(""));
        ArrayNode services = frame.putArray("services");
        if (telemetry.path("services").isArray()) {
            for (JsonNode svc : telemetry.path("services")) {
                ObjectNode s = services.addObject();
                s.put("service", svc.path("service").asText(""));
                s.put("replicas", svc.path("replicas").asInt(0));
                s.put("runningReplicas", svc.path("runningReplicas").asInt(0));
                if (svc.has("cpuQuotaPercent") && svc.get("cpuQuotaPercent").isNumber()) {
                    s.put("cpuQuotaPercent", svc.get("cpuQuotaPercent").asInt());
                }
                if (svc.has("stats") && svc.get("stats").isArray()) {
                    s.set("stats", svc.get("stats").deepCopy());
                }
            }
        }
        int spanCount = 0;
        int errorSpanCount = 0;
        if (telemetry.path("spans").isArray()) {
            for (JsonNode span : telemetry.path("spans")) {
                spanCount++;
                String st = span.path("spanStatus").asText("");
                int httpCode = span.path("httpStatusCode").asInt(0);
                if ("ERROR".equalsIgnoreCase(st) || httpCode >= 500 || span.path("circuitOpen").asBoolean(false)) {
                    errorSpanCount++;
                }
            }
        }
        frame.put("spanCount", spanCount);
        frame.put("errorSpanCount", errorSpanCount);
        if (telemetry.has("actionRevision")) frame.put("actionRevision", telemetry.path("actionRevision").asInt());
        if (telemetry.hasNonNull("probe")) {
            frame.set("probe", telemetry.get("probe").deepCopy());
        }
        if (telemetry.hasNonNull("serviceGraph")) {
            frame.set("serviceGraph", telemetry.get("serviceGraph").deepCopy());
        }
        return frame;
    }
}
