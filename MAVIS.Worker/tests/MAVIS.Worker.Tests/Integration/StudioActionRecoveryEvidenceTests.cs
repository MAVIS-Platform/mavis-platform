using MAVIS.Runner;

namespace MAVIS.Worker.Tests.Integration;

/// <summary>B03 — recovery confirms only with container identity/state/exit/OOM/timestamp/health evidence.</summary>
public sealed class StudioActionRecoveryEvidenceTests : IDisposable
{
    private readonly string _root = Path.Combine(Path.GetTempPath(), "mavis-recovery-evidence-" + Guid.NewGuid().ToString("N"));
    private const string SessionId = "s1";
    private const string Project = "mavisrun-0123456789abcdef0123456789abcdef";

    [Fact]
    public void B03_1_OomBeforeStop_IsNotReconstructedAsConfirmed()
    {
        var entry = CreateEntry("STOP", before: RunningBefore());
        var current = State(0, [], [], ["orders-1"],
            Container("orders-1", "exited", running: false, exitCode: 137, oomKilled: true, health: null, finishedAt: entry.StartedAt!.Value.AddSeconds(1)));

        var verdict = StudioActionRecovery.Evaluate(entry, current);

        Assert.False(verdict.Proven);
        Assert.Null(verdict.Result);
        Assert.Equal("STOP_CONTAINER_OOM_KILLED", verdict.Reason);
    }

    [Fact]
    public void B03_1_CleanExitedStopWithPostActionTimestamp_IsConfirmed()
    {
        var entry = CreateEntry("STOP", before: RunningBefore());
        var current = State(0, [], [], ["orders-1"],
            Container("orders-1", "exited", running: false, exitCode: 0, oomKilled: false, health: null, finishedAt: entry.StartedAt!.Value.AddSeconds(1)));

        var verdict = StudioActionRecovery.Evaluate(entry, current);

        Assert.True(verdict.Proven);
        Assert.Equal("POSTCONDITION_AND_EVIDENCE_VERIFIED", verdict.Reason);
    }

    [Fact]
    public void B03_1_CrashExitBeforeStopAction_IsNotConfirmed()
    {
        var entry = CreateEntry("STOP", before: RunningBefore());
        var current = State(0, [], [], ["orders-1"],
            Container("orders-1", "exited", running: false, exitCode: 1, oomKilled: false, health: null, finishedAt: entry.StartedAt!.Value.AddSeconds(-30)));

        var verdict = StudioActionRecovery.Evaluate(entry, current);

        Assert.False(verdict.Proven);
        Assert.Equal("STOP_CONTAINER_EXITED_ABNORMALLY", verdict.Reason);
    }

    [Fact]
    public void B03_2_ScaleUnhealthyNewReplica_IsNotConfirmed()
    {
        var entry = CreateEntry("SCALE", replicas: 2, before: RunningBefore());
        var oldHealthy = Container("orders-1", "running", running: true, exitCode: 0, oomKilled: false, health: "healthy",
            startedAt: entry.StartedAt!.Value.AddMinutes(-5));
        var newUnhealthy = Container("orders-2", "running", running: true, exitCode: 0, oomKilled: false, health: "unhealthy",
            startedAt: entry.StartedAt!.Value.AddSeconds(1));
        var current = State(2, ["orders-1", "orders-2"], [], ["orders-1", "orders-2"], oldHealthy, newUnhealthy);

        var verdict = StudioActionRecovery.Evaluate(entry, current);

        Assert.False(verdict.Proven);
        Assert.Null(verdict.Result);
        Assert.Equal("CONTAINER_UNHEALTHY", verdict.Reason);
    }

    [Fact]
    public void B03_2_ScaleHealthyNewReplica_IsConfirmed()
    {
        var entry = CreateEntry("SCALE", replicas: 2, before: RunningBefore());
        var oldHealthy = Container("orders-1", "running", running: true, exitCode: 0, oomKilled: false, health: "healthy",
            startedAt: entry.StartedAt!.Value.AddMinutes(-5));
        var newHealthy = Container("orders-2", "running", running: true, exitCode: 0, oomKilled: false, health: "healthy",
            startedAt: entry.StartedAt!.Value.AddSeconds(1));
        var current = State(2, ["orders-1", "orders-2"], [], ["orders-1", "orders-2"], oldHealthy, newHealthy);

        var verdict = StudioActionRecovery.Evaluate(entry, current);

        Assert.True(verdict.Proven);
    }

    [Fact]
    public void B03_3_ResumeWrongContainerIdentity_IsNotConfirmed()
    {
        var before = new StudioActionBeforeState(1, 0, 1, [], ["orders-1"], ["orders-1"], null, false);
        var entry = CreateEntry("RESUME", before: before);
        var wrongContainer = Container("orders-new", "running", running: true, exitCode: 0, oomKilled: false, health: "healthy",
            startedAt: entry.StartedAt!.Value.AddMinutes(-5));
        var current = State(1, ["orders-new"], [], ["orders-new"], wrongContainer);

        var verdict = StudioActionRecovery.Evaluate(entry, current);

        Assert.False(verdict.Proven);
        Assert.Null(verdict.Result);
        Assert.Equal("CONTAINER_IDENTITY_MISMATCH", verdict.Reason);
    }

    [Fact]
    public void B03_3_ResumeOriginalContainerIdentity_IsConfirmed()
    {
        var before = new StudioActionBeforeState(1, 0, 1, [], ["orders-1"], ["orders-1"], null, false);
        var entry = CreateEntry("RESUME", before: before);
        var resumed = Container("orders-1", "running", running: true, exitCode: 0, oomKilled: false, health: "healthy",
            startedAt: entry.StartedAt!.Value.AddMinutes(-5));
        var current = State(1, ["orders-1"], [], ["orders-1"], resumed);

        var verdict = StudioActionRecovery.Evaluate(entry, current);

        Assert.True(verdict.Proven);
    }

    [Fact]
    public void B03_MissingEvidenceNeverConfirms()
    {
        var entry = CreateEntry("STOP", before: RunningBefore());
        var current = new StudioActionBeforeState(0, 0, 0, [], [], [], null, null);
        var verdict = StudioActionRecovery.Evaluate(entry, current);
        Assert.False(verdict.Proven);
        Assert.Equal("CONTAINER_EVIDENCE_INCOMPLETE", verdict.Reason);
    }

    private StudioActionBeforeState RunningBefore() =>
        new(1, 1, 0, ["orders-1"], [], ["orders-1"], null, false);

    private StudioActionJournalEntry CreateEntry(string action, int? replicas = null, StudioActionBeforeState? before = null)
    {
        var actionId = Guid.NewGuid().ToString("N");
        var item = new RuntimeInfrastructureActionDefinition(action, "orders", replicas);
        var requested = DateTimeOffset.UtcNow.AddSeconds(-5);
        Directory.CreateDirectory(Path.Combine(_root, Project));
        StudioActionJournal.CreateExecuting(_root, SessionId, Project, actionId, item, requested, requested.AddMilliseconds(5),
            before ?? RunningBefore());
        return StudioActionJournal.TryRead(_root, SessionId, Project, actionId)!;
    }

    private static StudioActionBeforeState State(int running, string[] runningIds, string[] pausedIds, string[] allIds,
        params StudioContainerEvidence[] containers) =>
        new(containers.Length, running, pausedIds.Length, runningIds, pausedIds, allIds, containers, true);

    private static StudioContainerEvidence Container(string id, string status, bool running, int exitCode, bool oomKilled,
        string? health, DateTimeOffset startedAt = default, DateTimeOffset? finishedAt = null) =>
        new(id, "/" + id, status, running, false, exitCode, oomKilled, health,
            startedAt == default ? DateTimeOffset.UtcNow.AddMinutes(-5) : startedAt,
            finishedAt ?? (running ? null : startedAt == default ? DateTimeOffset.UtcNow : startedAt), 0,
            new string('a', 64), "orders:test");

    public void Dispose()
    {
        try { if (Directory.Exists(_root)) Directory.Delete(_root, true); } catch { }
    }
}
