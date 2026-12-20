using System.Net;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using MAVIS.Runner;

namespace MAVIS.Worker.Tests.Integration;

/// <summary>B02 — orphan maintenance must reconcile journals and deliver ACK_PENDING before teardown, including fallback.</summary>
public sealed class StudioActionOrphanRecoveryTests : IDisposable
{
    private readonly string _root = Path.Combine(Path.GetTempPath(), "mavis-orphan-recovery-" + Guid.NewGuid().ToString("N"));
    private const string Project = "mavisrun-0123456789abcdef0123456789abcdef";
    private const string SessionId = "s1";

    [Fact]
    public async Task B02_1_OrphanExecuting_IsInspectedReconstructedAndAcknowledgedBeforeTeardown()
    {
        var actionId = Guid.NewGuid().ToString("N");
        var docker = new OrphanDocker(Project) { Running = 1 };
        var backend = new ActionBackend(docker.Events);
        var java = CreateJava(backend);
        var requested = DateTimeOffset.UtcNow.AddMinutes(-2);
        StudioActionJournal.CreateExecuting(_root, SessionId, Project, actionId,
            new RuntimeInfrastructureActionDefinition("START", "orders"), requested, requested.AddMilliseconds(5),
            new StudioActionBeforeState(1, 0, 0, [], [], ["orders-1"], null, true));
        Directory.CreateDirectory(Path.Combine(_root, Project));

        var report = await WorkerPoolLoop.RunMaintenanceCycleAsync(java, docker, _root, new HashSet<string>(),
            "worker-test", CancellationToken.None, utcNow: DateTimeOffset.UtcNow.AddSeconds(90), dedicatedHost: true);

        Assert.Equal(1, report.OrphansReaped);
        Assert.True(docker.InspectCalls >= 1);
        Assert.Equal(1, docker.DownCalls);
        var payload = Assert.Single(backend.AckRawPayloads);
        using var doc = JsonDocument.Parse(payload);
        Assert.Equal(actionId, doc.RootElement.GetProperty("actionId").GetString());
        Assert.Equal("CONFIRMED", doc.RootElement.GetProperty("status").GetString());
        var inspectIndex = docker.Events.IndexOf("inspect");
        var ackIndex = docker.Events.IndexOf("ack");
        var downIndex = docker.Events.IndexOf("down");
        Assert.True(inspectIndex >= 0 && ackIndex > inspectIndex && downIndex > ackIndex,
            "Order must be inspect -> reconstructed ACK delivered -> Docker teardown: " + string.Join(",", docker.Events));
        Assert.Empty(StudioActionJournal.List(_root, Project));
    }

    [Fact]
    public async Task B02_2_OrphanAckPending_DeliveredBeforeTeardown_WithoutDockerMutation()
    {
        var actionId = Guid.NewGuid().ToString("N");
        var docker = new OrphanDocker(Project) { Running = 1 };
        var backend = new ActionBackend(docker.Events);
        var java = CreateJava(backend);
        var requested = DateTimeOffset.UtcNow.AddMinutes(-2);
        var result = new RuntimeInfrastructureActionResult("START", "orders", 0, 1,
            new JsonObject { ["runningReplicas"] = 0 }, new JsonObject { ["runningReplicas"] = 1 }, DateTimeOffset.UtcNow.AddMinutes(-2), true);
        StudioActionJournal.CreateExecuting(_root, SessionId, Project, actionId,
            new RuntimeInfrastructureActionDefinition("START", "orders"), requested, requested.AddMilliseconds(5),
            new StudioActionBeforeState(1, 0, 0, [], [], ["orders-1"], null, true));
        StudioActionJournal.MarkAckPending(_root, SessionId, Project, actionId, result, "CONFIRMED", null, null);
        Directory.CreateDirectory(Path.Combine(_root, Project));

        var report = await WorkerPoolLoop.RunMaintenanceCycleAsync(java, docker, _root, new HashSet<string>(),
            "worker-test", CancellationToken.None, utcNow: DateTimeOffset.UtcNow.AddSeconds(90), dedicatedHost: true);

        Assert.Equal(1, report.OrphansReaped);
        Assert.Equal(1, docker.DownCalls);
        Assert.Equal(0, docker.InspectCalls);
        var raw = Assert.Single(backend.AckRawPayloads);
        using var doc = JsonDocument.Parse(raw);
        Assert.Equal(actionId, doc.RootElement.GetProperty("actionId").GetString());
        Assert.Equal("CONFIRMED", doc.RootElement.GetProperty("status").GetString());
        var ackIndex = docker.Events.IndexOf("ack");
        var downIndex = docker.Events.IndexOf("down");
        Assert.True(ackIndex >= 0 && downIndex > ackIndex);
        Assert.Empty(StudioActionJournal.List(_root, Project));
    }

    [Fact]
    public async Task B02_2_OrphanAckPending_DeliveryFailureRetainsJournal_AndNextCycleDeliversIt()
    {
        var actionId = Guid.NewGuid().ToString("N");
        var docker = new OrphanDocker(Project) { Running = 1 };
        var backend = new ActionBackend(docker.Events) { AckStatus = 500 };
        var java = CreateJava(backend);
        var requested = DateTimeOffset.UtcNow.AddMinutes(-2);
        var result = new RuntimeInfrastructureActionResult("START", "orders", 0, 1,
            new JsonObject { ["runningReplicas"] = 0 }, new JsonObject { ["runningReplicas"] = 1 }, DateTimeOffset.UtcNow.AddMinutes(-2), true);
        StudioActionJournal.CreateExecuting(_root, SessionId, Project, actionId,
            new RuntimeInfrastructureActionDefinition("START", "orders"), requested, requested.AddMilliseconds(5),
            new StudioActionBeforeState(1, 0, 0, [], [], ["orders-1"], null, true));
        StudioActionJournal.MarkAckPending(_root, SessionId, Project, actionId, result, "CONFIRMED", null, null);
        Directory.CreateDirectory(Path.Combine(_root, Project));

        await WorkerPoolLoop.RunMaintenanceCycleAsync(java, docker, _root, new HashSet<string>(),
            "worker-test", CancellationToken.None, utcNow: DateTimeOffset.UtcNow.AddSeconds(90), dedicatedHost: true);

        Assert.Equal(1, docker.DownCalls);
        var pending = StudioActionJournal.TryRead(_root, SessionId, Project, actionId)!;
        Assert.Equal("ACK_PENDING", pending.Phase);
        Assert.True(pending.Result!.Confirmed);
        var attemptsBeforeRetry = backend.AckRawPayloads.Count;
        Assert.True(attemptsBeforeRetry >= 1);

        backend.AckStatus = 200;
        await WorkerPoolLoop.RunMaintenanceCycleAsync(java, docker, _root, new HashSet<string>(),
            "worker-test", CancellationToken.None, utcNow: DateTimeOffset.UtcNow.AddSeconds(90), dedicatedHost: true);

        Assert.True(backend.AckRawPayloads.Count > attemptsBeforeRetry);
        Assert.Empty(StudioActionJournal.List(_root, Project));
    }

    [Fact]
    public async Task B02_FallbackLabelCleanup_StillReconcilesJournalBeforeRemoval()
    {
        var actionId = Guid.NewGuid().ToString("N");
        var docker = new OrphanDocker(Project) { Running = 1, FailDown = true };
        var backend = new ActionBackend(docker.Events);
        var java = CreateJava(backend);
        var requested = DateTimeOffset.UtcNow.AddMinutes(-2);
        var result = new RuntimeInfrastructureActionResult("START", "orders", 0, 1,
            new JsonObject { ["runningReplicas"] = 0 }, new JsonObject { ["runningReplicas"] = 1 }, DateTimeOffset.UtcNow.AddMinutes(-2), true);
        StudioActionJournal.CreateExecuting(_root, SessionId, Project, actionId,
            new RuntimeInfrastructureActionDefinition("START", "orders"), requested, requested.AddMilliseconds(5),
            new StudioActionBeforeState(1, 0, 0, [], [], ["orders-1"], null, true));
        StudioActionJournal.MarkAckPending(_root, SessionId, Project, actionId, result, "CONFIRMED", null, null);
        Directory.CreateDirectory(Path.Combine(_root, Project));

        var report = await WorkerPoolLoop.RunMaintenanceCycleAsync(java, docker, _root, new HashSet<string>(),
            "worker-test", CancellationToken.None, utcNow: DateTimeOffset.UtcNow.AddSeconds(90), dedicatedHost: true);

        Assert.Equal(1, report.OrphansReaped);
        Assert.Equal(1, docker.DownCalls);
        Assert.Equal(1, docker.RmCalls);
        var ackIndex = docker.Events.IndexOf("ack");
        var rmIndex = docker.Events.IndexOf("rm");
        Assert.True(ackIndex >= 0 && rmIndex > ackIndex, "Fallback cleanup must run after journal reconciliation: " + string.Join(",", docker.Events));
        Assert.Empty(StudioActionJournal.List(_root, Project));
    }

    [Fact]
    public async Task B02_HotJournalForActiveOwner_IsNotTornDownOrModified()
    {
        var actionId = Guid.NewGuid().ToString("N");
        var docker = new OrphanDocker(Project) { Running = 1 };
        var backend = new ActionBackend(docker.Events);
        var java = CreateJava(backend);
        var requested = DateTimeOffset.UtcNow.AddSeconds(-2);
        StudioActionJournal.CreateExecuting(_root, SessionId, Project, actionId,
            new RuntimeInfrastructureActionDefinition("START", "orders"), requested, requested.AddMilliseconds(5),
            new StudioActionBeforeState(1, 0, 0, [], [], ["orders-1"], null, true));
        Directory.CreateDirectory(Path.Combine(_root, Project));

        var report = await WorkerPoolLoop.RunMaintenanceCycleAsync(java, docker, _root, new HashSet<string>(),
            "worker-test", CancellationToken.None, utcNow: DateTimeOffset.UtcNow, dedicatedHost: true);

        Assert.Equal(0, report.OrphansReaped);
        Assert.Equal(0, docker.DownCalls);
        Assert.Equal(0, docker.InspectCalls);
        Assert.Empty(backend.AckRawPayloads);
        Assert.Equal("EXECUTING", StudioActionJournal.TryRead(_root, SessionId, Project, actionId)!.Phase);
    }

    [Fact]
    public async Task C02_JournalExpiredButBackendLeaseActive_BlocksTeardownUntilAuthorized()
    {
        var actionId = Guid.NewGuid().ToString("N");
        var docker = new OrphanDocker(Project) { Running = 1 };
        var backend = new ActionBackend(docker.Events) { CleanupAuthorized = false, CleanupReason = "OTHER_OWNER_LEASE_ACTIVE" };
        var java = CreateJava(backend);
        var requested = DateTimeOffset.UtcNow.AddMinutes(-2);
        var result = new RuntimeInfrastructureActionResult("START", "orders", 0, 1,
            new JsonObject { ["runningReplicas"] = 0 }, new JsonObject { ["runningReplicas"] = 1 }, DateTimeOffset.UtcNow.AddMinutes(-2), true);
        StudioActionJournal.CreateExecuting(_root, SessionId, Project, actionId,
            new RuntimeInfrastructureActionDefinition("START", "orders"), requested, requested.AddMilliseconds(5),
            new StudioActionBeforeState(1, 0, 0, [], [], ["orders-1"], null, true));
        StudioActionJournal.MarkAckPending(_root, SessionId, Project, actionId, result, "CONFIRMED", null, null);
        StudioActionJournal.MarkCleanupDeferred(_root, Project, SessionId, "OWNERSHIP_LOST_TEST", "worker-old", 1L, "lease-old");
        Directory.CreateDirectory(Path.Combine(_root, Project));
        var future = DateTimeOffset.UtcNow.AddSeconds(90);

        var blocked = await WorkerPoolLoop.RunMaintenanceCycleAsync(java, docker, _root, new HashSet<string>(),
            "worker-test", CancellationToken.None, utcNow: future, dedicatedHost: true);

        Assert.Equal(0, blocked.OrphansReaped);
        Assert.Equal(0, docker.DownCalls);
        Assert.True(docker.InspectCalls == 0);
        Assert.Empty(backend.AckRawPayloads);
        Assert.True(backend.CleanupAuthCalls >= 1);
        Assert.True(StudioActionJournal.HasCleanupDeferred(_root, Project));
        Assert.Equal("ACK_PENDING", StudioActionJournal.TryRead(_root, SessionId, Project, actionId)!.Phase);

        backend.CleanupAuthorized = true;
        backend.CleanupReason = "LEASE_EXPIRED";
        var allowed = await WorkerPoolLoop.RunMaintenanceCycleAsync(java, docker, _root, new HashSet<string>(),
            "worker-test", CancellationToken.None, utcNow: future, dedicatedHost: true);

        Assert.Equal(1, allowed.OrphansReaped);
        Assert.Equal(1, docker.DownCalls);
        Assert.Single(backend.AckRawPayloads);
        Assert.False(StudioActionJournal.HasCleanupDeferred(_root, Project));
        Assert.Empty(StudioActionJournal.List(_root, Project));
    }

    [Fact]
    public async Task C02_IdleSessionAllAckedWithActiveLease_IsNotTornDown()
    {
        var actionId = Guid.NewGuid().ToString("N");
        var docker = new OrphanDocker(Project) { Running = 1 };
        var backend = new ActionBackend(docker.Events) { CleanupAuthorized = false, CleanupReason = "LEASE_ACTIVE_SAME_GENERATION" };
        var java = CreateJava(backend);
        var requested = DateTimeOffset.UtcNow.AddMinutes(-2);
        var result = new RuntimeInfrastructureActionResult("START", "orders", 0, 1,
            new JsonObject { ["runningReplicas"] = 0 }, new JsonObject { ["runningReplicas"] = 1 }, DateTimeOffset.UtcNow.AddMinutes(-2), true);
        StudioActionJournal.CreateExecuting(_root, SessionId, Project, actionId,
            new RuntimeInfrastructureActionDefinition("START", "orders"), requested, requested.AddMilliseconds(5),
            new StudioActionBeforeState(1, 0, 0, [], [], ["orders-1"], null, true));
        StudioActionJournal.MarkAckPending(_root, SessionId, Project, actionId, result, "CONFIRMED", null, null);
        StudioActionJournal.MarkAcked(_root, SessionId, Project, actionId);
        Directory.CreateDirectory(Path.Combine(_root, Project));
        var future = DateTimeOffset.UtcNow.AddSeconds(90);

        var blocked = await WorkerPoolLoop.RunMaintenanceCycleAsync(java, docker, _root, new HashSet<string>(),
            "worker-test", CancellationToken.None, utcNow: future, dedicatedHost: true);

        Assert.Equal(0, blocked.OrphansReaped);
        Assert.Equal(0, docker.DownCalls);
        Assert.True(backend.CleanupAuthCalls >= 1);
        Assert.Equal("ACKED", StudioActionJournal.TryRead(_root, SessionId, Project, actionId)!.Phase);
        Assert.Empty(backend.AckRawPayloads);

        backend.CleanupAuthorized = true;
        backend.CleanupReason = "LEASE_EXPIRED";
        var allowed = await WorkerPoolLoop.RunMaintenanceCycleAsync(java, docker, _root, new HashSet<string>(),
            "worker-test", CancellationToken.None, utcNow: future, dedicatedHost: true);

        Assert.Equal(1, allowed.OrphansReaped);
        Assert.Equal(1, docker.DownCalls);
        Assert.Empty(StudioActionJournal.List(_root, Project));
    }

    [Fact]
    public async Task C02_BackendUnavailable_KeepsDeferredMarkerAndRetriesLater()
    {
        var actionId = Guid.NewGuid().ToString("N");
        var docker = new OrphanDocker(Project) { Running = 1 };
        var backend = new ActionBackend(docker.Events) { CleanupAuthStatus = 503 };
        var java = CreateJava(backend);
        var requested = DateTimeOffset.UtcNow.AddMinutes(-2);
        var result = new RuntimeInfrastructureActionResult("START", "orders", 0, 1,
            new JsonObject { ["runningReplicas"] = 0 }, new JsonObject { ["runningReplicas"] = 1 }, DateTimeOffset.UtcNow.AddMinutes(-2), true);
        StudioActionJournal.CreateExecuting(_root, SessionId, Project, actionId,
            new RuntimeInfrastructureActionDefinition("START", "orders"), requested, requested.AddMilliseconds(5),
            new StudioActionBeforeState(1, 0, 0, [], [], ["orders-1"], null, true));
        StudioActionJournal.MarkAckPending(_root, SessionId, Project, actionId, result, "CONFIRMED", null, null);
        StudioActionJournal.MarkCleanupDeferred(_root, Project, SessionId, "OWNERSHIP_UNVERIFIED_TEST", "worker-old", 3L, "lease-old");
        Directory.CreateDirectory(Path.Combine(_root, Project));
        var future = DateTimeOffset.UtcNow.AddSeconds(90);

        var unavailable = await WorkerPoolLoop.RunMaintenanceCycleAsync(java, docker, _root, new HashSet<string>(),
            "worker-test", CancellationToken.None, utcNow: future, dedicatedHost: true);

        Assert.Equal(0, unavailable.OrphansReaped);
        Assert.Equal(0, docker.DownCalls);
        Assert.Equal(0, docker.RmCalls);
        Assert.True(StudioActionJournal.HasCleanupDeferred(_root, Project));
        Assert.Equal("ACK_PENDING", StudioActionJournal.TryRead(_root, SessionId, Project, actionId)!.Phase);
        Assert.Empty(backend.AckRawPayloads);

        backend.CleanupAuthStatus = 200;
        backend.CleanupAuthorized = true;
        backend.CleanupReason = "LEASE_EXPIRED";
        var allowed = await WorkerPoolLoop.RunMaintenanceCycleAsync(java, docker, _root, new HashSet<string>(),
            "worker-test", CancellationToken.None, utcNow: future, dedicatedHost: true);

        Assert.Equal(1, allowed.OrphansReaped);
        Assert.Equal(1, docker.DownCalls);
        Assert.False(StudioActionJournal.HasCleanupDeferred(_root, Project));
        Assert.Empty(StudioActionJournal.List(_root, Project));
    }

    [Fact]
    public async Task C01_BackendDenied_ProtectsFallbackLabelCleanupToo()
    {
        var actionId = Guid.NewGuid().ToString("N");
        var docker = new OrphanDocker(Project) { Running = 1, FailDown = true };
        var backend = new ActionBackend(docker.Events) { CleanupAuthorized = false, CleanupReason = "OTHER_OWNER_LEASE_ACTIVE" };
        var java = CreateJava(backend);
        var requested = DateTimeOffset.UtcNow.AddMinutes(-2);
        var result = new RuntimeInfrastructureActionResult("START", "orders", 0, 1,
            new JsonObject { ["runningReplicas"] = 0 }, new JsonObject { ["runningReplicas"] = 1 }, DateTimeOffset.UtcNow.AddMinutes(-2), true);
        StudioActionJournal.CreateExecuting(_root, SessionId, Project, actionId,
            new RuntimeInfrastructureActionDefinition("START", "orders"), requested, requested.AddMilliseconds(5),
            new StudioActionBeforeState(1, 0, 0, [], [], ["orders-1"], null, true));
        StudioActionJournal.MarkAckPending(_root, SessionId, Project, actionId, result, "CONFIRMED", null, null);
        StudioActionJournal.MarkCleanupDeferred(_root, Project, SessionId, "OWNERSHIP_UNVERIFIED_TEST", "worker-old", 2L, "lease-old");
        Directory.CreateDirectory(Path.Combine(_root, Project));
        var future = DateTimeOffset.UtcNow.AddSeconds(90);

        var denied = await WorkerPoolLoop.RunMaintenanceCycleAsync(java, docker, _root, new HashSet<string>(),
            "worker-test", CancellationToken.None, utcNow: future, dedicatedHost: true);

        Assert.Equal(0, denied.OrphansReaped);
        Assert.Equal(0, docker.DownCalls);
        Assert.Equal(0, docker.RmCalls);
        Assert.True(StudioActionJournal.HasCleanupDeferred(_root, Project));
        Assert.Equal("ACK_PENDING", StudioActionJournal.TryRead(_root, SessionId, Project, actionId)!.Phase);

        backend.CleanupAuthorized = true;
        backend.CleanupReason = "LEASE_EXPIRED";
        var fallback = await WorkerPoolLoop.RunMaintenanceCycleAsync(java, docker, _root, new HashSet<string>(),
            "worker-test", CancellationToken.None, utcNow: future, dedicatedHost: true);

        Assert.Equal(1, fallback.OrphansReaped);
        Assert.Equal(1, docker.DownCalls);
        Assert.Equal(1, docker.RmCalls);
        Assert.False(StudioActionJournal.HasCleanupDeferred(_root, Project));
        Assert.Empty(StudioActionJournal.List(_root, Project));
    }

    [Fact]
    public async Task C01_FailedDownAndFallback_KeepMarkerUntilCleanupSucceeds()
    {
        var actionId = Guid.NewGuid().ToString("N");
        var docker = new OrphanDocker(Project) { Running = 1, FailDown = true, FailFallback = true };
        var backend = new ActionBackend(docker.Events);
        var java = CreateJava(backend);
        var requested = DateTimeOffset.UtcNow.AddMinutes(-2);
        var result = new RuntimeInfrastructureActionResult("START", "orders", 0, 1,
            new JsonObject { ["runningReplicas"] = 0 }, new JsonObject { ["runningReplicas"] = 1 }, DateTimeOffset.UtcNow.AddMinutes(-2), true);
        StudioActionJournal.CreateExecuting(_root, SessionId, Project, actionId,
            new RuntimeInfrastructureActionDefinition("START", "orders"), requested, requested.AddMilliseconds(5),
            new StudioActionBeforeState(1, 0, 0, [], [], ["orders-1"], null, true));
        StudioActionJournal.MarkAckPending(_root, SessionId, Project, actionId, result, "CONFIRMED", null, null);
        StudioActionJournal.MarkCleanupDeferred(_root, Project, SessionId, "OWNERSHIP_LOST_TEST", "worker-old", 1L, "lease-old");
        Directory.CreateDirectory(Path.Combine(_root, Project));
        var future = DateTimeOffset.UtcNow.AddSeconds(90);

        var failed = await WorkerPoolLoop.RunMaintenanceCycleAsync(java, docker, _root, new HashSet<string>(),
            "worker-test", CancellationToken.None, utcNow: future, dedicatedHost: true);

        Assert.Equal(0, failed.OrphansReaped);
        Assert.Equal(1, docker.DownCalls);
        Assert.True(StudioActionJournal.HasCleanupDeferred(_root, Project));
        Assert.Equal("ACKED", StudioActionJournal.TryRead(_root, SessionId, Project, actionId)!.Phase);

        docker.FailFallback = false;
        var succeeded = await WorkerPoolLoop.RunMaintenanceCycleAsync(java, docker, _root, new HashSet<string>(),
            "worker-test", CancellationToken.None, utcNow: future, dedicatedHost: true);

        Assert.Equal(1, succeeded.OrphansReaped);
        Assert.Equal(2, docker.DownCalls);
        Assert.True(docker.RmCalls >= 1);
        Assert.False(StudioActionJournal.HasCleanupDeferred(_root, Project));
        Assert.Empty(StudioActionJournal.List(_root, Project));
    }

    [Fact]
    public async Task C05_StaleOutboxAckConflict_PreservesPendingJournalUntilBackendAccepts()
    {
        var actionId = Guid.NewGuid().ToString("N");
        var docker = new OrphanDocker(Project) { Running = 1 };
        var backend = new ActionBackend(docker.Events) { AckStatus = 409 };
        var java = CreateJava(backend);
        var requested = DateTimeOffset.UtcNow.AddMinutes(-2);
        var result = new RuntimeInfrastructureActionResult("START", "orders", 0, 1,
            new JsonObject { ["runningReplicas"] = 0 }, new JsonObject { ["runningReplicas"] = 1 }, DateTimeOffset.UtcNow.AddMinutes(-2), true);
        StudioActionJournal.CreateExecuting(_root, SessionId, Project, actionId,
            new RuntimeInfrastructureActionDefinition("START", "orders"), requested, requested.AddMilliseconds(5),
            new StudioActionBeforeState(1, 0, 0, [], [], ["orders-1"], null, true));
        StudioActionJournal.MarkAckPending(_root, SessionId, Project, actionId, result, "CONFIRMED", null, null);
        Directory.CreateDirectory(Path.Combine(_root, Project));
        var future = DateTimeOffset.UtcNow.AddSeconds(90);

        await WorkerPoolLoop.RunMaintenanceCycleAsync(java, docker, _root, new HashSet<string>(),
            "worker-test", CancellationToken.None, utcNow: future, dedicatedHost: true);

        var pending = StudioActionJournal.TryRead(_root, SessionId, Project, actionId);
        Assert.NotNull(pending);
        Assert.Equal("ACK_PENDING", pending!.Phase);
        Assert.True(pending.Result!.Confirmed);
        Assert.NotEmpty(backend.AckRawPayloads);

        backend.AckStatus = 200;
        await WorkerPoolLoop.RunMaintenanceCycleAsync(java, docker, _root, new HashSet<string>(),
            "worker-test", CancellationToken.None, utcNow: future, dedicatedHost: true);

        Assert.Empty(StudioActionJournal.List(_root, Project));
    }

    [Fact]
    public async Task D03_NoJournalValidManifestActiveLeaseBlocksThenExpiredLeaseAllowsCleanup()
    {
        var docker = new OrphanDocker(Project) { Running = 1 };
        var backend = new ActionBackend(docker.Events) { CleanupAuthorized = false, CleanupReason = "OTHER_OWNER_LEASE_ACTIVE" };
        var java = CreateJava(backend);
        WriteAllocationManifest(SessionId, Project);
        var future = DateTimeOffset.UtcNow.AddSeconds(90);

        var blocked = await WorkerPoolLoop.RunMaintenanceCycleAsync(java, docker, _root, new HashSet<string>(),
            "worker-test", CancellationToken.None, utcNow: future, dedicatedHost: true);

        Assert.Equal(0, blocked.OrphansReaped);
        Assert.Equal(0, docker.DownCalls);
        Assert.True(backend.CleanupAuthCalls >= 1);
        using (var firstBody = JsonDocument.Parse(backend.CleanupAuthBodies[0]))
        {
            Assert.Equal(SessionId, firstBody.RootElement.GetProperty("sessionId").GetString());
            Assert.Equal(Project, firstBody.RootElement.GetProperty("resourceProject").GetString());
        }
        Assert.Empty(StudioActionJournal.List(_root, Project));

        backend.CleanupAuthorized = true;
        backend.CleanupReason = "LEASE_EXPIRED";
        var allowed = await WorkerPoolLoop.RunMaintenanceCycleAsync(java, docker, _root, new HashSet<string>(),
            "worker-test", CancellationToken.None, utcNow: future, dedicatedHost: true);

        Assert.Equal(1, allowed.OrphansReaped);
        Assert.Equal(1, docker.DownCalls);
    }

    [Fact]
    public async Task D03_IdleSessionBeforeFirstAction_WithManifestAndActiveLeaseIsNotTornDown()
    {
        var docker = new OrphanDocker(Project) { Running = 1 };
        var backend = new ActionBackend(docker.Events) { CleanupAuthorized = false, CleanupReason = "LEASE_ACTIVE_SAME_GENERATION" };
        var java = CreateJava(backend);
        WriteAllocationManifest(SessionId, Project);

        var result = await WorkerPoolLoop.RunMaintenanceCycleAsync(java, docker, _root, new HashSet<string>(),
            "worker-test", CancellationToken.None, utcNow: DateTimeOffset.UtcNow.AddSeconds(90), dedicatedHost: true);

        Assert.Equal(0, result.OrphansReaped);
        Assert.Equal(0, docker.DownCalls);
        Assert.True(backend.CleanupAuthCalls >= 1);
        using var body = JsonDocument.Parse(backend.CleanupAuthBodies[0]);
        Assert.Equal(SessionId, body.RootElement.GetProperty("sessionId").GetString());
    }

    [Fact]
    public async Task D03_ManifestAndJournalScopeConflictDefersWithoutAuthorization()
    {
        var actionId = Guid.NewGuid().ToString("N");
        var docker = new OrphanDocker(Project) { Running = 1 };
        var backend = new ActionBackend(docker.Events);
        var java = CreateJava(backend);
        WriteAllocationManifest("different-session-scope", Project);
        CreateOldAckPending(actionId);

        var result = await WorkerPoolLoop.RunMaintenanceCycleAsync(java, docker, _root, new HashSet<string>(),
            "worker-test", CancellationToken.None, utcNow: DateTimeOffset.UtcNow.AddSeconds(90), dedicatedHost: true);

        Assert.Equal(0, result.OrphansReaped);
        Assert.Equal(0, docker.DownCalls);
        Assert.Equal(0, backend.CleanupAuthCalls);
        Assert.NotNull(StudioActionJournal.TryRead(_root, SessionId, Project, actionId));
        Assert.True(Directory.Exists(Path.Combine(_root, Project)));
    }

    [Fact]
    public async Task D03_ManifestAndDeferredMarkerScopeConflictDefersWithoutAuthorization()
    {
        var docker = new OrphanDocker(Project) { Running = 1 };
        var backend = new ActionBackend(docker.Events);
        var java = CreateJava(backend);
        WriteAllocationManifest(SessionId, Project);
        Directory.CreateDirectory(Path.Combine(_root, Project));
        StudioActionJournal.MarkCleanupDeferred(_root, Project, "different-marker-session", "OWNERSHIP_LOST_TEST", "worker-old", 1L, "lease-old");

        var result = await WorkerPoolLoop.RunMaintenanceCycleAsync(java, docker, _root, new HashSet<string>(),
            "worker-test", CancellationToken.None, utcNow: DateTimeOffset.UtcNow.AddSeconds(90), dedicatedHost: true);

        Assert.Equal(0, result.OrphansReaped);
        Assert.Equal(0, docker.DownCalls);
        Assert.Equal(0, backend.CleanupAuthCalls);
        Assert.True(StudioActionJournal.HasCleanupDeferred(_root, Project));
        Assert.True(Directory.Exists(Path.Combine(_root, Project)));
    }

    [Fact]
    public async Task D03_CorruptedOrWrongProjectManifestDefersWithoutAuthorization()
    {
        var docker = new OrphanDocker(Project) { Running = 1 };
        var backend = new ActionBackend(docker.Events);
        var java = CreateJava(backend);
        Directory.CreateDirectory(Path.Combine(_root, Project));
        File.WriteAllText(Path.Combine(_root, ".allocation-" + Project + ".json"), "{not-json");
        var future = DateTimeOffset.UtcNow.AddSeconds(90);

        var corrupted = await WorkerPoolLoop.RunMaintenanceCycleAsync(java, docker, _root, new HashSet<string>(),
            "worker-test", CancellationToken.None, utcNow: future, dedicatedHost: true);

        Assert.Equal(0, corrupted.OrphansReaped);
        Assert.Equal(0, docker.DownCalls);
        Assert.Equal(0, backend.CleanupAuthCalls);
        Assert.True(Directory.Exists(Path.Combine(_root, Project)));

        WriteAllocationManifest(SessionId, "mavisrun-" + Guid.NewGuid().ToString("N"));
        var mismatch = await WorkerPoolLoop.RunMaintenanceCycleAsync(java, docker, _root, new HashSet<string>(),
            "worker-test", CancellationToken.None, utcNow: future, dedicatedHost: true);

        Assert.Equal(0, mismatch.OrphansReaped);
        Assert.Equal(0, docker.DownCalls);
        Assert.Equal(0, backend.CleanupAuthCalls);
    }

    [Fact]
    public async Task D04_OwnershipChangeDuringReconcileBlocksTeardown()
    {
        var actionId = Guid.NewGuid().ToString("N");
        var docker = new OrphanDocker(Project) { Running = 1 };
        var backend = new ActionBackend(docker.Events) { CleanupAuthDecision = call => call == 1 };
        var java = CreateJava(backend);
        CreateOldAckPending(actionId);

        var result = await WorkerPoolLoop.RunMaintenanceCycleAsync(java, docker, _root, new HashSet<string>(),
            "worker-test", CancellationToken.None, utcNow: DateTimeOffset.UtcNow.AddSeconds(90), dedicatedHost: true);

        Assert.Equal(0, result.OrphansReaped);
        Assert.Equal(0, docker.DownCalls);
        Assert.True(backend.CleanupAuthCalls >= 2);
        Assert.NotEmpty(backend.AckRawPayloads);
        Assert.NotNull(StudioActionJournal.TryRead(_root, SessionId, Project, actionId));
    }

    [Fact]
    public async Task D04_OwnershipChangeBeforeComposeDownBlocksTeardown()
    {
        var actionId = Guid.NewGuid().ToString("N");
        var docker = new OrphanDocker(Project) { Running = 1 };
        var backend = new ActionBackend(docker.Events) { CleanupAuthDecision = call => call <= 2 };
        var java = CreateJava(backend);
        CreateOldAckPending(actionId);

        var result = await WorkerPoolLoop.RunMaintenanceCycleAsync(java, docker, _root, new HashSet<string>(),
            "worker-test", CancellationToken.None, utcNow: DateTimeOffset.UtcNow.AddSeconds(90), dedicatedHost: true);

        Assert.Equal(0, result.OrphansReaped);
        Assert.Equal(0, docker.DownCalls);
        Assert.True(backend.CleanupAuthCalls >= 3);
        Assert.NotNull(StudioActionJournal.TryRead(_root, SessionId, Project, actionId));
    }

    [Fact]
    public async Task D04_OwnershipChangeAfterFailedDownBlocksFallbackLabelCleanup()
    {
        var actionId = Guid.NewGuid().ToString("N");
        var docker = new OrphanDocker(Project) { Running = 1, FailDown = true };
        var backend = new ActionBackend(docker.Events) { CleanupAuthDecision = call => call <= 3 };
        var java = CreateJava(backend);
        CreateOldAckPending(actionId);

        var result = await WorkerPoolLoop.RunMaintenanceCycleAsync(java, docker, _root, new HashSet<string>(),
            "worker-test", CancellationToken.None, utcNow: DateTimeOffset.UtcNow.AddSeconds(90), dedicatedHost: true);

        Assert.Equal(0, result.OrphansReaped);
        Assert.Equal(1, docker.DownCalls);
        Assert.Equal(0, docker.RmCalls);
        Assert.True(backend.CleanupAuthCalls >= 4);
        Assert.NotNull(StudioActionJournal.TryRead(_root, SessionId, Project, actionId));
    }

    [Fact]
    public async Task D04_ActiveProjectLockDefersMaintenanceUntilReleased()
    {
        var actionId = Guid.NewGuid().ToString("N");
        var docker = new OrphanDocker(Project) { Running = 1 };
        var backend = new ActionBackend(docker.Events);
        var java = CreateJava(backend);
        CreateOldAckPending(actionId);
        var future = DateTimeOffset.UtcNow.AddSeconds(90);
        var lockPath = Path.Combine(_root, "runner-" + Project + ".lock");
        using (var held = new FileStream(lockPath, FileMode.OpenOrCreate, FileAccess.ReadWrite, FileShare.None))
        {
            var blocked = await WorkerPoolLoop.RunMaintenanceCycleAsync(java, docker, _root, new HashSet<string>(),
                "worker-test", CancellationToken.None, utcNow: future, dedicatedHost: true);
            Assert.Equal(0, blocked.OrphansReaped);
            Assert.Equal(0, docker.DownCalls);
            Assert.Equal(0, backend.CleanupAuthCalls);
        }
        var allowed = await WorkerPoolLoop.RunMaintenanceCycleAsync(java, docker, _root, new HashSet<string>(),
            "worker-test", CancellationToken.None, utcNow: future, dedicatedHost: true);
        Assert.Equal(1, allowed.OrphansReaped);
        Assert.Equal(1, docker.DownCalls);
    }

    private void WriteAllocationManifest(string sessionId, string resourceProject)
    {
        Directory.CreateDirectory(_root);
        File.WriteAllText(Path.Combine(_root, ".allocation-" + Project + ".json"), JsonSerializer.Serialize(new
        {
            resourceProject, SessionId = sessionId, ModelVersionId = "m", SourceSnapshotId = "source",
            ProfileVersionId = "p", RunConfigurationVersionId = "c", ScenarioVersionId = "v"
        }));
    }

    private void CreateOldAckPending(string actionId)
    {
        var requested = DateTimeOffset.UtcNow.AddMinutes(-2);
        var result = new RuntimeInfrastructureActionResult("START", "orders", 0, 1,
            new JsonObject { ["runningReplicas"] = 0 }, new JsonObject { ["runningReplicas"] = 1 }, requested, true);
        StudioActionJournal.CreateExecuting(_root, SessionId, Project, actionId,
            new RuntimeInfrastructureActionDefinition("START", "orders"), requested, requested.AddMilliseconds(5),
            new StudioActionBeforeState(1, 0, 0, [], [], ["orders-1"], null, true));
        StudioActionJournal.MarkAckPending(_root, SessionId, Project, actionId, result, "CONFIRMED", null, null);
        Directory.CreateDirectory(Path.Combine(_root, Project));
    }

    private static JavaRuntimeClient CreateJava(ActionBackend backend) =>
        new(new Uri("http://127.0.0.1:8080"), "fixture-key", backend, (_, _) => Task.CompletedTask);

    public void Dispose()
    {
        try { if (Directory.Exists(_root)) Directory.Delete(_root, true); } catch { }
    }

    private sealed class ActionBackend(List<string> events) : HttpMessageHandler
    {
        public List<string> AckRawPayloads { get; } = [];
        public int AckStatus { get; set; } = 200;
        public bool CleanupAuthorized { get; set; } = true;
        public string CleanupReason { get; set; } = "TEST_AUTHORIZED";
        public int CleanupAuthStatus { get; set; } = 200;
        public Func<int, bool>? CleanupAuthDecision { get; set; }
        public List<string> CleanupAuthBodies { get; } = [];
        public int CleanupAuthCalls { get; private set; }

        protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken ct)
        {
            var path = request.RequestUri!.AbsolutePath;
            if (request.Method == HttpMethod.Post && path.EndsWith("/studio/cleanup-authorization", StringComparison.Ordinal))
            {
                CleanupAuthCalls++;
                var authBody = await request.Content!.ReadAsStringAsync(ct);
                CleanupAuthBodies.Add(authBody);
                if (CleanupAuthStatus != 200)
                    return new HttpResponseMessage((HttpStatusCode)CleanupAuthStatus)
                    {
                        Content = new StringContent(JsonSerializer.Serialize(new { code = CleanupAuthStatus, errorCode = "INTERNAL_SERVER_ERROR", message = "simulated unavailable" }),
                            Encoding.UTF8, "application/json")
                    };
                using var bodyDoc = JsonDocument.Parse(authBody);
                var allowed = CleanupAuthDecision?.Invoke(CleanupAuthCalls) ?? CleanupAuthorized;
                return new HttpResponseMessage(HttpStatusCode.OK)
                {
                    Content = new StringContent(JsonSerializer.Serialize(new
                    {
                        status = 200,
                        data = new
                        {
                            sessionId = bodyDoc.RootElement.GetProperty("sessionId").GetString(),
                            resourceProject = bodyDoc.RootElement.GetProperty("resourceProject").GetString(),
                            authorized = allowed,
                            reason = CleanupReason
                        }
                    }), Encoding.UTF8, "application/json")
                };
            }
            if (request.Method == HttpMethod.Post && path.EndsWith("/studio/ack", StringComparison.Ordinal))
            {
                var raw = await request.Content!.ReadAsStringAsync(ct);
                using var doc = JsonDocument.Parse(raw);
                var payload = doc.RootElement.Clone();
                AckRawPayloads.Add(raw);
                events.Add("ack");
                if (AckStatus != 200)
                    return new HttpResponseMessage((HttpStatusCode)AckStatus)
                    {
                        Content = new StringContent(JsonSerializer.Serialize(new { code = AckStatus, errorCode = "INTERNAL_SERVER_ERROR", message = "simulated failure" }),
                            Encoding.UTF8, "application/json")
                    };
                return new HttpResponseMessage(HttpStatusCode.OK)
                {
                    Content = new StringContent(JsonSerializer.Serialize(new
                    {
                        status = 200,
                        data = new { actionId = payload.GetProperty("actionId").GetString(), status = payload.GetProperty("status").GetString() }
                    }), Encoding.UTF8, "application/json")
                };
            }
            return new HttpResponseMessage(HttpStatusCode.OK)
            {
                Content = new StringContent(JsonSerializer.Serialize(new { status = 200, data = new { sessionId = "s1", resourceProject = Project } }),
                    Encoding.UTF8, "application/json")
            };
        }
    }

    private sealed class OrphanDocker(string project) : IDockerCommands
    {
        public List<string> Events { get; } = [];
        public int Running { get; set; }
        public int InspectCalls { get; private set; }
        public int DownCalls { get; private set; }
        public int RmCalls { get; private set; }
        public bool FailDown { get; init; }
        public bool FailFallback { get; set; }
        private bool _removed;

        public Task<DockerCommandResult> RunAsync(IReadOnlyList<string> args, string directory, int timeout, CancellationToken ct)
        {
            if (args.Count == 0) return Result(0, "");
            if (FailFallback && (args[0] == "rm" || ((args[0] == "network" || args[0] == "volume") && args.Contains("rm"))))
                return Result(1, "");
            if (args[0] == "inspect")
            {
                InspectCalls++;
                Events.Add("inspect");
                var lines = args.Skip(3).Select(id =>
                    string.Join("|", id, "/" + id, "running", "true", "false", "0", "false", "healthy",
                        DateTimeOffset.UtcNow.ToString("O"), "0001-01-01T00:00:00Z", "0", "sha256:" + new string('a', 64), "orders:test",
                        project, "orders"));
                return Result(0, string.Join("\n", lines));
            }
            if (args[0] == "compose")
            {
                if (args.Contains("ls")) return Result(0, _removed ? "" : project);
                if (args.Contains("down"))
                {
                    DownCalls++;
                    Events.Add("down");
                    if (FailDown) return Result(1, "");
                    _removed = true;
                    return Result(0, "");
                }
                if (args.Contains("ps"))
                {
                    var fmt = args.SkipWhile(a => a != "--format").Skip(1).FirstOrDefault() ?? "";
                    if (fmt.Contains("{{.ID}}|{{.State}}", StringComparison.Ordinal))
                        return Result(0, Running > 0 ? "orders-1|running" : "orders-1|exited");
                    if (fmt.Contains("{{.Service}}", StringComparison.Ordinal))
                        return Result(0, Running > 0 ? "orders|orders-1|running" : "orders|orders-1|exited");
                    return Result(0, "");
                }
                if (args.Contains("start")) { Events.Add("start"); return Result(0, ""); }
                if (args.Contains("stop")) { Events.Add("stop"); return Result(0, ""); }
                return Result(0, "");
            }
            if (args[0] == "ps")
            {
                if (args.Contains("-aq"))
                {
                    if (_removed) return Result(0, "");
                    if (FailDown) return Result(0, "cid-1");
                    return Result(0, "");
                }
                if (args.Contains("--format"))
                {
                    var fmt = args.SkipWhile(a => a != "--format").Skip(1).FirstOrDefault() ?? "";
                    if (fmt.Contains("com.docker.compose.project", StringComparison.Ordinal))
                        return Result(0, _removed ? "" : project);
                }
                return Result(0, "");
            }
            if (args[0] == "rm" && args.Contains("-f"))
            {
                RmCalls++;
                Events.Add("rm");
                _removed = true;
                return Result(0, "");
            }
            if (args[0] == "network" && args.Contains("rm")) return Result(0, "");
            if (args[0] == "volume" && args.Contains("ls")) return Result(0, "");
            return Result(0, "");
        }

        public Task<DockerCommandResult> RunWithInputAsync(IReadOnlyList<string> args, string directory, int timeout, string input, CancellationToken ct) =>
            Result(0, "");

        private static Task<DockerCommandResult> Result(int exit, string output) =>
            Task.FromResult(new DockerCommandResult(exit, output, ""));
    }
}
