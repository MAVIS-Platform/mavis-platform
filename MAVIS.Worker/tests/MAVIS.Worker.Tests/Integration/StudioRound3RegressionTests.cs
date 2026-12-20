using System.Reflection;
using MAVIS.Runner;

namespace MAVIS.Worker.Tests.Integration;

/// <summary>Round 3 regression tests written before the C03/C04/C06 fixes (plus C02 timestamp test).</summary>
public sealed class StudioRound3RegressionTests : IDisposable
{
    private readonly string _root = Path.Combine(Path.GetTempPath(), "mavis-round3-" + Guid.NewGuid().ToString("N"));
    private const string SessionId = "s1";
    private const string Project = "mavisrun-0123456789abcdef0123456789abcdef";
    private static readonly string FullId = new string('a', 64);
    private static readonly string ShortId = FullId[..12];

    [Fact]
    public async Task C03_PausedRawInspect_IsNormalizedAsPausedNotRunning()
    {
        var actionId = Guid.NewGuid().ToString("N");
        var startedAt = DateTimeOffset.UtcNow.AddSeconds(-10);
        var entry = CreateEntry(actionId, "PAUSE", new StudioActionBeforeState(1, 1, 0, [FullId], [], [FullId], null, false));
        var docker = new RawDocker
        {
            Ps = FullId + "|paused",
            Inspect = Raw(FullId, "paused", running: true, paused: true, exitCode: 0, oom: false, health: "healthy",
                startedAt: startedAt, finishedAt: null, project: Project, service: "orders")
        };

        var observed = await StudioActionRecovery.InspectAsync(docker, _root, Project, "orders", CancellationToken.None);
        var verdict = StudioActionRecovery.Evaluate(entry, observed);

        Assert.Equal(0, observed.Running);
        Assert.Equal(1, observed.Paused);
        Assert.DoesNotContain(FullId, observed.RunningIds);
        Assert.Contains(FullId, observed.PausedIds!);
        Assert.True(verdict.Proven, verdict.Reason);
    }

    [Fact]
    public async Task C03_RestartingContainer_IsNotCountedAsRunningOrPaused()
    {
        var docker = new RawDocker
        {
            Ps = FullId + "|restarting",
            Inspect = Raw(FullId, "restarting", running: true, paused: false, exitCode: 0, oom: false, health: "starting",
                startedAt: DateTimeOffset.UtcNow.AddMinutes(-1), finishedAt: null)
        };

        var observed = await StudioActionRecovery.InspectAsync(docker, _root, Project, "orders", CancellationToken.None);

        Assert.Equal(0, observed.Running);
        Assert.Equal(0, observed.Paused);
        Assert.Empty(observed.RunningIds);
        Assert.False(observed.Containers!.Single().Running);
        Assert.Equal("restarting", observed.Containers!.Single().Status);
    }

    [Fact]
    public async Task C03_UnhealthyExitedAndDead_AreNotRecoveredAsRunning()
    {
        var docker = new RawDocker
        {
            Ps = FullId + "|running",
            Inspect = Raw(FullId, "running", running: true, paused: false, exitCode: 0, oom: false, health: "unhealthy",
                startedAt: DateTimeOffset.UtcNow.AddMinutes(-1), finishedAt: null)
        };
        var observed = await StudioActionRecovery.InspectAsync(docker, _root, Project, "orders", CancellationToken.None);
        Assert.Equal(1, observed.Running);
        Assert.Equal("unhealthy", observed.Containers!.Single().Health);

        var deadDocker = new RawDocker
        {
            Ps = FullId + "|dead",
            Inspect = Raw(FullId, "dead", running: false, paused: false, exitCode: 1, oom: false, health: null,
                startedAt: DateTimeOffset.UtcNow.AddMinutes(-1), finishedAt: DateTimeOffset.UtcNow)
        };
        var dead = await StudioActionRecovery.InspectAsync(deadDocker, _root, Project, "orders", CancellationToken.None);
        Assert.Equal(0, dead.Running);
        Assert.Equal("dead", dead.Containers!.Single().Status);
    }

    [Fact]
    public async Task C04_ShortPsIdAndFullInspectId_AreNormalizedUniquely()
    {
        var actionId = Guid.NewGuid().ToString("N");
        var entry = CreateEntry(actionId, "STOP", new StudioActionBeforeState(1, 1, 0, [ShortId], [], [ShortId], null, false), shortBefore: true);
        var docker = new RawDocker
        {
            Ps = ShortId + "|exited",
            Inspect = Raw(FullId, "exited", running: false, paused: false, exitCode: 0, oom: false, health: null,
                startedAt: entry.StartedAt!.Value.AddMinutes(-1), finishedAt: entry.StartedAt!.Value.AddSeconds(1))
        };

        var observed = await StudioActionRecovery.InspectAsync(docker, _root, Project, "orders", CancellationToken.None);
        var verdict = StudioActionRecovery.Evaluate(entry, observed);

        Assert.Equal(FullId, observed.Containers!.Single().Id);
        Assert.Empty(observed.RunningIds);
        Assert.Contains(FullId, observed.AllIds!);
        Assert.True(verdict.Proven, verdict.Reason);
    }

    [Fact]
    public async Task C04_AmbiguousShortPrefix_IsRejected()
    {
        var first = new string('a', 12) + new string('1', 52);
        var second = new string('a', 12) + new string('2', 52);
        var docker = new RawDocker
        {
            Ps = new string('a', 12) + "|running",
            Inspect = Raw(first, "running", running: true, paused: false, exitCode: 0, oom: false, health: "healthy",
                    startedAt: DateTimeOffset.UtcNow.AddMinutes(-1), finishedAt: null)
                + "\n" + Raw(second, "running", running: true, paused: false, exitCode: 0, oom: false, health: "healthy",
                    startedAt: DateTimeOffset.UtcNow.AddMinutes(-1), finishedAt: null)
        };

        var failure = await Assert.ThrowsAsync<RuntimeStageException>(
            () => StudioActionRecovery.InspectAsync(docker, _root, Project, "orders", CancellationToken.None));

        Assert.Equal("RECOVERY_INSPECT_AMBIGUOUS_ID", failure.Code);
    }

    [Fact]
    public async Task C04_ProjectOrServiceLabelMismatch_IsRejected()
    {
        var docker = new RawDocker
        {
            Ps = FullId + "|running",
            Inspect = Raw(FullId, "running", running: true, paused: false, exitCode: 0, oom: false, health: "healthy",
                startedAt: DateTimeOffset.UtcNow.AddMinutes(-1), finishedAt: null, project: "mavisrun-ffffffffffffffffffffffffffffffff", service: "orders")
        };

        var failure = await Assert.ThrowsAsync<RuntimeStageException>(
            () => StudioActionRecovery.InspectAsync(docker, _root, Project, "orders", CancellationToken.None));
        Assert.Equal("RECOVERY_INSPECT_SCOPE_MISMATCH", failure.Code);

        docker.Inspect = Raw(FullId, "running", running: true, paused: false, exitCode: 0, oom: false, health: "healthy",
            startedAt: DateTimeOffset.UtcNow.AddMinutes(-1), finishedAt: null, project: Project, service: "payment");
        failure = await Assert.ThrowsAsync<RuntimeStageException>(
            () => StudioActionRecovery.InspectAsync(docker, _root, Project, "orders", CancellationToken.None));
        Assert.Equal("RECOVERY_INSPECT_SCOPE_MISMATCH", failure.Code);
    }

    [Fact]
    public void C02_IsJournalActive_UsesLatestValidTimestamp_CompletedAtNewerThanHeartbeat()
    {
        var now = DateTimeOffset.UtcNow;
        var actionId = Guid.NewGuid().ToString("N");
        var entry = CreateEntry(actionId, "START", new StudioActionBeforeState(1, 0, 0, [], [], [FullId], null, false));
        var updated = entry with
        {
            LastHeartbeatAt = now.AddMinutes(-10),
            StartedAt = now.AddMinutes(-12),
            DispatchedAt = now.AddMinutes(-13),
            RequestedAt = now.AddMinutes(-14),
            CompletedAt = now.AddSeconds(-5)
        };

        Assert.True(StudioActionRecovery.IsJournalActive(updated, now));
    }

    [Fact]
    public void C02_IsJournalActive_UsesAckActivityTimestampAsLatestEvidence()
    {
        var now = DateTimeOffset.UtcNow;
        var actionId = Guid.NewGuid().ToString("N");
        var entry = CreateEntry(actionId, "START", new StudioActionBeforeState(1, 0, 0, [], [], [FullId], null, false));
        var updated = entry with
        {
            LastHeartbeatAt = now.AddMinutes(-10),
            CompletedAt = now.AddMinutes(-9),
            StartedAt = now.AddMinutes(-12),
            DispatchedAt = now.AddMinutes(-13),
            RequestedAt = now.AddMinutes(-14),
            AckActivityAt = now.AddSeconds(-5)
        };

        Assert.True(StudioActionRecovery.IsJournalActive(updated, now));
    }

    [Fact]
    public void C06_JournalLockInfrastructureIsBoundedStripes_NotUnboundedPerPathDictionary()
    {
        var type = typeof(StudioActionJournal);
        Assert.Null(type.GetField("Gates", BindingFlags.NonPublic | BindingFlags.Static));
        var stripes = type.GetField("LockStripes", BindingFlags.NonPublic | BindingFlags.Static)?.GetValue(null);
        Assert.NotNull(stripes);
        Assert.IsAssignableFrom<Array>(stripes);
        var length = ((Array)stripes!).Length;
        Assert.InRange(length, 64, 1024);
    }

    private StudioActionJournalEntry CreateEntry(string actionId, string action, StudioActionBeforeState before, bool shortBefore = false)
    {
        Directory.CreateDirectory(Path.Combine(_root, Project));
        var item = new RuntimeInfrastructureActionDefinition(action, "orders");
        var requested = DateTimeOffset.UtcNow.AddSeconds(-20);
        StudioActionJournal.CreateExecuting(_root, SessionId, Project, actionId, item, requested, requested.AddMilliseconds(5), before);
        return StudioActionJournal.TryRead(_root, SessionId, Project, actionId)!;
    }

    private static string Raw(string id, string status, bool running, bool paused, int exitCode, bool oom, string? health,
        DateTimeOffset startedAt, DateTimeOffset? finishedAt, string project = Project, string service = "orders")
    {
        var healthText = health ?? "";
        var finished = finishedAt is null ? "0001-01-01T00:00:00Z" : finishedAt.Value.ToString("O");
        return string.Join("|", id, "/" + service + "-1", status, running ? "true" : "false", paused ? "true" : "false",
            exitCode, oom ? "true" : "false", healthText, startedAt.ToString("O"), finished, "0",
            "sha256:" + new string('b', 64), service + ":test", project, service);
    }

    private sealed class RawDocker : IDockerCommands
    {
        public string Ps { get; set; } = "";
        public string Inspect { get; set; } = "";

        public Task<DockerCommandResult> RunAsync(IReadOnlyList<string> args, string directory, int timeout, CancellationToken ct)
        {
            if (args.Count > 0 && args[0] == "compose" && args.Contains("ps"))
                return Task.FromResult(new DockerCommandResult(0, Ps, ""));
            if (args.Count > 0 && args[0] == "inspect")
                return Task.FromResult(new DockerCommandResult(0, Inspect, ""));
            return Task.FromResult(new DockerCommandResult(0, "", ""));
        }

        public Task<DockerCommandResult> RunWithInputAsync(IReadOnlyList<string> args, string directory, int timeout, string input, CancellationToken ct) =>
            Task.FromResult(new DockerCommandResult(0, "", ""));
    }

    public void Dispose()
    {
        try { if (Directory.Exists(_root)) Directory.Delete(_root, true); } catch { }
    }
}
