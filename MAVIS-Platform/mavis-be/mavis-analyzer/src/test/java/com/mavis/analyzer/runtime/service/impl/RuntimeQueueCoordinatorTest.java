package com.mavis.analyzer.runtime.service.impl;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.mavis.common.entity.RuntimeSession;
import com.mavis.common.repository.RuntimeSessionRepository;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.test.util.ReflectionTestUtils;

import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Optional;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.*;

@ExtendWith(MockitoExtension.class)
class RuntimeQueueCoordinatorTest {

    @Mock
    private RuntimeSessionRepository repository;

    @Mock
    private RuntimeRunnerDispatcher dispatcher;

    private final ObjectMapper mapper = new ObjectMapper();
    private RuntimeQueueCoordinator coordinator;

    @BeforeEach
    void setUp() {
        coordinator = new RuntimeQueueCoordinator(repository, dispatcher, mapper);
        ReflectionTestUtils.setField(coordinator, "maxActiveStudioSessions", 2);
        ReflectionTestUtils.setField(coordinator, "maxQueuedStudioSessions", 30);
        ReflectionTestUtils.setField(coordinator, "abandonedIdleSeconds", 90L);
        ReflectionTestUtils.setField(coordinator, "dispatchStaleSeconds", 180L);
        ReflectionTestUtils.setField(coordinator, "runnerMode", "AUTO");
    }

    @Test
    void queuePositionReturnsOneBasedFifoRankOnlyForQueuedSessions() {
        OffsetDateTime t2 = OffsetDateTime.now(ZoneOffset.UTC);
        RuntimeSession queued = RuntimeSession.builder().id(UUID.randomUUID()).executionStatus("QUEUED").createdAt(t2).build();
        when(repository.countByExecutionStatusAndCreatedAtBefore("QUEUED", t2)).thenReturn(2L);

        assertThat(coordinator.queuePosition(queued)).isEqualTo(3);

        RuntimeSession running = RuntimeSession.builder().id(UUID.randomUUID()).executionStatus("RUNNING").createdAt(t2).build();
        assertThat(coordinator.queuePosition(running)).isNull();
    }

    @Test
    void capacitySnapshotExposesSlotsQueueAndOldestWaitWithoutDockerProbe() {
        Instant now = Instant.parse("2026-12-22T10:00:00Z");
        when(repository.countActiveNonSimulated(any())).thenReturn(2L);
        when(repository.countByExecutionStatusIn(List.of("QUEUED"))).thenReturn(30L);
        RuntimeSession oldest = RuntimeSession.builder().executionStatus("QUEUED")
                .createdAt(OffsetDateTime.ofInstant(now.minusSeconds(47), ZoneOffset.UTC)).build();
        when(repository.findByExecutionStatusAndCancelRequestedAtIsNullOrderByCreatedAtAsc("QUEUED"))
                .thenReturn(List.of(oldest));

        var snapshot = coordinator.capacitySnapshot(now);
        assertThat(snapshot.allocationMode()).isEqualTo("CAPPED");
        assertThat(snapshot.activeSessions()).isEqualTo(2L);
        assertThat(snapshot.maxActiveSessions()).isEqualTo(2);
        assertThat(snapshot.availableSlots()).isZero();
        assertThat(snapshot.queuedSessions()).isEqualTo(30L);
        assertThat(snapshot.maxQueuedSessions()).isEqualTo(30);
        assertThat(snapshot.oldestWaitSeconds()).isEqualTo(47L);
        assertThat(snapshot.atCapacity()).isTrue();
        assertThat(snapshot.queueFull()).isTrue();
        assertThat(snapshot.toDetails())
                .containsEntry("activeSessions", 2L)
                .containsEntry("maxActiveSessions", 2)
                .containsEntry("availableSlots", 0L)
                .containsEntry("queuedSessions", 30L)
                .containsEntry("maxQueuedSessions", 30)
                .containsEntry("oldestWaitSeconds", 47L)
                .containsEntry("allocationMode", "CAPPED")
                .containsEntry("atCapacity", true)
                .containsEntry("queueFull", true);

        ReflectionTestUtils.setField(coordinator, "maxActiveStudioSessions", 0);
        when(repository.countActiveNonSimulated(any())).thenReturn(0L);
        when(repository.countByExecutionStatusIn(List.of("QUEUED"))).thenReturn(0L);
        var uncapped = coordinator.capacitySnapshot(now);
        assertThat(uncapped.allocationMode()).isEqualTo("ELASTIC_UNCAPPED");
        assertThat(uncapped.availableSlots()).isEqualTo(-1L);
        assertThat(uncapped.atCapacity()).isFalse();
        assertThat(uncapped.queueFull()).isFalse();
    }

    @Test
    void claimNextQueuedForRemoteWorkerTransitionsOldestQueuedAtomically() {
        UUID oldestId = UUID.randomUUID();
        RuntimeSession queued = RuntimeSession.builder()
                .id(oldestId)
                .executionStatus("QUEUED")
                .resourceProject("mavisrun-" + "a".repeat(32))
                .build();
        when(repository.lockOldestQueued()).thenReturn(Optional.of(queued), Optional.empty());
        when(repository.save(any())).thenAnswer(inv -> inv.getArgument(0));

        var claimed = coordinator.claimNextQueuedForRemoteWorker("worker-eu-1", "runsc");

        assertThat(claimed.claimed()).isTrue();
        assertThat(claimed.sessionId()).isEqualTo(oldestId);
        assertThat(queued.getExecutionStatus()).isEqualTo("READY_FOR_DISPATCH");
        verify(repository).save(queued);
        // A second claimer sees the row as locked/claimed (SKIP LOCKED) and gets nothing — no double claim.
        assertThat(coordinator.claimNextQueuedForRemoteWorker("worker-eu-2", "runsc").claimed()).isFalse();
    }

    @Test
    void claimIssuesFencedLeaseAndRotationInvalidatesPreviousOwnerToken() {
        UUID id = UUID.randomUUID();
        RuntimeSession queued = RuntimeSession.builder()
                .id(id)
                .executionStatus("QUEUED")
                .resourceProject("mavisrun-" + "c".repeat(32))
                .build();
        when(repository.lockOldestQueued()).thenReturn(Optional.of(queued), Optional.empty());
        when(repository.save(any())).thenAnswer(inv -> inv.getArgument(0));

        var claimed = coordinator.claimNextQueuedForRemoteWorker("worker-a", "runc");

        assertThat(claimed.claimed()).isTrue();
        assertThat(claimed.ownerId()).isEqualTo("worker-a");
        assertThat(claimed.leaseToken()).isNotBlank().hasSize(64).isEqualTo(queued.getRunnerLeaseToken());
        assertThat(claimed.fenceToken()).isEqualTo(1L);
        assertThat(queued.getRunnerOwnerId()).isEqualTo("worker-a");
        assertThat(queued.getRunnerFenceToken()).isEqualTo(1L);
        assertThat(queued.getRunnerLeaseExpiresAt()).isNotNull();
        // A second claimer cannot obtain the same session.
        assertThat(coordinator.claimNextQueuedForRemoteWorker("worker-b", "runc").claimed()).isFalse();
        // Re-issuing a lease (local dispatcher / recovery delegation) fences the old token and bumps the fence.
        when(repository.findLockedById(id)).thenReturn(Optional.of(queued));
        var rotated = coordinator.issueRunnerLease(id, "worker-b");
        assertThat(rotated.fenceToken()).isEqualTo(2L);
        assertThat(rotated.ownerId()).isEqualTo("worker-b");
        assertThat(rotated.leaseToken()).isNotEqualTo(claimed.leaseToken());
        assertThat(queued.getRunnerOwnerId()).isEqualTo("worker-b");
        assertThat(queued.getRunnerLeaseToken()).isEqualTo(rotated.leaseToken());
    }

    @Test
    void legacyWorkerWithoutLeaseCapabilityCanStillClaimWithoutOwnershipToken() {
        UUID id = UUID.randomUUID();
        RuntimeSession queued = RuntimeSession.builder()
                .id(id).executionStatus("QUEUED")
                .resourceProject("mavisrun-" + "d".repeat(32)).build();
        when(repository.lockOldestQueued()).thenReturn(Optional.of(queued));
        when(repository.save(any())).thenAnswer(inv -> inv.getArgument(0));

        var claimed = coordinator.claimNextQueuedForRemoteWorker("legacy-worker", "runc", false);

        assertThat(claimed.claimed()).isTrue();
        assertThat(claimed.leaseToken()).isNull();
        assertThat(claimed.fenceToken()).isNull();
        assertThat(queued.getRunnerLeaseToken()).isNull();
        assertThat(queued.getExecutionStatus()).isEqualTo("READY_FOR_DISPATCH");
    }

    @Test
    void drainQueuePromotesQueuedSessionsWhenSlotsOpenAndSkipsInRemoteWorkerMode() {
        UUID firstId = UUID.randomUUID();
        RuntimeSession queued = RuntimeSession.builder().id(firstId).executionStatus("QUEUED").resourceProject("mavisrun-" + "b".repeat(32)).build();
        when(dispatcher.isAutoDispatchEnabled()).thenReturn(true);
        when(repository.countActiveNonSimulated(RuntimeQueueCoordinator.IN_FLIGHT_STATUSES)).thenReturn(1L, 2L);
        when(repository.lockOldestQueued()).thenReturn(Optional.of(queued));
        when(repository.save(any())).thenAnswer(inv -> inv.getArgument(0));

        int promoted = coordinator.drainQueueIfCapacityAvailable();

        assertThat(promoted).isEqualTo(1);
        assertThat(queued.getExecutionStatus()).isEqualTo("READY_FOR_DISPATCH");
        verify(dispatcher).dispatchSessionAsync(firstId);

        // In REMOTE_WORKER mode, local dispatcher must never claim queued work.
        ReflectionTestUtils.setField(coordinator, "runnerMode", "REMOTE_WORKER");
        assertThat(coordinator.hasLocalDispatchCapacity()).isFalse();
        assertThat(coordinator.drainQueueIfCapacityAvailable()).isZero();
    }

    @Test
    void cancellingSessionsKeepHoldingCapacityUntilTeardown() {
        assertThat(RuntimeQueueCoordinator.IN_FLIGHT_STATUSES).contains("CANCELLING");
    }

    @Test
    void stuckReaperFailsLostRunnerSessionsAndResolvesSimulatedCancellationImmediately() {
        Instant now = Instant.now();
        UUID lostId = UUID.randomUUID();
        UUID simulatedId = UUID.randomUUID();
        UUID freshId = UUID.randomUUID();
        RuntimeSession lost = RuntimeSession.builder().id(lostId).executionStatus("RUNNING")
                .startedAt(OffsetDateTime.ofInstant(now.minusSeconds(900), ZoneOffset.UTC)).build();
        RuntimeSession fresh = RuntimeSession.builder().id(freshId).executionStatus("RUNNING")
                .startedAt(OffsetDateTime.ofInstant(now.minusSeconds(60), ZoneOffset.UTC)).build();
        RuntimeSession simulated = RuntimeSession.builder().id(simulatedId).executionStatus("CANCELLING")
                .cancelRequestedAt(OffsetDateTime.ofInstant(now.minusSeconds(2), ZoneOffset.UTC))
                .studioControl(mapper.createObjectNode().put("simulatedSandbox", true)).build();
        when(repository.findByExecutionStatusOrderByCreatedAtAsc(any())).thenReturn(List.of());
        when(repository.findByExecutionStatusOrderByCreatedAtAsc("RUNNING")).thenReturn(List.of(lost, fresh));
        when(repository.findByExecutionStatusOrderByCreatedAtAsc("CANCELLING")).thenReturn(List.of(simulated));
        when(repository.findLockedById(lostId)).thenReturn(Optional.of(lost));
        when(repository.findLockedById(simulatedId)).thenReturn(Optional.of(simulated));
        when(repository.save(any())).thenAnswer(inv -> inv.getArgument(0));

        int reaped = coordinator.reapStuckSessions(now);

        assertThat(reaped).isEqualTo(2);
        assertThat(lost.getExecutionStatus()).isEqualTo("FAILED");
        assertThat(lost.getRecoveryResultJson().path("code").asText()).isEqualTo("RUNNER_LOST_RECOVERY_REQUIRED");
        assertThat(simulated.getExecutionStatus()).isEqualTo("CANCELLED");
        assertThat(simulated.getCleanupStatus()).isEqualTo("NOT_APPLICABLE");
        assertThat(fresh.getExecutionStatus()).isEqualTo("RUNNING");
    }

    @Test
    void stuckReaperPreservesLongRunningInteractiveStudioWithFreshRunnerHeartbeat() {
        Instant now = Instant.now();
        UUID activeLongId = UUID.randomUUID();
        UUID silentDeadId = UUID.randomUUID();
        var interactiveCfg = mapper.createObjectNode().put("interactiveStudio", true);

        RuntimeSession activeLong = RuntimeSession.builder()
                .id(activeLongId)
                .executionStatus("RUNNING")
                .scenarioConfig(interactiveCfg)
                .startedAt(OffsetDateTime.ofInstant(now.minusSeconds(1800), ZoneOffset.UTC))
                .studioControl(mapper.createObjectNode()
                        .put("telemetryReceivedAt", OffsetDateTime.ofInstant(now.minusSeconds(5), ZoneOffset.UTC).toString()))
                .build();
        RuntimeSession silentDead = RuntimeSession.builder()
                .id(silentDeadId)
                .executionStatus("RUNNING")
                .scenarioConfig(interactiveCfg)
                .startedAt(OffsetDateTime.ofInstant(now.minusSeconds(1800), ZoneOffset.UTC))
                .studioControl(mapper.createObjectNode()
                        .put("telemetryReceivedAt", OffsetDateTime.ofInstant(now.minusSeconds(700), ZoneOffset.UTC).toString()))
                .build();

        when(repository.findByExecutionStatusOrderByCreatedAtAsc(any())).thenReturn(List.of());
        when(repository.findByExecutionStatusOrderByCreatedAtAsc("RUNNING")).thenReturn(List.of(activeLong, silentDead));
        when(repository.findLockedById(silentDeadId)).thenReturn(Optional.of(silentDead));
        when(repository.save(any())).thenAnswer(inv -> inv.getArgument(0));

        int reaped = coordinator.reapStuckSessions(now);

        assertThat(reaped).isEqualTo(1);
        assertThat(activeLong.getExecutionStatus()).isEqualTo("RUNNING");
        assertThat(silentDead.getExecutionStatus()).isEqualTo("FAILED");
        assertThat(silentDead.getRecoveryResultJson().path("code").asText()).isEqualTo("RUNNER_LOST_RECOVERY_REQUIRED");
    }

    @Test
    void stuckReaperNeverTouchesSessionsTheLocalRunnerIsStillExecuting() {
        Instant now = Instant.now();
        UUID busyId = UUID.randomUUID();
        RuntimeSession busy = RuntimeSession.builder().id(busyId).executionStatus("ALLOCATED")
                .allocatedAt(OffsetDateTime.ofInstant(now.minusSeconds(3600), ZoneOffset.UTC)).build();
        when(repository.findByExecutionStatusOrderByCreatedAtAsc(any())).thenReturn(List.of());
        when(repository.findByExecutionStatusOrderByCreatedAtAsc("ALLOCATED")).thenReturn(List.of(busy));
        when(dispatcher.isExecuting(busyId)).thenReturn(true);

        assertThat(coordinator.reapStuckSessions(now)).isZero();
        assertThat(busy.getExecutionStatus()).isEqualTo("ALLOCATED");
    }

    @Test
    void stuckReaperFreesDeadCancellingSessionAfterCancellingThreshold() {
        Instant now = Instant.now();
        UUID deadId = UUID.randomUUID();
        UUID freshCancelId = UUID.randomUUID();
        RuntimeSession dead = RuntimeSession.builder().id(deadId).executionStatus("CANCELLING")
                .cancelRequestedAt(OffsetDateTime.ofInstant(now.minusSeconds(75), ZoneOffset.UTC)).build();
        RuntimeSession freshCancel = RuntimeSession.builder().id(freshCancelId).executionStatus("CANCELLING")
                .cancelRequestedAt(OffsetDateTime.ofInstant(now.minusSeconds(20), ZoneOffset.UTC)).build();
        when(repository.findByExecutionStatusOrderByCreatedAtAsc(any())).thenReturn(List.of());
        when(repository.findByExecutionStatusOrderByCreatedAtAsc("CANCELLING")).thenReturn(List.of(dead, freshCancel));
        when(repository.findLockedById(deadId)).thenReturn(Optional.of(dead));
        when(repository.save(any())).thenAnswer(inv -> inv.getArgument(0));

        assertThat(coordinator.reapStuckSessions(now)).isEqualTo(1);
        assertThat(dead.getExecutionStatus()).isEqualTo("CANCELLED");
        assertThat(dead.getCompletedAt()).isNotNull();
        assertThat(freshCancel.getExecutionStatus()).isEqualTo("CANCELLING");
    }

    @Test
    void recoverDispatchesAfterRestartReclaimsOrphanedInFlightSessionsAndSweepsDocker() {
        UUID runningId = UUID.randomUUID();
        UUID cancellingId = UUID.randomUUID();
        String runProj = "mavisrun-" + "a".repeat(32);
        String cancelProj = "mavisrun-" + "b".repeat(32);
        RuntimeSession orphanRunning = RuntimeSession.builder().id(runningId).executionStatus("RUNNING")
                .resourceProject(runProj).build();
        RuntimeSession orphanCancelling = RuntimeSession.builder().id(cancellingId).executionStatus("CANCELLING")
                .resourceProject(cancelProj).build();

        java.util.List<List<String>> cmds = new java.util.ArrayList<>();
        RuntimeQueueCoordinator stub = new RuntimeQueueCoordinator(repository, dispatcher, mapper) {
            @Override
            protected CommandOutput runHostCommand(List<String> command, long timeoutSeconds) {
                cmds.add(command);
                return new CommandOutput(0, "");
            }
        };
        ReflectionTestUtils.setField(stub, "runnerMode", "AUTO");
        when(dispatcher.isAutoDispatchEnabled()).thenReturn(true);
        when(repository.findByExecutionStatusOrderByCreatedAtAsc(any())).thenReturn(List.of());
        when(repository.findByExecutionStatusOrderByCreatedAtAsc("RUNNING")).thenReturn(List.of(orphanRunning));
        when(repository.findByExecutionStatusOrderByCreatedAtAsc("CANCELLING")).thenReturn(List.of(orphanCancelling));
        when(repository.findLockedById(runningId)).thenReturn(Optional.of(orphanRunning));
        when(repository.findLockedById(cancellingId)).thenReturn(Optional.of(orphanCancelling));
        when(repository.save(any())).thenAnswer(inv -> inv.getArgument(0));

        stub.recoverDispatchesAfterRestart();

        assertThat(orphanRunning.getExecutionStatus()).isEqualTo("FAILED");
        assertThat(orphanRunning.getRecoveryResultJson().path("code").asText()).isEqualTo("BACKEND_RESTART_RECOVERY");
        assertThat(orphanCancelling.getExecutionStatus()).isEqualTo("CANCELLED");
        assertThat(cmds).anyMatch(c -> c.contains("network") && c.contains(runProj + "_default"));
        assertThat(cmds).anyMatch(c -> c.contains("network") && c.contains(cancelProj + "_default"));
    }

    @Test
    void reapAbandonedStudioSessionsCancelsIdleTabWhenWaitersPresentAndSparesActiveTabs() {
        UUID idleId = UUID.randomUUID();
        UUID activeId = UUID.randomUUID();
        Instant now = Instant.now();

        RuntimeSession idleStudio = RuntimeSession.builder()
                .id(idleId)
                .executionStatus("RUNNING")
                .startedAt(OffsetDateTime.ofInstant(now.minusSeconds(200), ZoneOffset.UTC))
                .scenarioConfig(mapper.createObjectNode().put("interactiveStudio", true))
                .resourceProject("mavisrun-" + "c".repeat(32))
                .build();
        RuntimeSession activeStudio = RuntimeSession.builder()
                .id(activeId)
                .executionStatus("RUNNING")
                .startedAt(OffsetDateTime.ofInstant(now.minusSeconds(200), ZoneOffset.UTC))
                .scenarioConfig(mapper.createObjectNode().put("interactiveStudio", true))
                .resourceProject("mavisrun-" + "d".repeat(32))
                .build();
        coordinator.recordUiHeartbeat(activeId);

        when(repository.countByExecutionStatusIn(List.of("QUEUED"))).thenReturn(1L);
        when(repository.findByExecutionStatusAndCancelRequestedAtIsNullOrderByCreatedAtAsc("RUNNING"))
                .thenReturn(List.of(idleStudio, activeStudio));
        when(repository.findLockedById(idleId)).thenReturn(Optional.of(idleStudio));
        when(repository.save(any())).thenAnswer(inv -> inv.getArgument(0));

        int reaped = coordinator.reapAbandonedStudioSessions(now);

        assertThat(reaped).isEqualTo(1);
        assertThat(idleStudio.getExecutionStatus()).isEqualTo("CANCELLING");
        assertThat(idleStudio.getCancelRequestedAt()).isNotNull();
        assertThat(activeStudio.getExecutionStatus()).isEqualTo("RUNNING");
        assertThat(activeStudio.getCancelRequestedAt()).isNull();
    }

    @Test
    void reapStaleDispatchesMarksUnpickedSessionFailedWithoutKillingFreshPromotion() {
        UUID staleId = UUID.randomUUID();
        UUID freshId = UUID.randomUUID();
        Instant now = Instant.now();

        RuntimeSession stale = RuntimeSession.builder()
                .id(staleId)
                .executionStatus("READY_FOR_DISPATCH")
                .createdAt(OffsetDateTime.ofInstant(now.minusSeconds(600), ZoneOffset.UTC))
                .build();
        RuntimeSession fresh = RuntimeSession.builder()
                .id(freshId)
                .executionStatus("READY_FOR_DISPATCH")
                // Created 10 minutes ago (e.g. waited in QUEUED), but only dispatched 10s ago!
                .createdAt(OffsetDateTime.ofInstant(now.minusSeconds(600), ZoneOffset.UTC))
                .build();

        // First observe stale at t-200s, fresh at t-10s
        when(repository.findByExecutionStatusOrderByCreatedAtAsc("READY_FOR_DISPATCH"))
                .thenReturn(List.of(stale, fresh));
        coordinator.reapStaleDispatches(now.minusSeconds(200));
        coordinator.recordDispatched(freshId);

        when(repository.findLockedById(staleId)).thenReturn(Optional.of(stale));
        when(repository.save(any())).thenAnswer(inv -> inv.getArgument(0));

        int reaped = coordinator.reapStaleDispatches(now);

        assertThat(reaped).isEqualTo(1);
        assertThat(stale.getExecutionStatus()).isEqualTo("FAILED");
        assertThat(stale.getRecoveryResultJson().path("code").asText()).isEqualTo("RUNNER_DISPATCH_TIMEOUT");
        assertThat(fresh.getExecutionStatus()).isEqualTo("READY_FOR_DISPATCH");
    }

    @Test
    void persistedLastUiActivitySparesSessionAfterBackendRestart() {
        UUID resumedId = UUID.randomUUID();
        Instant now = Instant.now();
        var control = mapper.createObjectNode().put("lastUiActivityAt",
                OffsetDateTime.ofInstant(now.minusSeconds(20), ZoneOffset.UTC).toString());
        RuntimeSession resumed = RuntimeSession.builder()
                .id(resumedId)
                .executionStatus("RUNNING")
                .startedAt(OffsetDateTime.ofInstant(now.minusSeconds(300), ZoneOffset.UTC))
                .scenarioConfig(mapper.createObjectNode().put("interactiveStudio", true))
                .studioControl(control)
                .resourceProject("mavisrun-" + "e".repeat(32))
                .build();
        when(repository.countByExecutionStatusIn(List.of("QUEUED"))).thenReturn(2L);
        when(repository.findByExecutionStatusAndCancelRequestedAtIsNullOrderByCreatedAtAsc("RUNNING"))
                .thenReturn(List.of(resumed));

        assertThat(coordinator.reapAbandonedStudioSessions(now)).isZero();
        assertThat(resumed.getExecutionStatus()).isEqualTo("RUNNING");
    }

    @Test
    void sweepOrphanDockerResourcesOnlyRemovesOldTerminalMavisrunProjects() {
        String orphanProj = "mavisrun-" + "1".repeat(32);
        String activeProj = "mavisrun-" + "2".repeat(32);
        Instant now = Instant.now();

        RuntimeSession terminalOld = RuntimeSession.builder()
                .id(UUID.randomUUID())
                .resourceProject(orphanProj)
                .executionStatus("FAILED")
                .completedAt(OffsetDateTime.ofInstant(now.minusSeconds(300), ZoneOffset.UTC))
                .build();
        RuntimeSession stillRunning = RuntimeSession.builder()
                .id(UUID.randomUUID())
                .resourceProject(activeProj)
                .executionStatus("RUNNING")
                .build();

        java.util.List<List<String>> executed = new java.util.ArrayList<>();
        RuntimeQueueCoordinator stub = new RuntimeQueueCoordinator(repository, dispatcher, mapper) {
            @Override
            protected CommandOutput runHostCommand(List<String> command, long timeoutSeconds) {
                executed.add(command);
                String joinedCommand = String.join(" ", command);
                if (command.contains("ps") && command.contains("{{.Label \"com.docker.compose.project\"}}")) {
                    return new CommandOutput(0, orphanProj + "\n" + activeProj + "\nmavis\n");
                }
                if (command.contains("network") && command.contains("-q") && joinedCommand.contains("label=com.docker.compose.project=")) {
                    return new CommandOutput(0, "net-custom-1\n");
                }
                if (command.contains("network") && command.contains("ls")) {
                    return new CommandOutput(0, orphanProj + "|custom-net\n" + activeProj + "_default\n");
                }
                if (command.contains("-aq")) {
                    return new CommandOutput(0, "abc123\n");
                }
                if (command.contains("volume") && command.contains("ls")) {
                    return new CommandOutput(0, "vol1\n");
                }
                return new CommandOutput(0, "");
            }
        };
        when(repository.findByResourceProjectIn(any())).thenReturn(List.of(terminalOld, stillRunning));

        int removed = stub.sweepOrphanDockerResources(now);

        assertThat(removed).isEqualTo(1);
        assertThat(executed).anyMatch(cmd -> cmd.contains("rm") && cmd.contains("abc123"));
        assertThat(executed).anyMatch(cmd -> cmd.contains("network") && cmd.contains(orphanProj + "_default"));
        assertThat(executed).anyMatch(cmd -> cmd.contains("network") && cmd.contains("rm") && cmd.contains("net-custom-1"));
        assertThat(executed).noneMatch(cmd -> cmd.contains(activeProj + "_default") || cmd.contains("net-active-1"));
    }

    @Test
    void runtimeHealthReportsReadinessAndDiskProtectionThresholds() {
        java.util.List<List<String>> pruneCalls = new java.util.ArrayList<>();
        RuntimeQueueCoordinator stub = new RuntimeQueueCoordinator(repository, dispatcher, mapper) {
            @Override
            protected CommandOutput runHostCommand(List<String> command, long timeoutSeconds) {
                pruneCalls.add(command);
                if (command.contains("info")) {
                    return new CommandOutput(0, "{\"runc\":{},\"runsc\":{}}");
                }
                return new CommandOutput(0, "");
            }

            @Override
            protected long usableDiskMiB() {
                return 1024L;
            }

            @Override
            protected long totalDiskMiB() {
                return 40960L;
            }
        };
        ReflectionTestUtils.setField(stub, "lowDiskThresholdMiB", 2048L);
        ReflectionTestUtils.setField(stub, "configuredOciRuntime", "auto");
        ReflectionTestUtils.setField(stub, "runnerMode", "AUTO");

        assertThat(stub.checkAndProtectDiskSpace()).isTrue();
        assertThat(pruneCalls).anyMatch(c -> c.contains("builder") && c.contains("prune"));
        assertThat(pruneCalls).anyMatch(c -> c.contains("image") && c.contains("prune"));

        var health = stub.getRuntimeHealth();
        assertThat(health.gvisorAvailable()).isTrue();
        assertThat(health.effectiveOciRuntime()).isEqualTo("runsc");
        assertThat(health.diskLowWarning()).isTrue();
        assertThat(health.surveyReadiness()).isEqualTo("DEGRADED");
    }

    @Test
    void webhookAlertingFiresForLowDiskQueueWaitAndBootFailureRateWithRateLimiting() {
        Instant now = Instant.now();
        java.util.List<String> sentPayloads = new java.util.ArrayList<>();
        RuntimeQueueCoordinator stub = new RuntimeQueueCoordinator(repository, dispatcher, mapper) {
            @Override
            protected long usableDiskMiB() { return 512L; }
            @Override
            protected boolean sendWebhookPayload(String jsonBody) {
                sentPayloads.add(jsonBody);
                return true;
            }
        };
        ReflectionTestUtils.setField(stub, "alertWebhookUrl", "https://hooks.example.test/mavis");
        ReflectionTestUtils.setField(stub, "lowDiskThresholdMiB", 2048L);
        ReflectionTestUtils.setField(stub, "alertQueueWaitSeconds", 60L);
        ReflectionTestUtils.setField(stub, "alertCooldownSeconds", 600L);

        RuntimeSession oldQueued = RuntimeSession.builder().id(UUID.randomUUID()).executionStatus("QUEUED")
                .createdAt(OffsetDateTime.ofInstant(now.minusSeconds(120), ZoneOffset.UTC)).build();
        when(repository.findByExecutionStatusAndCancelRequestedAtIsNullOrderByCreatedAtAsc("QUEUED"))
                .thenReturn(List.of(oldQueued));
        List<RuntimeSession> recent = List.of(
                RuntimeSession.builder().executionStatus("FAILED").completedAt(OffsetDateTime.ofInstant(now.minusSeconds(30), ZoneOffset.UTC)).build(),
                RuntimeSession.builder().executionStatus("FAILED").completedAt(OffsetDateTime.ofInstant(now.minusSeconds(40), ZoneOffset.UTC)).build(),
                RuntimeSession.builder().executionStatus("COMPLETED").completedAt(OffsetDateTime.ofInstant(now.minusSeconds(50), ZoneOffset.UTC)).build(),
                RuntimeSession.builder().executionStatus("COMPLETED").completedAt(OffsetDateTime.ofInstant(now.minusSeconds(60), ZoneOffset.UTC)).build(),
                RuntimeSession.builder().executionStatus("COMPLETED").completedAt(OffsetDateTime.ofInstant(now.minusSeconds(70), ZoneOffset.UTC)).build()
        );
        when(repository.findTop20ByCompletedAtIsNotNullOrderByCompletedAtDesc()).thenReturn(recent);

        int firstCount = stub.evaluateAndNotifyAlerts(now);
        assertThat(firstCount).isEqualTo(3);
        assertThat(sentPayloads).anyMatch(p -> p.contains("LOW_DISK"));
        assertThat(sentPayloads).anyMatch(p -> p.contains("QUEUE_WAIT"));
        assertThat(sentPayloads).anyMatch(p -> p.contains("HIGH_BOOT_FAILURE_RATE"));

        // Immediate repeat inside cooldown window must send 0 duplicate alerts
        assertThat(stub.evaluateAndNotifyAlerts(now.plusSeconds(30))).isZero();
        // After cooldown elapses, alerts fire again
        assertThat(stub.evaluateAndNotifyAlerts(now.plusSeconds(650))).isEqualTo(3);
    }

    @Test
    void reapAbandonedCancelsInactiveQueuedSessionAndPreservesActiveQueuedHeartbeat() {
        Instant now = Instant.now();
        UUID staleQueuedId = UUID.randomUUID();
        UUID activeQueuedId = UUID.randomUUID();

        var interactiveCfg = mapper.createObjectNode().put("interactiveStudio", true);
        RuntimeSession staleQueued = RuntimeSession.builder()
                .id(staleQueuedId)
                .executionStatus("QUEUED")
                .scenarioStatus("APPROVED")
                .cleanupStatus("NOT_APPLICABLE")
                .scenarioConfig(interactiveCfg)
                .createdAt(OffsetDateTime.ofInstant(now.minusSeconds(400), ZoneOffset.UTC))
                .build();
        RuntimeSession activeQueued = RuntimeSession.builder()
                .id(activeQueuedId)
                .executionStatus("QUEUED")
                .scenarioStatus("APPROVED")
                .cleanupStatus("NOT_APPLICABLE")
                .scenarioConfig(interactiveCfg)
                .createdAt(OffsetDateTime.ofInstant(now.minusSeconds(400), ZoneOffset.UTC))
                .build();

        when(repository.findByExecutionStatusAndCancelRequestedAtIsNullOrderByCreatedAtAsc("RUNNING"))
                .thenReturn(List.of());
        when(repository.findByExecutionStatusAndCancelRequestedAtIsNullOrderByCreatedAtAsc("QUEUED"))
                .thenReturn(List.of(staleQueued, activeQueued));
        when(repository.findLockedById(staleQueuedId)).thenReturn(Optional.of(staleQueued));

        coordinator.recordUiHeartbeat(activeQueuedId);

        int reaped = coordinator.reapAbandonedStudioSessions(now);
        assertThat(reaped).isEqualTo(1);
        assertThat(staleQueued.getExecutionStatus()).isEqualTo("CANCELLED");
        assertThat(staleQueued.getScenarioStatus()).isEqualTo("CANCELLED");
        assertThat(staleQueued.getCompletedAt()).isNotNull();
        assertThat(activeQueued.getExecutionStatus()).isEqualTo("QUEUED");

        // Second sweep immediately after must retain activeQueuedId's heartbeat (not wiped by retainAll)
        when(repository.findByExecutionStatusAndCancelRequestedAtIsNullOrderByCreatedAtAsc("QUEUED"))
                .thenReturn(List.of(activeQueued));
        assertThat(coordinator.reapAbandonedStudioSessions(now.plusSeconds(10))).isZero();
        assertThat(activeQueued.getExecutionStatus()).isEqualTo("QUEUED");
    }

    @Test
    void remoteWorkerHealthRequiresRecentWorkerPollWithin30Seconds() {
        java.util.concurrent.atomic.AtomicBoolean dockerOk = new java.util.concurrent.atomic.AtomicBoolean(true);
        RuntimeQueueCoordinator stub = new RuntimeQueueCoordinator(repository, dispatcher, mapper) {
            @Override
            protected CommandOutput runHostCommand(List<String> command, long timeoutSeconds) {
                return dockerOk.get()
                        ? new CommandOutput(0, "{\"runc\":{}}")
                        : new CommandOutput(1, "");
            }
            @Override
            protected long usableDiskMiB() { return 20_000L; }
            @Override
            protected long totalDiskMiB() { return 40_000L; }
        };
        ReflectionTestUtils.setField(stub, "runnerMode", "REMOTE_WORKER");
        ReflectionTestUtils.setField(stub, "sandboxRegistry", "ghcr.io/org/mavis-sandbox");
        when(repository.lockOldestQueued()).thenReturn(Optional.empty());

        var beforePoll = stub.getRuntimeHealth(Instant.now());
        assertThat(beforePoll.surveyReadiness()).isEqualTo("DEGRADED");
        assertThat(beforePoll.warnings()).anyMatch(w -> w.contains("No remote worker poll"));
        assertThat(beforePoll.warnings()).noneMatch(w -> w.contains("MAVIS_RUNNER_") || w.contains("REMOTE_WORKER"));

        ReflectionTestUtils.setField(stub, "sandboxRegistry", "");
        var missingRegistry = stub.getRuntimeHealth(Instant.now());
        assertThat(missingRegistry.surveyReadiness()).isEqualTo("DEGRADED");
        assertThat(missingRegistry.warnings()).anyMatch(w -> w.contains("shared container registry"));
        assertThat(missingRegistry.warnings()).noneMatch(w -> w.contains("MAVIS_RUNNER_") || w.contains("REMOTE_WORKER"));
        ReflectionTestUtils.setField(stub, "sandboxRegistry", "ghcr.io/org/mavis-sandbox");

        stub.claimNextQueuedForRemoteWorker("worker-vps-1", "runc");
        Instant polledAt = stub.getLastWorkerPollAt();
        assertThat(polledAt).isNotNull();

        var fresh = stub.getRuntimeHealth(polledAt.plusSeconds(10));
        assertThat(fresh.surveyReadiness()).isEqualTo("READY");
        assertThat(fresh.warnings()).isEmpty();

        var stale = stub.getRuntimeHealth(polledAt.plusSeconds(45));
        assertThat(stale.surveyReadiness()).isEqualTo("DEGRADED");
        assertThat(stale.warnings()).anyMatch(w -> w.contains("Remote worker heartbeat is stale"));

        // Control-plane Docker unreachable in REMOTE_WORKER (4A still builds lab images) -> DEGRADED, not BLOCKED
        dockerOk.set(false);
        ReflectionTestUtils.setField(stub, "lastRuntimeProbeMillis", 0L);
        var dockerDown = stub.getRuntimeHealth(polledAt.plusSeconds(10));
        assertThat(dockerDown.surveyReadiness()).isEqualTo("DEGRADED");
        assertThat(dockerDown.warnings()).anyMatch(w -> w.contains("Control-plane Docker unreachable: lab image builds unavailable."));
    }

    @Test
    void uncappedElasticModeDrainsWithoutArtificialCapAndAutoScalesCapacityForecastWithHostHardware() {
        ReflectionTestUtils.setField(coordinator, "maxActiveStudioSessions", 0);
        ReflectionTestUtils.setField(coordinator, "maxQueuedStudioSessions", 0);
        assertThat(coordinator.isUncappedElasticMode()).isTrue();
        assertThat(coordinator.hasLocalDispatchCapacity()).isTrue();

        UUID s1 = UUID.randomUUID();
        UUID s2 = UUID.randomUUID();
        UUID s3 = UUID.randomUUID();
        RuntimeSession q1 = RuntimeSession.builder().id(s1).executionStatus("QUEUED").resourceProject("mavisrun-" + "1".repeat(32)).build();
        RuntimeSession q2 = RuntimeSession.builder().id(s2).executionStatus("QUEUED").resourceProject("mavisrun-" + "2".repeat(32)).build();
        RuntimeSession q3 = RuntimeSession.builder().id(s3).executionStatus("QUEUED").resourceProject("mavisrun-" + "3".repeat(32)).build();
        when(dispatcher.isAutoDispatchEnabled()).thenReturn(true);
        when(repository.lockOldestQueued()).thenReturn(Optional.of(q1), Optional.of(q2), Optional.of(q3), Optional.empty());
        when(repository.save(any())).thenAnswer(inv -> inv.getArgument(0));

        assertThat(coordinator.drainQueueIfCapacityAvailable()).isEqualTo(3);
        verify(dispatcher).dispatchSessionAsync(s1);
        verify(dispatcher).dispatchSessionAsync(s2);
        verify(dispatcher).dispatchSessionAsync(s3);

        // Verify hardware-driven capacity forecast scales automatically from 4c/8GB -> 16c/32GB with zero config edits.
        RuntimeQueueCoordinator stub = new RuntimeQueueCoordinator(repository, dispatcher, mapper) {
            @Override
            protected CommandOutput runHostCommand(List<String> command, long timeoutSeconds) {
                return new CommandOutput(0, "{\"runc\":{}}");
            }
            @Override
            protected long usableDiskMiB() { return 10_000L; }
            @Override
            protected long totalDiskMiB() { return 30_000L; }
        };
        ReflectionTestUtils.setField(stub, "runnerMode", "REMOTE_WORKER");
        ReflectionTestUtils.setField(stub, "maxActiveStudioSessions", 0);
        Instant t0 = Instant.now();

        // 4 vCPU / 8 GB RAM worker
        stub.recordWorkerTelemetry("worker-1", "runc", 4, 8192L, 5800L, 30_000L, 12_000L, 3, 0, t0);
        when(repository.countActiveNonSimulated(RuntimeQueueCoordinator.IN_FLIGHT_STATUSES)).thenReturn(3L);
        var small = stub.getRuntimeHealth(t0.plusSeconds(5));
        assertThat(small.allocationMode()).isEqualTo("ELASTIC_UNCAPPED");
        assertThat(small.workerNodeCount()).isEqualTo(1);
        assertThat(small.hostCpuCores()).isEqualTo(4);
        assertThat(small.hostRamTotalMiB()).isEqualTo(8192L);
        assertThat(small.diskFreeMiB()).isEqualTo(12_000L);
        assertThat(small.estimatedSmoothUsers()).isBetween(3, 6);
        assertThat(small.estimatedMaxUsers()).isBetween(20, 35);
        assertThat(small.perUserCpuCores()).isEqualTo(1.2);

        // Server upgraded to 16 vCPU / 32 GB RAM -> capacity jumps ~4x immediately on next heartbeat.
        stub.recordWorkerTelemetry("worker-1", "runc", 16, 32768L, 27000L, 120_000L, 90_000L, 10, 0, t0.plusSeconds(10));
        when(repository.countActiveNonSimulated(RuntimeQueueCoordinator.IN_FLIGHT_STATUSES)).thenReturn(10L);
        var upgraded = stub.getRuntimeHealth(t0.plusSeconds(15));
        assertThat(upgraded.hostCpuCores()).isEqualTo(16);
        assertThat(upgraded.hostRamTotalMiB()).isEqualTo(32768L);
        assertThat(upgraded.estimatedSmoothUsers()).isGreaterThan(small.estimatedSmoothUsers() * 3);
        assertThat(upgraded.estimatedMaxUsers()).isGreaterThan(small.estimatedMaxUsers() * 3);
        assertThat(upgraded.perUserRamMiB()).isGreaterThan(2000L);
    }

    @Test
    void sweepOrphanDockerResourcesForAdminRejectsUnavailableDockerAndSkipsRemoteWorker() {
        RuntimeQueueCoordinator downLocal = new RuntimeQueueCoordinator(repository, dispatcher, mapper) {
            @Override
            protected CommandOutput runHostCommand(List<String> command, long timeoutSeconds) {
                return new CommandOutput(1, "");
            }
        };
        ReflectionTestUtils.setField(downLocal, "runnerMode", "AUTO");
        org.assertj.core.api.Assertions.assertThatThrownBy(() -> downLocal.sweepOrphanDockerResourcesForAdmin(Instant.now()))
                .isInstanceOf(com.mavis.common.exception.BusinessException.class)
                .satisfies(ex -> assertThat(((com.mavis.common.exception.BusinessException) ex).getStableCode())
                        .isEqualTo("DOCKER_DAEMON_UNAVAILABLE"));

        RuntimeQueueCoordinator remoteStub = new RuntimeQueueCoordinator(repository, dispatcher, mapper);
        ReflectionTestUtils.setField(remoteStub, "runnerMode", "REMOTE_WORKER");
        var skipped = remoteStub.sweepOrphanDockerResourcesForAdmin(Instant.now());
        assertThat(skipped.status()).isEqualTo("SKIPPED_REMOTE_WORKER");
        assertThat(skipped.orphansRemoved()).isZero();
    }

    @Test
    void clearSessionTrackingClearsTelemetryHub() {
        var hub = mock(com.mavis.analyzer.runtime.service.StudioTelemetryHub.class);
        coordinator.setTelemetryHub(hub);
        UUID id = UUID.randomUUID();
        coordinator.recordUiHeartbeat(id);
        coordinator.recordRunnerActivity(id);
        coordinator.clearSessionTracking(id);
        verify(hub).clear(id);
    }

    @Test
    void renewRunnerLeaseExtendsExpiryWithoutRotatingOwnerTokenOrFence() {
        UUID id = UUID.randomUUID();
        OffsetDateTime old = OffsetDateTime.now().plusSeconds(2);
        RuntimeSession session = RuntimeSession.builder().id(id).executionStatus("RUNNING")
                .runnerOwnerId("worker-a").runnerLeaseToken("lease-current").runnerFenceToken(4L)
                .runnerLeaseExpiresAt(old).build();
        when(repository.save(any())).thenAnswer(inv -> inv.getArgument(0));

        OffsetDateTime renewed = coordinator.renewRunnerLease(session);

        assertThat(renewed).isNotNull().isAfter(old.plusSeconds(60));
        assertThat(session.getRunnerLeaseExpiresAt()).isEqualTo(renewed);
        assertThat(session.getRunnerLeaseToken()).isEqualTo("lease-current");
        assertThat(session.getRunnerOwnerId()).isEqualTo("worker-a");
        assertThat(session.getRunnerFenceToken()).isEqualTo(4L);
        verify(repository).save(session);
    }

    @Test
    void legacySessionWithoutLeaseTokenIsNeverModifiedByRenewal() {
        RuntimeSession legacy = RuntimeSession.builder().id(UUID.randomUUID()).executionStatus("RUNNING")
                .runnerLeaseExpiresAt(OffsetDateTime.now().plusSeconds(2)).build();
        assertThat(coordinator.renewRunnerLease(legacy)).isNull();
        assertThat(coordinator.renewRunnerLeaseIfNeeded(legacy)).isFalse();
        assertThat(legacy.getRunnerLeaseExpiresAt()).isNotNull();
        verify(repository, never()).save(any());
    }

    @Test
    void slidingRenewalWritesOnlyWhenExpiryIsMissingOrWithinHalfTtl() {
        UUID id = UUID.randomUUID();
        RuntimeSession session = RuntimeSession.builder().id(id).executionStatus("RUNNING")
                .runnerOwnerId("worker-a").runnerLeaseToken("lease-current").runnerFenceToken(4L)
                .runnerLeaseExpiresAt(OffsetDateTime.now().plusSeconds(100)).build();
        when(repository.save(any())).thenAnswer(inv -> inv.getArgument(0));

        OffsetDateTime far = session.getRunnerLeaseExpiresAt();
        assertThat(coordinator.renewRunnerLeaseIfNeeded(session)).isFalse();
        assertThat(session.getRunnerLeaseExpiresAt()).isEqualTo(far);
        verify(repository, never()).save(any());

        OffsetDateTime soon = OffsetDateTime.now().plusSeconds(2);
        session.setRunnerLeaseExpiresAt(soon);
        assertThat(coordinator.renewRunnerLeaseIfNeeded(session)).isTrue();
        assertThat(session.getRunnerLeaseExpiresAt()).isAfter(soon.plusSeconds(60));
        verify(repository, times(1)).save(session);

        session.setRunnerLeaseExpiresAt(null);
        assertThat(coordinator.renewRunnerLeaseIfNeeded(session)).isTrue();
        assertThat(session.getRunnerLeaseExpiresAt()).isAfter(OffsetDateTime.now().plusSeconds(60));
        verify(repository, times(2)).save(session);
    }
    @Test
    void cleanupAuthorizationFenceDeniesNewClaimsAndLeaseIssuance() {
        UUID id = UUID.randomUUID();
        RuntimeSession session = RuntimeSession.builder()
                .id(id)
                .executionStatus("QUEUED")
                .resourceProject("mavisrun-" + "d".repeat(32))
                .build();
        var control = mapper.createObjectNode();
        control.putObject("cleanupAuthorization").put("authorizedAt", "2026-12-20T00:00:00Z").put("reason", "LEASE_EXPIRED");
        session.setStudioControl(control);
        when(repository.lockOldestQueued()).thenReturn(Optional.of(session));
        when(repository.findLockedById(id)).thenReturn(Optional.of(session));
        when(repository.save(any())).thenAnswer(inv -> inv.getArgument(0));

        var claimed = coordinator.claimNextQueuedForRemoteWorker("worker-new", "runc");
        assertThat(claimed.claimed()).isFalse();
        assertThat(session.getExecutionStatus()).isEqualTo("CLEANUP_PENDING");
        assertThat(session.getRunnerLeaseToken()).isNull();
        verify(repository).save(session);

        assertThat(coordinator.issueRunnerLease(id, "worker-new")).isNull();
        assertThat(session.getRunnerLeaseToken()).isNull();
        assertThat(session.getRunnerFenceToken()).isEqualTo(0L);
    }
}
