using System.Diagnostics;
using System.Net;
using System.Reflection;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using MAVIS.Runner;

namespace MAVIS.Worker.Tests.Integration;

/// <summary>GÓI 1B — durable action journal, crash recovery, action heartbeat and ownership fencing.</summary>
public sealed class StudioActionJournalTests : IDisposable
{
    private readonly string _root = Path.Combine(Path.GetTempPath(), "mavis-studio-journal-" + Guid.NewGuid().ToString("N"));
    private const string SessionId = "s1";
    private const string ResourceProject = "mavisrun-0123456789abcdef0123456789abcdef";
    private const string Lease = "lease-abcdef0123456789";

    [Fact]
    public async Task Journal_WritesExecutingBeforeDockerAndAckPendingBeforeAck_NoRawEnvValue()
    {
        var actionId = Guid.NewGuid().ToString();
        var backend = new Backend { ActionId = actionId };
        var envValue = "SUPER_SECRET_ENV_VALUE_123";
        backend.OnCommands = (b, index, ct) => Task.FromResult(index == 1
            ? b.Command(actionId, "SET_ENV", "orders", envKey: "FEATURE_FLAG", envValue: envValue)
            : b.Finish());
        string? journalAtAck = null;
        backend.OnAck = (b, index, raw, payload, ct) =>
        {
            journalAtAck = File.ReadAllText(JournalPath(actionId));
            return Task.FromResult(b.AckOk(b.ActionId, payload.GetProperty("status").GetString()!));
        };
        var docker = new TestDocker();
        using var studio = CreateClient(backend);
        var session = CreateSession(docker, studio);

        var actions = await session.ExecuteInfrastructureActionsAsync(CancellationToken.None);

        Assert.Single(actions);
        Assert.NotNull(journalAtAck);
        using var atAck = JsonDocument.Parse(journalAtAck!);
        Assert.Equal("ACK_PENDING", atAck.RootElement.GetProperty("phase").GetString());
        Assert.Equal("CONFIRMED", atAck.RootElement.GetProperty("status").GetString());
        Assert.True(atAck.RootElement.GetProperty("result").GetProperty("confirmed").GetBoolean());
        Assert.False(string.IsNullOrWhiteSpace(atAck.RootElement.GetProperty("startedAt").GetString()));
        Assert.False(string.IsNullOrWhiteSpace(atAck.RootElement.GetProperty("completedAt").GetString()));
        Assert.False(string.IsNullOrWhiteSpace(atAck.RootElement.GetProperty("lastHeartbeatAt").GetString()));
        Assert.False(string.IsNullOrWhiteSpace(atAck.RootElement.GetProperty("requestedAt").GetString()));
        Assert.False(string.IsNullOrWhiteSpace(atAck.RootElement.GetProperty("dispatchedAt").GetString()));
        Assert.DoesNotContain(envValue, journalAtAck);
        Assert.Contains("FEATURE_FLAG", journalAtAck);
        Assert.False(string.IsNullOrWhiteSpace(atAck.RootElement.GetProperty("envValueHash").GetString()));
        var rawFinal = File.ReadAllText(JournalPath(actionId));
        Assert.DoesNotContain(envValue, rawFinal);
        using var final = JsonDocument.Parse(rawFinal);
        Assert.Equal("ACKED", final.RootElement.GetProperty("phase").GetString());
        var requested = DateTimeOffset.Parse(final.RootElement.GetProperty("requestedAt").GetString()!);
        var dispatched = DateTimeOffset.Parse(final.RootElement.GetProperty("dispatchedAt").GetString()!);
        var started = DateTimeOffset.Parse(final.RootElement.GetProperty("startedAt").GetString()!);
        var heartbeat = DateTimeOffset.Parse(final.RootElement.GetProperty("lastHeartbeatAt").GetString()!);
        var completed = DateTimeOffset.Parse(final.RootElement.GetProperty("completedAt").GetString()!);
        Assert.True(requested <= dispatched && dispatched <= started && started <= heartbeat && heartbeat <= completed);
        Assert.True(StudioActionJournal.FinalizeSession(_root, ResourceProject));
        Assert.False(File.Exists(JournalPath(actionId)));
    }

    [Fact]
    public async Task DuplicateAfterLostAckAndRestart_ReplaysSamePayload_WithoutReexecutingDocker()
    {
        var actionId = Guid.NewGuid().ToString();
        var backend = new Backend { ActionId = actionId };
        string? committedRaw = null;
        var ackCount = 0;
        backend.OnCommands = (b, index, ct) => Task.FromResult(index is 1 or 3
            ? b.Command(actionId, "SCALE", "orders", 2)
            : b.Finish());
        backend.OnAck = async (b, index, raw, payload, ct) =>
        {
            var n = Interlocked.Increment(ref ackCount);
            if (n == 1)
            {
                committedRaw = raw;
                throw new HttpRequestException("Simulated lost ACK response after backend commit.");
            }
            Assert.Equal(committedRaw, raw);
            return b.AckOk(actionId, payload.GetProperty("status").GetString()!);
        };
        var docker = new TestDocker();
        using var studio = CreateClient(backend);
        var session1 = CreateSession(docker, studio, ackRetryDelay: TimeSpan.FromMilliseconds(10));
        var first = await session1.ExecuteInfrastructureActionsAsync(CancellationToken.None);
        Assert.Single(first);
        Assert.Equal(1, docker.ScaleExecutions);
        Assert.Equal("ACKED", StudioActionJournal.TryRead(_root, SessionId, ResourceProject, actionId)!.Phase);

        // Simulate a new Runner process receiving the same command again after a backend re-offer/restart.
        var session2 = CreateSession(docker, studio, ackRetryDelay: TimeSpan.FromMilliseconds(10));
        var second = await session2.ExecuteInfrastructureActionsAsync(CancellationToken.None);

        Assert.Single(second);
        Assert.Equal(1, docker.ScaleExecutions);
        Assert.Equal(3, backend.AckRawPayloads.Count);
        Assert.All(backend.AckRawPayloads, raw => Assert.Equal(committedRaw, raw));
        Assert.Equal(4, backend.CommandPolls);
    }

    [Fact]
    public async Task CrashAfterDockerExecution_ExecutingJournal_ReconcilesFromInspection_NoReexecution()
    {
        var actionId = Guid.NewGuid().ToString();
        var backend = new Backend { ActionId = actionId };
        backend.OnCommands = (b, index, ct) => Task.FromResult(index == 1
            ? b.Command(actionId, "START", "orders")
            : b.Finish());
        var docker = new TestDocker(initialOrders: 0);
        var item = new RuntimeInfrastructureActionDefinition("START", "orders");
        var requested = DateTimeOffset.UtcNow.AddSeconds(-2);
        StudioActionJournal.CreateExecuting(_root, SessionId, ResourceProject, actionId, item, requested, requested.AddMilliseconds(10),
            new StudioActionBeforeState(1, 0, 0, ["orders-1"]));
        // The Docker side effect happened just before the crash, but the result/ACK_PENDING was never persisted.
        docker.SetRunning("orders", 1);
        using var studio = CreateClient(backend);
        var session = CreateSession(docker, studio);

        var actions = await session.ExecuteInfrastructureActionsAsync(CancellationToken.None);

        var action = Assert.Single(actions);
        Assert.True(action.Confirmed);
        Assert.Equal("START", action.Action);
        Assert.Equal(0, action.ReplicasBefore);
        Assert.Equal(1, action.ReplicasAfter);
        Assert.Equal(0, docker.MutatingCalls);
        Assert.Empty(docker.StartCalls);
        Assert.Single(backend.AckPayloads);
        var payload = backend.AckPayloads[0];
        Assert.Equal("CONFIRMED", payload.GetProperty("status").GetString());
        var entry = StudioActionJournal.TryRead(_root, SessionId, ResourceProject, actionId)!;
        Assert.Equal("ACKED", entry.Phase);
        Assert.Equal("RECONSTRUCTED_FROM_DOCKER_STATE", entry.RecoveryReason);
        Assert.NotNull(entry.RecoveryEvidence);
        Assert.Contains("POSTCONDITION_VERIFIED", entry.RecoveryEvidence!.ToJsonString());
    }

    [Fact]
    public async Task CrashAfterDockerExecution_AmbiguousJournal_NeverConfirmsOrReexecutes_AndBlocksFinish()
    {
        var actionId = Guid.NewGuid().ToString();
        var backend = new Backend { ActionId = actionId };
        backend.OnCommands = (b, index, ct) => Task.FromResult(index == 1
            ? b.Command(actionId, "START", "orders")
            : b.Finish());
        backend.OnAck = (b, index, raw, payload, ct) => Task.FromResult(b.AckOk(b.ActionId, payload.GetProperty("status").GetString()!));
        var docker = new TestDocker(initialOrders: 0);
        var item = new RuntimeInfrastructureActionDefinition("START", "orders");
        var requested = DateTimeOffset.UtcNow.AddSeconds(-2);
        StudioActionJournal.CreateExecuting(_root, SessionId, ResourceProject, actionId, item, requested, requested.AddMilliseconds(10),
            new StudioActionBeforeState(1, 0, 0, ["orders-1"]));
        // Current Docker state does not satisfy START's post-condition and SET_ENV/other actions would be unverifiable.
        using var studio = CreateClient(backend);
        var session = CreateSession(docker, studio);

        var failure = await Assert.ThrowsAsync<RuntimeStageException>(() =>
            session.ExecuteInfrastructureActionsAsync(CancellationToken.None));

        Assert.Equal("ACTION_RECOVERY_REQUIRED", failure.Code);
        Assert.Empty(session.ObservedInfrastructureActions);
        Assert.Equal(0, docker.MutatingCalls);
        Assert.Empty(docker.StartCalls);
        var payload = Assert.Single(backend.AckPayloads);
        Assert.Equal("FAILED", payload.GetProperty("status").GetString());
        Assert.Equal("ACTION_RECOVERY_REQUIRED", payload.GetProperty("errorCode").GetString());
        Assert.DoesNotContain(backend.AckRawPayloads, raw => raw.Contains("\"status\":\"CONFIRMED\""));
        var entry = StudioActionJournal.TryRead(_root, SessionId, ResourceProject, actionId)!;
        Assert.Equal("RECOVERY_REQUIRED", entry.Phase);
        Assert.Equal("POSTCONDITION_NOT_MET", entry.RecoveryReason);
        Assert.False(StudioActionJournal.FinalizeSession(_root, ResourceProject));
        Assert.True(File.Exists(JournalPath(actionId)));
    }

    [Fact]
    public async Task ActionHeartbeat_ContinuesWhileDockerCliWaits_AndCarriesLeaseHeader()
    {
        var actionId = Guid.NewGuid().ToString();
        var backend = new Backend { ActionId = actionId };
        backend.OnCommands = (b, index, ct) => Task.FromResult(index == 1
            ? b.Command(actionId, "START", "orders")
            : b.Finish());
        var docker = new TestDocker(initialOrders: 0) { HangStart = true };
        using var studio = CreateClient(backend, ownership: true);
        var session = CreateSession(docker, studio, heartbeatInterval: TimeSpan.FromMilliseconds(30));

        var execution = session.ExecuteInfrastructureActionsAsync(CancellationToken.None);
        await docker.StartEntered.Task.WaitAsync(TimeSpan.FromSeconds(3));
        await WaitUntilAsync(() => backend.HeartbeatCount >= 2, TimeSpan.FromSeconds(3));
        Assert.False(execution.IsCompleted, "Docker CLI should still be waiting while heartbeats continue.");
        docker.ReleaseStart.TrySetResult(true);
        var actions = await execution.WaitAsync(TimeSpan.FromSeconds(5));

        Assert.Single(actions);
        Assert.True(backend.HeartbeatCount >= 2);
        Assert.NotEmpty(backend.HeartbeatLeaseHeaders);
        Assert.All(backend.HeartbeatLeaseHeaders, h => Assert.Equal(Lease, h));
        Assert.Single(backend.AckRawPayloads);
        Assert.Equal("CONFIRMED", backend.AckPayloads[0].GetProperty("status").GetString());
        var entry = StudioActionJournal.TryRead(_root, SessionId, ResourceProject, actionId)!;
        Assert.Equal("ACKED", entry.Phase);
        Assert.NotNull(entry.LastHeartbeatAt);
        Assert.NotNull(entry.StartedAt);
        Assert.True(entry.LastHeartbeatAt >= entry.StartedAt);
    }

    [Fact]
    public async Task StaleActionHeartbeat_AbortsInFlightDocker_NoAck_KeepsRecoveryJournal()
    {
        var actionId = Guid.NewGuid().ToString();
        var backend = new Backend { ActionId = actionId };
        backend.OnCommands = (b, index, ct) => Task.FromResult(index == 1
            ? b.Command(actionId, "START", "orders")
            : b.Finish());
        var heartbeatCalls = 0;
        backend.OnHeartbeat = (b, index, ct) =>
        {
            var n = Interlocked.Increment(ref heartbeatCalls);
            return Task.FromResult(n == 1
                ? b.HeartbeatOk(actionId)
                : b.HeartbeatOk(actionId, accepted: false, actionStatus: "INTERRUPTED", cancelRequested: true));
        };
        var docker = new TestDocker(initialOrders: 0) { HangStart = true };
        using var studio = CreateClient(backend, ownership: true);
        using var cts = new CancellationTokenSource(TimeSpan.FromSeconds(4));
        var session = CreateSession(docker, studio, heartbeatInterval: TimeSpan.FromMilliseconds(25),
            onRemoteCancel: cts.Cancel);

        var execution = session.ExecuteInfrastructureActionsAsync(cts.Token);
        await docker.StartEntered.Task.WaitAsync(TimeSpan.FromSeconds(2));
        await Assert.ThrowsAnyAsync<OperationCanceledException>(() => execution.WaitAsync(TimeSpan.FromSeconds(3)));
        await docker.StartAborted.Task.WaitAsync(TimeSpan.FromSeconds(2));

        Assert.True(backend.HeartbeatCount >= 2);
        Assert.Empty(backend.AckRawPayloads);
        Assert.Equal(1, docker.MutatingCalls);
        var entry = StudioActionJournal.TryRead(_root, SessionId, ResourceProject, actionId)!;
        Assert.Equal("RECOVERY_REQUIRED", entry.Phase);
        Assert.Equal("CANCELLED_DURING_EXECUTION", entry.RecoveryReason);
    }

    [Fact]
    public async Task OwnershipLost_HeartbeatFencesOldRunner_AbortsDocker_NoAckAndSkipsCleanup()
    {
        var actionId = Guid.NewGuid().ToString();
        var backend = new Backend { ActionId = actionId };
        backend.OnCommands = (b, index, ct) => Task.FromResult(index == 1
            ? b.Command(actionId, "START", "orders")
            : b.Finish());
        var heartbeatCalls = 0;
        backend.OnHeartbeat = (b, index, ct) =>
        {
            var n = Interlocked.Increment(ref heartbeatCalls);
            return Task.FromResult(n == 1
                ? b.HeartbeatOk(actionId)
                : Backend.OwnershipLost());
        };
        var docker = new TestDocker(initialOrders: 0) { HangStart = true };
        using var studio = CreateClient(backend, ownership: true);
        using var cts = new CancellationTokenSource(TimeSpan.FromSeconds(4));
        var session = CreateSession(docker, studio, heartbeatInterval: TimeSpan.FromMilliseconds(25),
            onRemoteCancel: cts.Cancel);

        var execution = session.ExecuteInfrastructureActionsAsync(cts.Token);
        await docker.StartEntered.Task.WaitAsync(TimeSpan.FromSeconds(2));
        await Assert.ThrowsAnyAsync<OperationCanceledException>(() => execution.WaitAsync(TimeSpan.FromSeconds(3)));
        await docker.StartAborted.Task.WaitAsync(TimeSpan.FromSeconds(2));

        Assert.True(backend.HeartbeatCount >= 2);
        Assert.Empty(backend.AckRawPayloads);
        Assert.Equal(1, docker.MutatingCalls);
        Assert.False(await session.CleanupAsync(CancellationToken.None));
        Assert.Equal(0, docker.DownCalls);
        Assert.Equal(1, docker.MutatingCalls);
        var entry = StudioActionJournal.TryRead(_root, SessionId, ResourceProject, actionId)!;
        Assert.Equal("RECOVERY_REQUIRED", entry.Phase);
        Assert.Equal("OWNERSHIP_LOST_DURING_EXECUTION", entry.RecoveryReason);
        Assert.True(await session.CleanupAsync(CancellationToken.None) == false);
        Assert.Equal(0, docker.DownCalls);
    }

    [Fact]
    public async Task Journal_RejectsDifferentCommandForSameActionId_WithoutAckOrOverwrite()
    {
        var actionId = Guid.NewGuid().ToString();
        var backend = new Backend { ActionId = actionId };
        backend.OnCommands = (b, index, ct) => Task.FromResult(index == 1
            ? b.Command(actionId, "SCALE", "orders", 3)
            : b.Finish());
        var docker = new TestDocker();
        var original = new RuntimeInfrastructureActionDefinition("SCALE", "orders", 2);
        var requested = DateTimeOffset.UtcNow.AddSeconds(-2);
        StudioActionJournal.CreateExecuting(_root, SessionId, ResourceProject, actionId, original, requested, requested.AddMilliseconds(5),
            new StudioActionBeforeState(1, 1, 0, ["orders-1"]));
        var originalResult = new RuntimeInfrastructureActionResult("SCALE", "orders", 1, 2,
            new JsonObject { ["replicas"] = 1 }, new JsonObject { ["replicas"] = 2 }, DateTimeOffset.UtcNow.AddSeconds(-1), true);
        StudioActionJournal.MarkAckPending(_root, SessionId, ResourceProject, actionId, originalResult, "CONFIRMED", null, null);
        using var studio = CreateClient(backend);
        var session = CreateSession(docker, studio);

        var failure = await Assert.ThrowsAsync<RuntimeStageException>(
            () => session.ExecuteInfrastructureActionsAsync(CancellationToken.None));

        Assert.Equal("STUDIO_ACTION_ID_CONFLICT", failure.Code);
        Assert.Empty(backend.AckRawPayloads);
        Assert.Equal(0, docker.MutatingCalls);
        var entry = StudioActionJournal.TryRead(_root, SessionId, ResourceProject, actionId)!;
        Assert.Equal("ACK_PENDING", entry.Phase);
        Assert.Equal("CONFIRMED", entry.Status);
        Assert.Equal("SCALE", entry.Action);
        Assert.Equal(2, entry.Replicas);
        Assert.Equal(2, entry.Result!.ReplicasAfter);
    }

    [Fact]
    public async Task ExistingAckPendingJournal_ReplaysOnlyAckBeforeFinish_NoDocker()
    {
        var actionId = Guid.NewGuid().ToString();
        var backend = new Backend { ActionId = actionId };
        backend.OnCommands = (b, index, ct) => Task.FromResult(b.Finish());
        var docker = new TestDocker(initialOrders: 0);
        var item = new RuntimeInfrastructureActionDefinition("START", "orders");
        var requested = DateTimeOffset.UtcNow.AddSeconds(-3);
        StudioActionJournal.CreateExecuting(_root, SessionId, ResourceProject, actionId, item, requested, requested.AddMilliseconds(10),
            new StudioActionBeforeState(1, 0, 0, ["orders-1"]));
        var savedResult = new RuntimeInfrastructureActionResult("START", "orders", 0, 1,
            new JsonObject { ["runningReplicas"] = 0 }, new JsonObject { ["runningReplicas"] = 1 },
            DateTimeOffset.UtcNow.AddSeconds(-2), true);
        StudioActionJournal.MarkAckPending(_root, SessionId, ResourceProject, actionId, savedResult, "CONFIRMED", null, null);
        using var studio = CreateClient(backend);
        var session = CreateSession(docker, studio);

        var actions = await session.ExecuteInfrastructureActionsAsync(CancellationToken.None);

        var action = Assert.Single(actions);
        Assert.True(action.Confirmed);
        Assert.Equal(0, docker.MutatingCalls);
        Assert.Single(backend.AckRawPayloads);
        var payload = backend.AckPayloads[0];
        Assert.Equal(actionId, payload.GetProperty("actionId").GetString());
        Assert.Equal("CONFIRMED", payload.GetProperty("status").GetString());
        Assert.True(payload.GetProperty("result").GetProperty("confirmed").GetBoolean());
        Assert.Equal("ACKED", StudioActionJournal.TryRead(_root, SessionId, ResourceProject, actionId)!.Phase);
    }

    [Fact]
    public async Task RecoveryProject_InspectsExecutingJournalWithoutMutatingDocker()
    {
        var actionId = Guid.NewGuid().ToString();
        var item = new RuntimeInfrastructureActionDefinition("START", "orders");
        var requested = DateTimeOffset.UtcNow.AddSeconds(-2);
        Directory.CreateDirectory(Path.Combine(_root, ResourceProject));
        StudioActionJournal.CreateExecuting(_root, SessionId, ResourceProject, actionId, item, requested, requested.AddMilliseconds(5),
            new StudioActionBeforeState(1, 0, 0, ["orders-1"]));
        var docker = new TestDocker(initialOrders: 0);
        docker.SetRunning("orders", 1);

        var attempted = await StudioActionRecovery.ReconcileProjectAsync(docker, _root, ResourceProject, CancellationToken.None);

        Assert.Equal(1, attempted);
        Assert.Equal(0, docker.MutatingCalls);
        var entry = StudioActionJournal.TryRead(_root, SessionId, ResourceProject, actionId)!;
        Assert.Equal("ACK_PENDING", entry.Phase);
        Assert.Equal("RECONSTRUCTED_FROM_DOCKER_STATE", entry.RecoveryReason);
        Assert.True(entry.Result?.Confirmed);
        Assert.Equal(0, entry.Result!.ReplicasBefore);
        Assert.Equal(1, entry.Result.ReplicasAfter);
        Assert.False(StudioActionJournal.FinalizeSession(_root, ResourceProject));
    }

    [Fact]
    public async Task OwnershipLostBeforeAction_DoesNotMutateDockerOrSendAck()
    {
        var actionId = Guid.NewGuid().ToString();
        var backend = new Backend { ActionId = actionId };
        backend.OnCommands = (b, index, ct) => Task.FromResult(index == 1
            ? b.Command(actionId, "START", "orders")
            : b.Finish());
        backend.OnHeartbeat = (b, index, ct) => Task.FromResult(Backend.OwnershipLost());
        var docker = new TestDocker(initialOrders: 0);
        using var studio = CreateClient(backend, ownership: true);
        var session = CreateSession(docker, studio, heartbeatInterval: TimeSpan.FromMilliseconds(25));

        var failure = await Assert.ThrowsAsync<RuntimeStageException>(
            () => session.ExecuteInfrastructureActionsAsync(CancellationToken.None));

        Assert.Equal("RUNNER_OWNERSHIP_LOST", failure.Code);
        Assert.Equal(0, docker.MutatingCalls);
        Assert.Empty(docker.StartCalls);
        Assert.Empty(backend.AckRawPayloads);
        Assert.False(await session.CleanupAsync(CancellationToken.None));
        Assert.Equal(0, docker.DownCalls);
        var entry = StudioActionJournal.TryRead(_root, SessionId, ResourceProject, actionId)!;
        Assert.Equal("EXECUTING", entry.Phase);
    }

    [Fact]
    public async Task B01_1_OwnershipLostDuringPoll_IsDistinctAndSkipsDockerCleanup()
    {
        var actionId = Guid.NewGuid().ToString();
        var backend = new Backend { ActionId = actionId };
        backend.OnCommands = (b, index, ct) => Task.FromResult(index == 1
            ? Backend.OwnershipLost()
            : b.Finish());
        var docker = new TestDocker();
        using var studio = CreateClient(backend, ownership: true);
        var session = CreateSession(docker, studio);

        var failure = await Assert.ThrowsAsync<RunnerOwnershipLostException>(
            () => session.ExecuteInfrastructureActionsAsync(CancellationToken.None));

        Assert.Equal(409, failure.HttpStatus);
        Assert.Equal(0, docker.DownCalls);
        Assert.Equal(0, docker.MutatingCalls);
        Assert.False(await session.CleanupAsync(CancellationToken.None));
        Assert.Equal(0, docker.DownCalls);
        Assert.Equal(0, docker.MutatingCalls);
        Assert.True(StudioActionJournal.HasCleanupDeferred(_root, ResourceProject));
    }

    [Fact]
    public async Task B01_2_OwnershipLostDuringAck_FailsWithoutReplayOrTeardown()
    {
        var actionId = Guid.NewGuid().ToString();
        var backend = new Backend { ActionId = actionId };
        backend.OnCommands = (b, index, ct) => Task.FromResult(index == 1
            ? b.Command(actionId, "START", "orders")
            : b.Finish());
        backend.OnAck = (b, index, raw, payload, ct) => Task.FromResult(Backend.OwnershipLost());
        var docker = new TestDocker(initialOrders: 0);
        using var studio = CreateClient(backend, ownership: true);
        var session = CreateSession(docker, studio);

        await Assert.ThrowsAsync<RunnerOwnershipLostException>(
            () => session.ExecuteInfrastructureActionsAsync(CancellationToken.None));

        var payload = Assert.Single(backend.AckPayloads);
        Assert.Equal("CONFIRMED", payload.GetProperty("status").GetString());
        var entry = StudioActionJournal.TryRead(_root, SessionId, ResourceProject, actionId)!;
        Assert.Equal("ACK_PENDING", entry.Phase);
        Assert.Equal("CONFIRMED", entry.Status);
        Assert.False(await session.CleanupAsync(CancellationToken.None));
        Assert.Equal(0, docker.DownCalls);
        Assert.Equal(1, docker.MutatingCalls);
        Assert.True(StudioActionJournal.HasCleanupDeferred(_root, ResourceProject));
    }

    [Fact]
    public async Task B01_3_OwnershipLostImmediatelyBeforeCleanup_SkipsTeardownAndRecordsDeferredMarker()
    {
        var actionId = Guid.NewGuid().ToString();
        var backend = new Backend { ActionId = actionId };
        backend.OnCommands = (b, index, ct) => Task.FromResult(index == 1
            ? b.Command(actionId, "START", "orders")
            : b.Finish());
        var docker = new TestDocker(initialOrders: 0);
        using var studio = CreateClient(backend, ownership: true);
        var session = CreateSession(docker, studio);
        await session.ExecuteInfrastructureActionsAsync(CancellationToken.None);
        typeof(DockerComposeSession).GetField("_resourcesMayExist", BindingFlags.NonPublic | BindingFlags.Instance)!
            .SetValue(session, true);
        backend.OnOwnership = (b, index, ct) => Task.FromResult(Backend.OwnershipLost());

        Assert.False(await session.CleanupAsync(CancellationToken.None));

        Assert.Equal(0, docker.DownCalls);
        Assert.Equal(1, docker.MutatingCalls);
        Assert.True(StudioActionJournal.HasCleanupDeferred(_root, ResourceProject));
        Assert.True(File.Exists(JournalPath(actionId)));
    }

    [Fact]
    public async Task FinalPatch_ValidFenceIsRecordedInExecutingJournalAndDeferredMarker()
    {
        var actionId = Guid.NewGuid().ToString();
        var backend = new Backend { ActionId = actionId };
        backend.OnCommands = (b, index, ct) => Task.FromResult(index == 1
            ? b.Command(actionId, "START", "orders")
            : b.Finish());
        var docker = new TestDocker(initialOrders: 0);
        using var studio = CreateClient(backend, ownership: true, fence: "42");
        var session = CreateSession(docker, studio);
        await session.ExecuteInfrastructureActionsAsync(CancellationToken.None);

        var entry = StudioActionJournal.TryRead(_root, SessionId, ResourceProject, actionId)!;
        Assert.Equal(42L, entry.FenceToken);
        Assert.Equal("worker-test", entry.OwnerId);
        Assert.NotNull(entry.LeaseTokenHash);

        typeof(DockerComposeSession).GetField("_resourcesMayExist", BindingFlags.NonPublic | BindingFlags.Instance)!
            .SetValue(session, true);
        backend.OnOwnership = (b, index, ct) => Task.FromResult(Backend.OwnershipLost());
        Assert.False(await session.CleanupAsync(CancellationToken.None));

        var marker = StudioActionJournal.TryReadCleanupDeferred(_root, ResourceProject);
        Assert.NotNull(marker);
        Assert.Equal(42L, marker!.FenceToken);
        Assert.Equal("worker-test", marker.OwnerId);
        Assert.NotNull(marker.LeaseTokenHash);
        Assert.Contains(actionId, marker.ActionIds!);
        Assert.Equal(0, docker.DownCalls);
    }

    [Fact]
    public async Task FinalPatch_MalformedFenceStillRecordsJournalAndDeferredMarker()
    {
        var actionId = Guid.NewGuid().ToString();
        var backend = new Backend { ActionId = actionId };
        backend.OnCommands = (b, index, ct) => Task.FromResult(index == 1
            ? b.Command(actionId, "START", "orders")
            : b.Finish());
        var docker = new TestDocker(initialOrders: 0);
        using var studio = CreateClient(backend, ownership: true, fence: "not-a-number");
        var session = CreateSession(docker, studio);
        await session.ExecuteInfrastructureActionsAsync(CancellationToken.None);

        var entry = StudioActionJournal.TryRead(_root, SessionId, ResourceProject, actionId)!;
        Assert.Equal("ACKED", entry.Phase);
        Assert.Null(entry.FenceToken);
        Assert.Equal("worker-test", entry.OwnerId);
        Assert.NotNull(entry.LeaseTokenHash);

        typeof(DockerComposeSession).GetField("_resourcesMayExist", BindingFlags.NonPublic | BindingFlags.Instance)!
            .SetValue(session, true);
        backend.OnOwnership = (b, index, ct) => Task.FromResult(Backend.OwnershipLost());
        Assert.False(await session.CleanupAsync(CancellationToken.None));

        var marker = StudioActionJournal.TryReadCleanupDeferred(_root, ResourceProject);
        Assert.NotNull(marker);
        Assert.True(StudioActionJournal.HasCleanupDeferred(_root, ResourceProject));
        Assert.Null(marker!.FenceToken);
        Assert.Equal("worker-test", marker.OwnerId);
        Assert.NotNull(marker.LeaseTokenHash);
        Assert.Contains(actionId, marker.ActionIds!);
        Assert.True(File.Exists(JournalPath(actionId)));
    }

    [Fact]
    public async Task FinalPatch_MarkAndClearCleanupDeferred_AreSerializedByProjectLease()
    {
        Directory.CreateDirectory(_root);
        var markerPath = Path.Combine(_root, "studio-actions", ResourceProject, ".cleanup-deferred.json");
        Assert.True(SessionRecovery.TryAcquireProjectLease(_root, ResourceProject, out var lease));
        try
        {
            StudioActionJournal.MarkCleanupDeferred(_root, ResourceProject, SessionId, "TEST_DEFERRED", "worker-a", 42L, Lease);
            Assert.True(StudioActionJournal.HasCleanupDeferred(_root, ResourceProject));
            Assert.True(File.Exists(markerPath));
            // Another recovery/maintenance caller cannot acquire the project lease while the marker writer holds it.
            var contender = await Task.Run(() => SessionRecovery.TryAcquireProjectLease(_root, ResourceProject, out _));
            Assert.False(contender);
            Assert.True(StudioActionJournal.HasCleanupDeferred(_root, ResourceProject));
        }
        finally { lease!.Dispose(); }

        Assert.True(SessionRecovery.TryAcquireProjectLease(_root, ResourceProject, out var next));
        try
        {
            Assert.True(StudioActionJournal.HasCleanupDeferred(_root, ResourceProject));
            StudioActionJournal.ClearCleanupDeferred(_root, ResourceProject);
            Assert.False(StudioActionJournal.HasCleanupDeferred(_root, ResourceProject));
        }
        finally { next!.Dispose(); }
    }

    [Fact]
    public async Task B01_4_OwnedSessionCleanup_VerifiesCurrentOwnershipThenTearsDown()
    {
        var actionId = Guid.NewGuid().ToString();
        var backend = new Backend { ActionId = actionId };
        backend.OnCommands = (b, index, ct) => Task.FromResult(index == 1
            ? b.Command(actionId, "START", "orders")
            : b.Finish());
        var docker = new TestDocker(initialOrders: 0);
        using var studio = CreateClient(backend, ownership: true);
        var session = CreateSession(docker, studio);
        await session.ExecuteInfrastructureActionsAsync(CancellationToken.None);
        typeof(DockerComposeSession).GetField("_resourcesMayExist", BindingFlags.NonPublic | BindingFlags.Instance)!
            .SetValue(session, true);

        Assert.True(await session.CleanupAsync(CancellationToken.None));

        Assert.True(backend.OwnershipChecks >= 1);
        Assert.Equal(1, docker.DownCalls);
        Assert.False(StudioActionJournal.HasCleanupDeferred(_root, ResourceProject));
    }

    [Fact]
    public async Task C01_OwnershipLostDeferredMarker_IsNotTornDownByMaintenanceUntilBackendAuthorizes()
    {
        var actionId = Guid.NewGuid().ToString();
        var backend = new Backend { ActionId = actionId };
        backend.OnCommands = (b, index, ct) => Task.FromResult(index == 1
            ? b.Command(actionId, "START", "orders")
            : b.Finish());
        var docker = new TestDocker(initialOrders: 0);
        using var studio = CreateClient(backend, ownership: true);
        var session = CreateSession(docker, studio);
        await session.ExecuteInfrastructureActionsAsync(CancellationToken.None);
        typeof(DockerComposeSession).GetField("_resourcesMayExist", BindingFlags.NonPublic | BindingFlags.Instance)!
            .SetValue(session, true);
        backend.OnOwnership = (b, index, ct) => Task.FromResult(Backend.OwnershipLost());
        Assert.False(await session.CleanupAsync(CancellationToken.None));
        Assert.Equal(0, docker.DownCalls);
        Assert.True(StudioActionJournal.HasCleanupDeferred(_root, ResourceProject));
        Assert.Equal("ACKED", StudioActionJournal.TryRead(_root, SessionId, ResourceProject, actionId)!.Phase);
        var deferred = StudioActionJournal.TryReadCleanupDeferred(_root, ResourceProject);
        Assert.NotNull(deferred);
        Assert.Equal(SessionId, deferred!.SessionId);
        Assert.Equal("worker-test", deferred.OwnerId);
        Assert.NotNull(deferred.LeaseTokenHash);
        Assert.Contains(actionId, deferred.ActionIds!);
        var markerText = File.ReadAllText(Path.Combine(_root, "studio-actions", ResourceProject, ".cleanup-deferred.json"));
        Assert.DoesNotContain(Lease, markerText);

        // Workflow hand-off: deferred cleanup is now visible to WorkerPoolLoop maintenance with a different owner still active.
        docker.DiscoverOrphan = true;
        backend.CleanupAuthorized = false;
        backend.CleanupReason = "OTHER_OWNER_LEASE_ACTIVE";
        var maintenanceJava = CreateClient(backend);
        var future = DateTimeOffset.UtcNow.AddSeconds(90);
        var blocked = await WorkerPoolLoop.RunMaintenanceCycleAsync(maintenanceJava, docker, _root, new HashSet<string>(),
            "worker-test", CancellationToken.None, utcNow: future, dedicatedHost: true);
        Assert.Equal(0, blocked.OrphansReaped);
        Assert.Equal(0, docker.DownCalls);
        Assert.True(backend.CleanupAuthCalls >= 1);
        Assert.True(StudioActionJournal.HasCleanupDeferred(_root, ResourceProject));
        Assert.True(File.Exists(JournalPath(actionId)));

        // Backend later confirms the lease is gone; cleanup is now permitted and only then clears the marker.
        backend.CleanupAuthorized = true;
        backend.CleanupReason = "LEASE_EXPIRED";
        var allowed = await WorkerPoolLoop.RunMaintenanceCycleAsync(maintenanceJava, docker, _root, new HashSet<string>(),
            "worker-test", CancellationToken.None, utcNow: future, dedicatedHost: true);
        Assert.Equal(1, allowed.OrphansReaped);
        Assert.Equal(1, docker.DownCalls);
        Assert.False(StudioActionJournal.HasCleanupDeferred(_root, ResourceProject));
        Assert.Empty(StudioActionJournal.List(_root, ResourceProject));
    }

    [Fact]
    public async Task B01_TelemetryOwnershipLost_IsClassifiedAndCleanupDeferred()
    {
        var actionId = Guid.NewGuid().ToString();
        var backend = new Backend { ActionId = actionId };
        backend.OnCommands = (b, index, ct) => Task.FromResult(index == 1
            ? b.Command(actionId, "START", "orders")
            : b.Finish());
        backend.OnAck = (b, index, raw, payload, ct) =>
        {
            b.TelemetryOwnershipLost = true;
            return Task.FromResult(b.AckOk(actionId, payload.GetProperty("status").GetString()!));
        };
        var docker = new TestDocker(initialOrders: 0);
        using var studio = CreateClient(backend, ownership: true);
        var session = CreateSession(docker, studio);

        await Assert.ThrowsAsync<RunnerOwnershipLostException>(
            () => session.ExecuteInfrastructureActionsAsync(CancellationToken.None));

        Assert.Single(backend.AckPayloads);
        Assert.Equal("ACKED", StudioActionJournal.TryRead(_root, SessionId, ResourceProject, actionId)!.Phase);
        Assert.False(await session.CleanupAsync(CancellationToken.None));
        Assert.Equal(0, docker.DownCalls);
        Assert.True(StudioActionJournal.HasCleanupDeferred(_root, ResourceProject));
    }

    [Fact]
    public async Task B01_BusinessConflict409_IsNotClassifiedAsOwnershipLost()
    {
        var backend = new Backend();
        backend.OnCommands = (b, index, ct) => Task.FromResult(Backend.Error(HttpStatusCode.Conflict));
        backend.OnCancelStatus = (b, index, ct) => Task.FromResult(Backend.Error(HttpStatusCode.Conflict));
        using var studio = CreateClient(backend, ownership: true);

        await Assert.ThrowsAsync<InvalidOperationException>(
            () => studio.NextStudioCommandAsync(SessionId, ResourceProject, CancellationToken.None));

        Assert.Null(await studio.TryGetStudioCancelStatusAsync(SessionId, ResourceProject, CancellationToken.None));
    }

    [Fact]
    public async Task B04_1_ConcurrentHeartbeatAndAckPending_SerializeThroughBarrier_AndStaleHeartbeatCannotRegress()
    {
        var actionId = Guid.NewGuid().ToString();
        var item = new RuntimeInfrastructureActionDefinition("START", "orders");
        var requested = DateTimeOffset.UtcNow.AddSeconds(-5);
        StudioActionJournal.CreateExecuting(_root, SessionId, ResourceProject, actionId, item, requested,
            requested.AddMilliseconds(5), new StudioActionBeforeState(1, 0, 0, [], [], ["orders-1"], null, true));
        using var reached = new ManualResetEventSlim(false);
        using var release = new ManualResetEventSlim(false);
        var blocked = 0;
        var oldHeartbeat = DateTimeOffset.UtcNow;
        StudioActionJournal.TestAfterReadHook = key =>
        {
            if (key == actionId && Interlocked.Exchange(ref blocked, 1) == 0)
            {
                reached.Set();
                Assert.True(release.Wait(TimeSpan.FromSeconds(5)));
            }
        };
        try
        {
            var heartbeat = Task.Run(() => StudioActionJournal.MarkHeartbeat(_root, SessionId, ResourceProject, actionId, oldHeartbeat));
            Assert.True(reached.Wait(TimeSpan.FromSeconds(3)));
            var ack = Task.Run(() => StudioActionJournal.MarkAckPending(_root, SessionId, ResourceProject, actionId,
                new RuntimeInfrastructureActionResult("START", "orders", 0, 1, new JsonObject(), new JsonObject(), DateTimeOffset.UtcNow, true),
                "CONFIRMED", null, null));
            await Task.Delay(150);
            Assert.False(ack.IsCompleted, "ACK_PENDING transition must wait for the in-flight heartbeat lock.");
            release.Set();
            await Task.WhenAll(heartbeat, ack);

            var entry = StudioActionJournal.TryRead(_root, SessionId, ResourceProject, actionId)!;
            Assert.Equal("ACK_PENDING", entry.Phase);
            Assert.Equal("CONFIRMED", entry.Status);
            Assert.Equal(oldHeartbeat, entry.LastHeartbeatAt);

            var lateHeartbeat = StudioActionJournal.MarkHeartbeat(_root, SessionId, ResourceProject, actionId, DateTimeOffset.UtcNow.AddSeconds(10));
            Assert.Equal("ACK_PENDING", lateHeartbeat!.Phase);
            Assert.Equal("CONFIRMED", lateHeartbeat.Status);
            var acked = StudioActionJournal.MarkAcked(_root, SessionId, ResourceProject, actionId)!;
            Assert.Equal("ACKED", acked.Phase);
            var afterAck = StudioActionJournal.MarkHeartbeat(_root, SessionId, ResourceProject, actionId, DateTimeOffset.UtcNow.AddSeconds(20));
            Assert.Equal("ACKED", afterAck!.Phase);
            Assert.Equal(oldHeartbeat, afterAck.LastHeartbeatAt);
        }
        finally
        {
            StudioActionJournal.TestAfterReadHook = null;
            release.Set();
        }
    }

    [Fact]
    public async Task B04_1_HeartbeatIsStoppedAndAwaitedBeforeAckPendingCommit()
    {
        var actionId = Guid.NewGuid().ToString();
        var backend = new Backend { ActionId = actionId };
        backend.OnCommands = (b, index, ct) => Task.FromResult(index == 1
            ? b.Command(actionId, "START", "orders")
            : b.Finish());
        backend.OnHeartbeat = async (b, index, ct) =>
        {
            Interlocked.Increment(ref b.ActiveHeartbeats);
            try
            {
                await Task.Delay(35, ct);
                Interlocked.Increment(ref b.HeartbeatCount);
                return b.HeartbeatOk(actionId);
            }
            finally { Interlocked.Decrement(ref b.ActiveHeartbeats); }
        };
        backend.OnAck = (b, index, raw, payload, ct) =>
        {
            Interlocked.Exchange(ref b.ActiveHeartbeatsAtAck, Volatile.Read(ref b.ActiveHeartbeats));
            Interlocked.Exchange(ref b.HeartbeatCountAtAck, Volatile.Read(ref b.HeartbeatCount));
            return Task.FromResult(b.AckOk(actionId, payload.GetProperty("status").GetString()!));
        };
        var docker = new TestDocker(initialOrders: 0) { HangStart = true };
        using var studio = CreateClient(backend, ownership: true);
        var session = CreateSession(docker, studio, heartbeatInterval: TimeSpan.FromMilliseconds(10));

        var execution = session.ExecuteInfrastructureActionsAsync(CancellationToken.None);
        await docker.StartEntered.Task.WaitAsync(TimeSpan.FromSeconds(3));
        await WaitUntilAsync(() => backend.HeartbeatCount >= 2, TimeSpan.FromSeconds(3));
        docker.ReleaseStart.TrySetResult(true);
        await execution.WaitAsync(TimeSpan.FromSeconds(5));

        Assert.Equal(0, backend.ActiveHeartbeatsAtAck);
        Assert.True(backend.HeartbeatCountAtAck >= 2);
        var countAtAck = backend.HeartbeatCount;
        await Task.Delay(120);
        Assert.Equal(countAtAck, backend.HeartbeatCount);
        Assert.Equal("ACKED", StudioActionJournal.TryRead(_root, SessionId, ResourceProject, actionId)!.Phase);
    }

    [Theory]
    [InlineData("ACK_PENDING")]
    [InlineData("EXECUTING")]
    public async Task B04_2_CrashBeforeJournalRename_LeavesPreviousCommittedStateAndRetriesCleanly(string phase)
    {
        var actionId = Guid.NewGuid().ToString();
        var item = new RuntimeInfrastructureActionDefinition("START", "orders");
        var requested = DateTimeOffset.UtcNow.AddSeconds(-5);
        StudioActionJournal.CreateExecuting(_root, SessionId, ResourceProject, actionId, item, requested,
            requested.AddMilliseconds(5), new StudioActionBeforeState(1, 0, 0, [], [], ["orders-1"], null, true));
        if (phase == "ACK_PENDING")
            StudioActionJournal.MarkAckPending(_root, SessionId, ResourceProject, actionId,
                new RuntimeInfrastructureActionResult("START", "orders", 0, 1, new JsonObject(), new JsonObject(), DateTimeOffset.UtcNow, true),
                "CONFIRMED", null, null);
        var beforeCrash = StudioActionJournal.TryRead(_root, SessionId, ResourceProject, actionId)!;
        StudioActionJournal.TestBeforeReplaceHook = name =>
        {
            if (name == actionId + ".json") throw new IOException("simulated crash before atomic rename");
        };
        try
        {
            if (phase == "ACK_PENDING")
            {
                var fault = await Assert.ThrowsAsync<IOException>(() => Task.Run(() =>
                    StudioActionJournal.MarkAcked(_root, SessionId, ResourceProject, actionId)));
                Assert.Contains("simulated crash", fault.Message);
            }
            else
            {
                var fault = await Assert.ThrowsAsync<IOException>(() => Task.Run(() =>
                    StudioActionJournal.MarkAckPending(_root, SessionId, ResourceProject, actionId,
                        new RuntimeInfrastructureActionResult("START", "orders", 0, 1, new JsonObject(), new JsonObject(), DateTimeOffset.UtcNow, true),
                        "CONFIRMED", null, null)));
                Assert.Contains("simulated crash", fault.Message);
            }
        }
        finally { StudioActionJournal.TestBeforeReplaceHook = null; }

        var afterCrash = StudioActionJournal.TryRead(_root, SessionId, ResourceProject, actionId)!;
        Assert.Equal(beforeCrash.Phase, afterCrash.Phase);
        Assert.Equal(beforeCrash.Status, afterCrash.Status);
        Assert.Equal(beforeCrash.Result?.Confirmed, afterCrash.Result?.Confirmed);
        Assert.Empty(Directory.EnumerateFiles(Path.GetDirectoryName(JournalPath(actionId))!, "*.tmp"));
        if (phase == "ACK_PENDING")
            Assert.Equal("ACKED", StudioActionJournal.MarkAcked(_root, SessionId, ResourceProject, actionId)!.Phase);
        else
            Assert.Equal("ACK_PENDING", StudioActionJournal.MarkAckPending(_root, SessionId, ResourceProject, actionId,
                new RuntimeInfrastructureActionResult("START", "orders", 0, 1, new JsonObject(), new JsonObject(), DateTimeOffset.UtcNow, true),
                "CONFIRMED", null, null)!.Phase);
    }

    private string JournalPath(string actionId) =>
        Path.Combine(_root, "studio-actions", ResourceProject, actionId + ".json");

    private JavaRuntimeClient CreateClient(HttpMessageHandler handler, bool ownership = false, string? fence = null) =>
        new(new Uri("http://127.0.0.1:8080"), "fixture-key", handler, (_, _) => Task.CompletedTask,
            ownerId: ownership ? "worker-test" : null, leaseToken: ownership ? Lease : null,
            fenceToken: ownership ? fence : null);

    private DockerComposeSession CreateSession(TestDocker docker, JavaRuntimeClient studio,
        TimeSpan? ackRetryDelay = null, TimeSpan? heartbeatInterval = null, Action? onRemoteCancel = null)
    {
        Directory.CreateDirectory(_root);
        var definition = CreateDefinition();
        var session = new DockerComposeSession(definition, _root, "receivers: {}", docker, studio: studio,
            onRemoteCancel: onRemoteCancel, studioAckRetryDelay: ackRetryDelay ?? TimeSpan.FromMilliseconds(10),
            studioAckJitter: _ => TimeSpan.Zero, studioActionHeartbeatInterval: heartbeatInterval);
        var directory = Path.Combine(_root, ResourceProject);
        Directory.CreateDirectory(directory);
        File.WriteAllText(Path.Combine(directory, "compose.yaml"), definition.ComposeYaml);
        File.WriteAllText(Path.Combine(directory, "override.json"), "{}");
        typeof(DockerComposeSession).GetField("_directory", BindingFlags.NonPublic | BindingFlags.Instance)!
            .SetValue(session, directory);
        return session;
    }

    private static RuntimeRunDefinition CreateDefinition()
    {
        var digest = new string('a', 64);
        var apps = new Dictionary<string, RuntimeServiceProfile>(StringComparer.Ordinal)
        {
            ["orders"] = new("java", 8080),
            ["payment"] = new("java", 8080)
        };
        var profile = new RunnerExecutionProfile("collector@sha256:" + digest, "mavis-agents-v1", apps,
            ApprovedForLocalPoc: true, ScenarioRunnerImage: "sha256:" + digest,
            AllowedEnvKeys: new Dictionary<string, IReadOnlyList<string>>(StringComparer.Ordinal) { ["orders"] = ["FEATURE_FLAG"] });
        return new RuntimeRunDefinition(SessionId, "m1", "snap1", "prof1",
            $"services:\n  orders:\n    image: orders@sha256:{digest}\n  payment:\n    image: payment@sha256:{digest}\n", profile,
            new HttpScenarioDefinition(SessionId, [new HttpScenarioStep("req", "orders", "GET", "/orders", 200)]),
            new Dictionary<string, string> { ["orders"] = "id-1", ["payment"] = "id-2" },
            "cfg", "scn", ResourceProject: ResourceProject, InteractiveStudio: true);
    }

    private static async Task WaitUntilAsync(Func<bool> condition, TimeSpan timeout)
    {
        var deadline = Stopwatch.StartNew();
        while (!condition())
        {
            if (deadline.Elapsed > timeout) throw new TimeoutException("Condition was not reached in time.");
            await Task.Delay(10);
        }
    }

    private sealed class Backend : HttpMessageHandler
    {
        public string ActionId { get; init; } = Guid.NewGuid().ToString();
        public long RequestedAtTimestamp { get; init; } = Stopwatch.GetTimestamp();
        public List<string> AckRawPayloads { get; } = [];
        public List<JsonElement> AckPayloads { get; } = [];
        public List<string> HeartbeatLeaseHeaders { get; } = [];
        public int CommandPolls;
        public int AckCount;
        public int HeartbeatCount;
        public int ActiveHeartbeats;
        public int ActiveHeartbeatsAtAck = -1;
        public int HeartbeatCountAtAck = -1;
        public bool TelemetryOwnershipLost;
        public int OwnershipChecks;
        public bool CleanupAuthorized = true;
        public string CleanupReason = "TEST_AUTHORIZED";
        public int CleanupAuthCalls;
        public Func<Backend, int, CancellationToken, Task<HttpResponseMessage>> OnCommands { get; set; } = null!;
        public Func<Backend, int, string, JsonElement, CancellationToken, Task<HttpResponseMessage>> OnAck { get; set; } = null!;
        public Func<Backend, int, CancellationToken, Task<HttpResponseMessage>> OnHeartbeat { get; set; } = null!;
        public Func<Backend, int, CancellationToken, Task<HttpResponseMessage>> OnCancelStatus { get; set; } = null!;
        public Func<Backend, int, CancellationToken, Task<HttpResponseMessage>> OnOwnership { get; set; } = null!;

        public Backend()
        {
            OnAck = (b, _, _, payload, _) => Task.FromResult(b.AckOk(b.ActionId, payload.GetProperty("status").GetString()!));
            OnHeartbeat = (b, _, _) => Task.FromResult(b.HeartbeatOk(b.ActionId));
            OnCancelStatus = (b, _, _) => Task.FromResult(b.CancelStatus());
            OnOwnership = (b, _, _) => Task.FromResult(b.OwnershipOk());
        }

        public HttpResponseMessage OwnershipOk() =>
            Json(new { sessionId = SessionId, resourceProject = ResourceProject, owned = true, cancelRequested = false, executionStatus = "RUNNING" });

        public HttpResponseMessage Command(string actionId, string action, string service, int? replicas = null,
            string? envKey = null, string? envValue = null, string? targetImage = null, int? cpuPercent = null, int? targetRps = null) =>
            Json(new
            {
                sessionId = SessionId,
                resourceProject = ResourceProject,
                finishRequested = false,
                cancelRequested = false,
                command = new
                {
                    actionId, action, service, replicas, cpuPercent, targetRps, envKey, envValue, targetImage,
                    requestedAt = DateTimeOffset.UtcNow.AddSeconds(-1).ToString("O")
                }
            });

        public HttpResponseMessage Finish() => Json(new
        {
            sessionId = SessionId, resourceProject = ResourceProject, finishRequested = true, cancelRequested = false, command = (object?)null
        });

        public HttpResponseMessage AckOk(string actionId, string status) => Json(new { actionId, status });

        public HttpResponseMessage HeartbeatOk(string actionId, bool accepted = true, string actionStatus = "RUNNING", bool cancelRequested = false) =>
            Json(new { sessionId = SessionId, resourceProject = ResourceProject, actionId, accepted, actionStatus, cancelRequested });

        public HttpResponseMessage CancelStatus(bool cancel = false) =>
            Json(new { sessionId = SessionId, resourceProject = ResourceProject, cancelRequested = cancel, executionStatus = "RUNNING" });

        public static HttpResponseMessage Error(HttpStatusCode code) =>
            new(code) { Content = new StringContent(JsonSerializer.Serialize(new { status = (int)code, message = "simulated" }), Encoding.UTF8, "application/json") };

        public static HttpResponseMessage OwnershipLost() =>
            new(HttpStatusCode.Conflict)
            {
                Content = new StringContent(JsonSerializer.Serialize(new { code = 409, errorCode = "RUNNER_OWNERSHIP_LOST", message = "simulated ownership loss" }),
                    Encoding.UTF8, "application/json")
            };

        private static HttpResponseMessage Json(object data) =>
            new(HttpStatusCode.OK)
            {
                Content = new StringContent(JsonSerializer.Serialize(new { status = 200, data }, RuntimeLifecycleJournal.Json), Encoding.UTF8, "application/json")
            };

        protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken ct)
        {
            var path = request.RequestUri!.AbsolutePath;
            if (request.Method == HttpMethod.Get && path.EndsWith("/studio/commands", StringComparison.Ordinal))
            {
                var index = Interlocked.Increment(ref CommandPolls);
                return await OnCommands(this, index, ct);
            }
            if (request.Method == HttpMethod.Get && path.EndsWith("/studio/cancel-status", StringComparison.Ordinal))
            {
                var index = Interlocked.Increment(ref AckCount);
                return await OnCancelStatus(this, index, ct);
            }
            if (request.Method == HttpMethod.Get && path.EndsWith("/studio/runner-ownership", StringComparison.Ordinal))
            {
                Interlocked.Increment(ref OwnershipChecks);
                var index = Interlocked.Increment(ref AckCount);
                return await OnOwnership(this, index, ct);
            }
            if (request.Method == HttpMethod.Post && path.EndsWith("/studio/cleanup-authorization", StringComparison.Ordinal))
            {
                Interlocked.Increment(ref CleanupAuthCalls);
                return Json(new { sessionId = SessionId, resourceProject = ResourceProject, authorized = CleanupAuthorized, reason = CleanupReason });
            }
            if (request.Method == HttpMethod.Post && path.EndsWith("/studio/ack", StringComparison.Ordinal))
            {
                var raw = await request.Content!.ReadAsStringAsync(ct);
                using var doc = JsonDocument.Parse(raw);
                var payload = doc.RootElement.Clone();
                var index = Interlocked.Increment(ref AckCount);
                AckRawPayloads.Add(raw);
                AckPayloads.Add(payload);
                return await OnAck(this, index, raw, payload, ct);
            }
            if (request.Method == HttpMethod.Post && path.EndsWith("/studio/action-heartbeat", StringComparison.Ordinal))
            {
                Interlocked.Increment(ref HeartbeatCount);
                HeartbeatLeaseHeaders.Add(request.Headers.TryGetValues("X-Mavis-Runner-Lease", out var values) ? values.FirstOrDefault() ?? "" : "");
                var index = HeartbeatCount;
                return await OnHeartbeat(this, index, ct);
            }
            if (request.Method == HttpMethod.Post && path.EndsWith("/studio/telemetry", StringComparison.Ordinal) && TelemetryOwnershipLost)
                return OwnershipLost();
            return Json(new { sessionId = SessionId, resourceProject = ResourceProject });
        }
    }

    private sealed class TestDocker : IDockerCommands
    {
        private readonly Dictionary<string, int> _running = new(StringComparer.Ordinal) { ["orders"] = 1, ["payment"] = 0 };
        public int ScaleExecutions { get; private set; }
        public int MutatingCalls { get; private set; }
        public int DownCalls { get; private set; }
        public List<string> StartCalls { get; } = [];
        public bool HangStart { get; set; }
        public bool DiscoverOrphan { get; set; }
        private bool _orphanDown;
        public TaskCompletionSource<bool> StartEntered { get; } = new(TaskCreationOptions.RunContinuationsAsynchronously);
        public TaskCompletionSource<bool> ReleaseStart { get; } = new(TaskCreationOptions.RunContinuationsAsynchronously);
        public TaskCompletionSource<bool> StartAborted { get; } = new(TaskCreationOptions.RunContinuationsAsynchronously);

        public TestDocker(int initialOrders = 1) { _running["orders"] = initialOrders; }
        public void SetRunning(string service, int count) => _running[service] = count;

        public async Task<DockerCommandResult> RunAsync(IReadOnlyList<string> args, string directory, int timeout, CancellationToken ct)
        {
            if (args.Count > 3 && args[0] == "inspect" && args[1] == "--format")
            {
                if (args[2].Contains("Config.Env", StringComparison.Ordinal))
                {
                    var entries = new List<string>();
                    var overridePath = Path.Combine(directory, "action-override.json");
                    if (File.Exists(overridePath))
                    {
                        try
                        {
                            using var overrideDoc = JsonDocument.Parse(File.ReadAllText(overridePath));
                            foreach (var svc in overrideDoc.RootElement.GetProperty("services").EnumerateObject())
                                if (svc.Value.TryGetProperty("environment", out var envNode) && envNode.ValueKind == JsonValueKind.Object)
                                    foreach (var pair in envNode.EnumerateObject())
                                        entries.Add(pair.Name + "=" + (pair.Value.GetString() ?? "").Replace("$", "$", StringComparison.Ordinal));
                        }
                        catch (JsonException) { }
                    }
                    var envLine = JsonSerializer.Serialize(entries);
                    return new DockerCommandResult(0, string.Join("\n", Enumerable.Repeat(envLine, Math.Max(1, args.Count - 3))), "");
                }
                var now = DateTimeOffset.UtcNow;
                var lines = new List<string>();
                foreach (var id in args.Skip(3))
                {
                    var dash = id.LastIndexOf('-');
                    var svc = dash > 0 ? id[..dash] : id;
                    var index = dash > 0 && int.TryParse(id[(dash + 1)..], out var parsed) ? parsed : 1;
                    var running = _running.GetValueOrDefault(svc) >= index;
                    var started = (running ? now : now.AddSeconds(-60)).ToString("O");
                    var finished = (running ? "0001-01-01T00:00:00Z" : now.ToString("O"));
                    lines.Add(string.Join("|", id, "/" + id, running ? "running" : "exited", running ? "true" : "false", "false",
                        "0", "false", running ? "healthy" : "", started, finished, "0", "sha256:" + new string('a', 64), svc + ":test",
                        ResourceProject, svc));
                }
                return new DockerCommandResult(0, string.Join("\n", lines), "");
            }
            if (args.Count > 0 && args[0] == "compose")
            {
                var list = args.ToList();
                var sub = args.FirstOrDefault(a => a is "ps" or "stop" or "start" or "up" or "logs" or "cp" or "pause" or "unpause" or "down" or "update");
                if (sub == "ps")
                {
                    var fmtIdx = list.IndexOf("--format");
                    var fmt = fmtIdx >= 0 && fmtIdx + 1 < list.Count ? list[fmtIdx + 1] : "";
                    if (fmt.Contains("{{.Service}}", StringComparison.Ordinal))
                    {
                        var lines = _running.SelectMany(kv => kv.Value > 0
                            ? Enumerable.Range(1, kv.Value).Select(i => $"{kv.Key}|{kv.Key}-{i}|running")
                            : [$"{kv.Key}|{kv.Key}-1|exited"]);
                        return new DockerCommandResult(0, string.Join("\n", lines), "");
                    }
                    var svc = list[^1];
                    var count = _running.GetValueOrDefault(svc);
                    var svcLines = count > 0
                        ? Enumerable.Range(1, count).Select(i => $"{svc}-{i}|running")
                        : [$"{svc}-1|exited"];
                    return new DockerCommandResult(0, string.Join("\n", svcLines), "");
                }
                if (sub == "up")
                {
                    var scaleIdx = list.IndexOf("--scale");
                    if (scaleIdx >= 0 && scaleIdx + 1 < list.Count && list[scaleIdx + 1].Contains('='))
                    {
                        var parts = list[scaleIdx + 1].Split('=', 2);
                        if (_running.GetValueOrDefault(parts[0]) != int.Parse(parts[1])) ScaleExecutions++;
                        _running[parts[0]] = int.Parse(parts[1]);
                        MutatingCalls++;
                    }
                    return new DockerCommandResult(0, "", "");
                }
                if (sub == "start" && list.Count > 0)
                {
                    var svc = list[^1];
                    StartCalls.Add(svc);
                    MutatingCalls++;
                    if (HangStart)
                    {
                        StartEntered.TrySetResult(true);
                        var cancelled = new TaskCompletionSource<bool>(TaskCreationOptions.RunContinuationsAsynchronously);
                        using (ct.Register(() => cancelled.TrySetResult(true)))
                            await Task.WhenAny(ReleaseStart.Task, cancelled.Task);
                        if (ct.IsCancellationRequested)
                        {
                            StartAborted.TrySetResult(true);
                            ct.ThrowIfCancellationRequested();
                        }
                    }
                    _running[svc] = 1;
                    return new DockerCommandResult(0, "", "");
                }
                if (sub == "stop" && list.Count > 0)
                {
                    _running[list[^1]] = 0;
                    MutatingCalls++;
                    return new DockerCommandResult(0, "", "");
                }
                if (sub == "down")
                {
                    DownCalls++;
                    MutatingCalls++;
                    _orphanDown = true;
                    return new DockerCommandResult(0, "", "");
                }
                if (sub == "logs") return new DockerCommandResult(0, "", "");
                return new DockerCommandResult(0, "", "");
            }
            if (args.Count > 0 && args[0] == "ps" && DiscoverOrphan && !_orphanDown)
            {
                var fmtIdx = args.ToList().IndexOf("--format");
                if (fmtIdx >= 0 && fmtIdx + 1 < args.Count && args[fmtIdx + 1].Contains("com.docker.compose.project", StringComparison.Ordinal))
                    return new DockerCommandResult(0, ResourceProject, "");
                if (args.Contains("-aq"))
                    return new DockerCommandResult(0, "cid-1", "");
            }
            return new DockerCommandResult(0, "", "");
        }

        public Task<DockerCommandResult> RunWithInputAsync(IReadOnlyList<string> args, string directory, int timeout, string input, CancellationToken ct)
        {
            var outcome = new HttpScenarioOutcome("s1", "Passed",
                [new HttpStepOutcome("req", "Passed", 200, new string('1', 32), new string('2', 16), 4)]);
            var json = JsonSerializer.Serialize(outcome, new JsonSerializerOptions { PropertyNamingPolicy = JsonNamingPolicy.CamelCase });
            return Task.FromResult(new DockerCommandResult(0, json, ""));
        }
    }

    public void Dispose()
    {
        try { if (Directory.Exists(_root)) Directory.Delete(_root, true); } catch { }
    }
}