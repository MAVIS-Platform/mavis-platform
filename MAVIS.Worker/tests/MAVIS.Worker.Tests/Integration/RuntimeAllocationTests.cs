using System.Text.Json;
using MAVIS.Runner;

namespace MAVIS.Worker.Tests.Integration;

public sealed class RuntimeAllocationTests : IDisposable
{
    private readonly string root = Path.Combine(Path.GetTempPath(), "mavis-allocation-" + Guid.NewGuid().ToString("N"));
    private const string Project = "mavisrun-0123456789abcdef0123456789abcdef";

    private sealed class NoEngine : IDockerCommands
    {
        public int Calls;
        public Task<DockerCommandResult> RunAsync(IReadOnlyList<string> args, string directory, int timeout, CancellationToken ct)
        {
            Calls++;
            // Fail before any Docker resources can be allocated; exercise real reservation and cleanup.
            return Task.FromResult(new DockerCommandResult(1, ""));
        }
    }

    private sealed class ZeroDocker : IDockerCommands
    {
        public int Calls;
        public Task<DockerCommandResult> RunAsync(IReadOnlyList<string> args, string directory, int timeout, CancellationToken ct)
        {
            Calls++;
            return Task.FromResult(new DockerCommandResult(0, ""));
        }
    }

    private static void ReleaseProcessLease(DockerComposeSession backend)
    {
        var field = typeof(DockerComposeSession).GetField("_lease",
            System.Reflection.BindingFlags.NonPublic | System.Reflection.BindingFlags.Instance)!;
        (field.GetValue(backend) as FileStream)?.Dispose();
        field.SetValue(backend, null);
    }

    private static RuntimeRunDefinition Definition(string? project = Project)
    {
        var digest = new string('a', 64);
        return new("s", "m", "snapshot", "profile", $"services:\n  app:\n    image: app@sha256:{digest}",
            new("collector@sha256:" + digest, "mavis-agents-v1",
                new Dictionary<string, RuntimeServiceProfile> { ["app"] = new("java", 8080) },
                ApprovedForLocalPoc: true, ScenarioRunnerImage: "sha256:" + digest),
            new("s", [new("health", "app", "GET", "/health", 200)]),
            new Dictionary<string, string>(), "config", "scenario", project);
    }

    [Fact]
    public async Task SuppliedIdControlsDirectoryAndReceiptAndCannotBeReusedAfterCleanup()
    {
        var docker = new NoEngine();
        var backend = new DockerComposeSession(Definition(), root, "receivers: {}", docker);
        Assert.Equal(Project, backend.ResourceProject);
        try
        {
            await Assert.ThrowsAsync<InvalidOperationException>(() => backend.PrepareAndStartAsync(default));
            Assert.True(backend.AllocationReserved);
            Assert.True(File.Exists(Path.Combine(root, Project, "compose.yaml")));
        }
        finally { Assert.True(await backend.CleanupAsync(default)); }
        Assert.False(Directory.Exists(Path.Combine(root, Project)));

        var reservation = Path.Combine(root, ".allocation-" + Project + ".json");
        using var json = JsonDocument.Parse(File.ReadAllText(reservation));
        Assert.Equal(Project, json.RootElement.GetProperty("resourceProject").GetString());
        var retryDocker = new NoEngine();
        var retry = new DockerComposeSession(Definition(), root, "receivers: {}", retryDocker);
        try
        {
            await Assert.ThrowsAsync<IOException>(() => retry.PrepareAndStartAsync(default));
            Assert.False(retry.AllocationReserved);
        }
        finally { Assert.True(await retry.CleanupAsync(default)); }
        Assert.Equal(0, retryDocker.Calls);

        var receipt = "{\"resourceProject\":\"" + Project + "\"}";
        var saved = RuntimeReceiptStore.Save(root, backend.ResourceProject, receipt);
        Assert.Equal(Path.Combine(root, "receipts", Project + ".json"), saved);
    }

    [Theory]
    [InlineData("directory")]
    [InlineData("receipt")]
    [InlineData("ack")]
    [InlineData("file")]
    public async Task ExistingAllocationIsRejectedWithoutTouchingItsState(string kind)
    {
        Directory.CreateDirectory(root);
        string sentinel;
        if (kind == "directory")
        {
            Directory.CreateDirectory(Path.Combine(root, Project));
            sentinel = Path.Combine(root, Project, "owner.txt");
        }
        else if (kind == "file") sentinel = Path.Combine(root, Project);
        else
        {
            Directory.CreateDirectory(Path.Combine(root, "receipts"));
            sentinel = Path.Combine(root, "receipts", Project + (kind == "ack" ? ".ack.json" : ".json"));
        }
        File.WriteAllText(sentinel, "existing-owner");
        var docker = new NoEngine();
        var backend = new DockerComposeSession(Definition(), root, "receivers: {}", docker);
        var result = await RuntimeSessionLifecycle.RunAsync(backend, 5);
        Assert.Equal("Failed", result.ExecutionStatus);
        Assert.False(backend.AllocationReserved);
        Assert.Equal("existing-owner", File.ReadAllText(sentinel));
        Assert.Equal(0, docker.Calls);
        Assert.False(File.Exists(Path.Combine(root, ".allocation-" + Project + ".json")));
    }

    [Fact]
    public async Task AllocatorLeaseContentionDoesNotTouchTheActiveOwner()
    {
        Directory.CreateDirectory(root);
        Directory.CreateDirectory(Path.Combine(root, Project));
        var sentinel = Path.Combine(root, Project, "owner.txt");
        File.WriteAllText(sentinel, "active");
        using var lease = new FileStream(Path.Combine(root, "runner-" + Project + ".lock"), FileMode.CreateNew, FileAccess.ReadWrite, FileShare.None);
        var docker = new NoEngine();
        var backend = new DockerComposeSession(Definition(), root, "receivers: {}", docker);
        await RuntimeSessionLifecycle.RunAsync(backend, 5);
        Assert.False(backend.AllocationReserved);
        Assert.Equal("active", File.ReadAllText(sentinel));
        Assert.Equal(0, docker.Calls);
    }

    [Theory]
    [InlineData("")]
    [InlineData("../other")]
    [InlineData("mavisrun-0123456789ABCDEF0123456789abcdef")]
    [InlineData("mavisrun-0123456789abcdef0123456789abcdeg")]
    public void InvalidManagedIdsFailBeforeCreatingState(string project)
    {
        Assert.Throws<ArgumentException>(() => new DockerComposeSession(Definition(project), root, "", new NoEngine()));
        Assert.False(Directory.Exists(root));
    }

    [Fact]
    public void DefinitionWithoutIdKeepsGeneratedOperatorIdentity()
    {
        var definition = Definition(null);
        var serialized = JsonSerializer.Serialize(definition);
        var restored = JsonSerializer.Deserialize<RuntimeRunDefinition>(serialized)!;
        var first = new DockerComposeSession(restored, root, "", new NoEngine());
        var second = new DockerComposeSession(restored, root, "", new NoEngine());
        Assert.Matches("^mavisrun-[0-9a-f]{32}$", first.ResourceProject);
        Assert.NotEqual(first.ResourceProject, second.ResourceProject);
    }

    [MAVIS.Worker.Tests.CSharp.LinuxOnlyFact]
    public async Task LinkedStateRootIsRejectedWithoutChangingTarget()
    {
        Directory.CreateDirectory(root);
        var target = Path.Combine(root, "target");
        Directory.CreateDirectory(target);
        var link = Path.Combine(root, "linked");
        Directory.CreateSymbolicLink(link, target);
        var docker = new NoEngine();
        var backend = new DockerComposeSession(Definition(), link, "receivers: {}", docker);
        await RuntimeSessionLifecycle.RunAsync(backend, 5);
        Assert.False(backend.AllocationReserved);
        Assert.Empty(Directory.GetFileSystemEntries(target));
        Assert.Equal(0, docker.Calls);
    }

    [Fact]
    public async Task FinalPatch_LocalStandaloneMarkerIsWrittenAfterReserveAndCrashRecoverSucceeds()
    {
        var docker = new NoEngine();
        var backend = new DockerComposeSession(Definition(), root, "receivers: {}", docker, standaloneLocalRun: true);
        var markerPath = Path.Combine(root, ".standalone-" + Project + ".json");
        try
        {
            Assert.False(File.Exists(markerPath));
            await Assert.ThrowsAsync<InvalidOperationException>(() => backend.PrepareAndStartAsync(default));
            Assert.True(backend.AllocationReserved);
            Assert.True(File.Exists(markerPath));
            var marker = RuntimeAllocation.ReadStandaloneLocalMarker(root, Project);
            Assert.True(marker.Exists);
            Assert.Null(marker.Error);
            Assert.Null(RunnerProgram.LegacyRecoverBlockReason(root, Project));
            Assert.True(File.Exists(Path.Combine(root, Project, "compose.yaml")));

            // Simulate process death: OS closes the project lease; no cleanup runs. Actual allocation -> crash -> recover.
            ReleaseProcessLease(backend);
            var recovery = new ZeroDocker();
            Assert.True(await SessionRecovery.RecoverAsync(root, Project, recovery,
                managedAuthorizationVerified: marker.Exists));
            Assert.False(Directory.Exists(Path.Combine(root, Project)));
            Assert.True(recovery.Calls > 0);
        }
        finally
        {
            ReleaseProcessLease(backend);
            if (Directory.Exists(root)) Directory.Delete(root, recursive: true);
        }
    }

    [Fact]
    public async Task FinalPatch_ManagedAllocationWithoutLocalFlagWritesNoMarkerAndLegacyRecoverIsRefused()
    {
        var backend = new DockerComposeSession(Definition(), root, "receivers: {}", new NoEngine());
        var markerPath = Path.Combine(root, ".standalone-" + Project + ".json");
        try
        {
            Assert.False(File.Exists(markerPath));
            await Assert.ThrowsAsync<InvalidOperationException>(() => backend.PrepareAndStartAsync(default));
            Assert.True(backend.AllocationReserved);
            Assert.False(File.Exists(markerPath));
            Assert.NotNull(RunnerProgram.LegacyRecoverBlockReason(root, Project));

            ReleaseProcessLease(backend);
            await Assert.ThrowsAsync<InvalidOperationException>(() =>
                SessionRecovery.RecoverAsync(root, Project, new ZeroDocker()));
            Assert.True(Directory.Exists(Path.Combine(root, Project)));
        }
        finally
        {
            ReleaseProcessLease(backend);
            if (Directory.Exists(root)) Directory.Delete(root, recursive: true);
        }
    }

    [Fact]
    public async Task FinalPatch_LocalStandaloneMarkerIsNotWrittenWhenReserveFails()
    {
        Directory.CreateDirectory(root);
        Directory.CreateDirectory(Path.Combine(root, Project));
        var markerPath = Path.Combine(root, ".standalone-" + Project + ".json");
        var backend = new DockerComposeSession(Definition(), root, "receivers: {}", new NoEngine(), standaloneLocalRun: true);
        try
        {
            await Assert.ThrowsAsync<IOException>(() => backend.PrepareAndStartAsync(default));
            Assert.False(backend.AllocationReserved);
            Assert.False(File.Exists(markerPath));
            Assert.False(RuntimeAllocation.ReadStandaloneLocalMarker(root, Project).Exists);
        }
        finally { await backend.CleanupAsync(default); }
    }

    [Fact]
    public async Task FinalPatch_MalformedLocalMarkerAfterActualAllocationIsRefused()
    {
        var backend = new DockerComposeSession(Definition(), root, "receivers: {}", new NoEngine(), standaloneLocalRun: true);
        var markerPath = Path.Combine(root, ".standalone-" + Project + ".json");
        try
        {
            await Assert.ThrowsAsync<InvalidOperationException>(() => backend.PrepareAndStartAsync(default));
            Assert.True(File.Exists(markerPath));
            File.WriteAllText(markerPath, "{not-json");
            var marker = RuntimeAllocation.ReadStandaloneLocalMarker(root, Project);
            Assert.True(marker.Exists);
            Assert.NotNull(marker.Error);
            Assert.NotNull(RunnerProgram.LegacyRecoverBlockReason(root, Project));
        }
        finally
        {
            ReleaseProcessLease(backend);
            if (Directory.Exists(root)) Directory.Delete(root, recursive: true);
        }
    }

    public void Dispose() { if (Directory.Exists(root)) Directory.Delete(root, recursive: true); }
}
