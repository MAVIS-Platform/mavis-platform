using System.Net;
using System.Text;
using System.Text.Json;
using MAVIS.Runner;

namespace MAVIS.Worker.Tests.Integration;

public sealed class ManagedRecoveryTests
{
    private sealed class Docker : IDockerCommands
    {
        public int Calls;
        public Func<Task>? OnCall;
        public async Task<DockerCommandResult> RunAsync(IReadOnlyList<string> args,string directory,int timeout,CancellationToken ct)
        { Calls++; if(OnCall is not null) await OnCall(); return new DockerCommandResult(0,""); }
    }
    private sealed class Java : HttpMessageHandler
    {
        public bool Reject=true;
        public bool Authorize=true;
        public int AuthStatus=200;
        public Func<int,bool>? AuthorizeDecision;
        public int CleanupAuthCalls;
        protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request,CancellationToken ct)
        {
            var path=request.RequestUri!.AbsolutePath;
            if(path.EndsWith("/studio/cleanup-authorization",StringComparison.Ordinal))
            {
                CleanupAuthCalls++;
                if(AuthStatus!=200) return new((HttpStatusCode)AuthStatus);
                var sent=await request.Content!.ReadAsStringAsync(ct);
                using var sentDoc=JsonDocument.Parse(sent);
                var sid=sentDoc.RootElement.GetProperty("sessionId").GetString();
                var rp=sentDoc.RootElement.GetProperty("resourceProject").GetString();
                var allowed=AuthorizeDecision?.Invoke(CleanupAuthCalls) ?? Authorize;
                var auth=JsonSerializer.Serialize(new { data=new { sessionId=sid,resourceProject=rp,authorized=allowed,
                    reason=allowed?"TEST_AUTHORIZED":"OTHER_OWNER_LEASE_ACTIVE" } },RuntimeLifecycleJournal.Json);
                return new(HttpStatusCode.OK){Content=new StringContent(auth,Encoding.UTF8,"application/json")};
            }
            Assert.EndsWith("/recovery-result",path);
            if(Reject) return new(HttpStatusCode.Conflict);
            var text=await request.Content!.ReadAsStringAsync(ct);
            var result=JsonSerializer.Deserialize<RuntimeRecoveryResult>(text,RuntimeLifecycleJournal.Json)!;
            var body=JsonSerializer.Serialize(new { data=new { result.SessionId,result.ResourceProject,result.RecoveryId,
                recoveryDigest=ReceiptCanonicalJson.Digest(text),persistenceStatus="ALREADY_COMMITTED" } },RuntimeLifecycleJournal.Json);
            return new(HttpStatusCode.OK){Content=new StringContent(body,Encoding.UTF8,"application/json")};
        }
    }
    [Fact]
    public async Task CleanupResultSurvivesHttpFailureAndResendsWithoutRepeatingDocker()
    {
        var root=Path.Combine(Path.GetTempPath(),"mavis-managed-recovery-"+Guid.NewGuid().ToString("N"));
        var project="mavisrun-"+Guid.NewGuid().ToString("N");
        Directory.CreateDirectory(Path.Combine(root,project));
        File.WriteAllText(Path.Combine(root,project,"compose.yaml"),"services: {}");
        File.WriteAllText(Path.Combine(root,project,"override.json"),"{}");
        File.WriteAllText(Path.Combine(root,".allocation-"+project+".json"),JsonSerializer.Serialize(new {
            resourceProject=project,SessionId="s",ModelVersionId="m",SourceSnapshotId="source",ProfileVersionId="p",RunConfigurationVersionId="c",ScenarioVersionId="v" }));
        var docker=new Docker();var handler=new Java();
        using var java=new JavaRuntimeClient(new Uri("http://127.0.0.1"),"test-key",handler);
        try
        {
            await Assert.ThrowsAsync<InvalidOperationException>(()=>ManagedRecovery.RecoverAsync(java,docker,root,project,default));
            Assert.False(Directory.Exists(Path.Combine(root,project)));
            Assert.True(File.Exists(Path.Combine(root,".recovery-"+project+".json")));
            var calls=docker.Calls;handler.Reject=false;
            Assert.True(File.Exists(await ManagedRecovery.RecoverAsync(java,docker,root,project,default)));
            Assert.Equal(calls,docker.Calls);
        }
        finally { Directory.Delete(root,true); }
    }
    [Fact]
    public async Task D01_ActiveOwnerBlocksManagedRecoveryBeforeAnyDockerOrRecoveryConfirmation()
    {
        var (root, project) = CreateFixture();
        var docker = new Docker();
        var handler = new Java { Reject = false, Authorize = false };
        using var java = new JavaRuntimeClient(new Uri("http://127.0.0.1"), "test-key", handler);
        try
        {
            await Assert.ThrowsAsync<InvalidOperationException>(() => ManagedRecovery.RecoverAsync(java, docker, root, project, default));
            Assert.Equal(0, docker.Calls);
            Assert.True(handler.CleanupAuthCalls >= 1);
            Assert.False(File.Exists(Path.Combine(root, ".recovery-" + project + ".json")));
            Assert.False(File.Exists(Path.Combine(root, ".recovery-" + project + ".ack.json")));
            Assert.True(Directory.Exists(Path.Combine(root, project)));
        }
        finally { Directory.Delete(root, true); }
    }

    [Fact]
    public async Task D01_BackendUnavailableBlocksManagedRecoveryAndLeavesNoConfirmedResult()
    {
        var (root, project) = CreateFixture();
        var docker = new Docker();
        var handler = new Java { Reject = false, AuthStatus = 503 };
        using var java = new JavaRuntimeClient(new Uri("http://127.0.0.1"), "test-key", handler);
        try
        {
            await Assert.ThrowsAsync<InvalidOperationException>(() => ManagedRecovery.RecoverAsync(java, docker, root, project, default));
            Assert.Equal(0, docker.Calls);
            Assert.True(handler.CleanupAuthCalls >= 1);
            Assert.False(File.Exists(Path.Combine(root, ".recovery-" + project + ".json")));
            Assert.False(File.Exists(Path.Combine(root, ".recovery-" + project + ".ack.json")));
            Assert.True(Directory.Exists(Path.Combine(root, project)));
        }
        finally { Directory.Delete(root, true); }
    }

    [Fact]
    public async Task D01_AuthorizedCleanupRunsUnderProjectLockAndConfirmsRecovery()
    {
        var (root, project) = CreateFixture();
        var lockPath = Path.Combine(root, "runner-" + project + ".lock");
        var lockHeldEveryCall = true;
        var docker = new Docker
        {
            OnCall = () =>
            {
                try
                {
                    using var probe = new FileStream(lockPath, FileMode.OpenOrCreate, FileAccess.ReadWrite, FileShare.None);
                    lockHeldEveryCall = false;
                }
                catch (IOException) { /* expected: recovery holds the exclusive project lease */ }
                return Task.CompletedTask;
            }
        };
        var handler = new Java { Reject = false, Authorize = true };
        using var java = new JavaRuntimeClient(new Uri("http://127.0.0.1"), "test-key", handler);
        try
        {
            var ackPath = await ManagedRecovery.RecoverAsync(java, docker, root, project, default);
            Assert.True(File.Exists(ackPath));
            Assert.False(Directory.Exists(Path.Combine(root, project)));
            Assert.True(docker.Calls > 0);
            Assert.True(lockHeldEveryCall);
            Assert.True(handler.CleanupAuthCalls >= 3);
            using var after = new FileStream(lockPath, FileMode.OpenOrCreate, FileAccess.ReadWrite, FileShare.None);
        }
        finally { Directory.Delete(root, true); }
    }

    [Fact]
    public async Task D01_ConcurrentRecoveryAndActiveRunnerAreDeferredUntilLockReleased()
    {
        var (root, project) = CreateFixture();
        var lockPath = Path.Combine(root, "runner-" + project + ".lock");
        var docker = new Docker();
        var handler = new Java { Reject = false, Authorize = true };
        using var java = new JavaRuntimeClient(new Uri("http://127.0.0.1"), "test-key", handler);
        try
        {
            using (var activeRunner = new FileStream(lockPath, FileMode.OpenOrCreate, FileAccess.ReadWrite, FileShare.None))
            {
                await Assert.ThrowsAsync<InvalidOperationException>(() => ManagedRecovery.RecoverAsync(java, docker, root, project, default));
                Assert.Equal(0, docker.Calls);
                Assert.Equal(0, handler.CleanupAuthCalls);
                Assert.False(File.Exists(Path.Combine(root, ".recovery-" + project + ".json")));
                Assert.True(Directory.Exists(Path.Combine(root, project)));
            }
            var ack = await ManagedRecovery.RecoverAsync(java, docker, root, project, default);
            Assert.True(File.Exists(ack));
            Assert.False(Directory.Exists(Path.Combine(root, project)));
        }
        finally { Directory.Delete(root, true); }
    }

    [Fact]
    public async Task D04_ManagedRecoveryRechecksOwnershipAfterReconcile()
    {
        var (root, project) = CreateFixture();
        var docker = new Docker();
        var handler = new Java { Reject = false, Authorize = true, AuthorizeDecision = call => call == 1 };
        using var java = new JavaRuntimeClient(new Uri("http://127.0.0.1"), "test-key", handler);
        try
        {
            await Assert.ThrowsAsync<InvalidOperationException>(() => ManagedRecovery.RecoverAsync(java, docker, root, project, default));
            Assert.Equal(0, docker.Calls);
            Assert.True(handler.CleanupAuthCalls >= 2);
            Assert.False(File.Exists(Path.Combine(root, ".recovery-" + project + ".json")));
            Assert.True(Directory.Exists(Path.Combine(root, project)));
        }
        finally { Directory.Delete(root, true); }
    }

    [Fact]
    public async Task D04_ManagedRecoveryRechecksOwnershipImmediatelyBeforeTeardown()
    {
        var (root, project) = CreateFixture();
        var docker = new Docker();
        var handler = new Java { Reject = false, Authorize = true, AuthorizeDecision = call => call <= 2 };
        using var java = new JavaRuntimeClient(new Uri("http://127.0.0.1"), "test-key", handler);
        try
        {
            await Assert.ThrowsAsync<InvalidOperationException>(() => ManagedRecovery.RecoverAsync(java, docker, root, project, default));
            Assert.Equal(0, docker.Calls);
            Assert.True(handler.CleanupAuthCalls >= 3);
            Assert.False(File.Exists(Path.Combine(root, ".recovery-" + project + ".json")));
            Assert.True(Directory.Exists(Path.Combine(root, project)));
        }
        finally { Directory.Delete(root, true); }
    }

    [Fact]
    public async Task D01_PersistedResultWithDirectoryStillPresent_DoesNotConfirmUntilCleanupActuallyCompletes()
    {
        var (root, project) = CreateFixture();
        var resultPath = Path.Combine(root, ".recovery-" + project + ".json");
        var result = new RuntimeRecoveryResult("s", "m", "source", "p", "c", "v", project, Guid.NewGuid().ToString("N"),
            "Confirmed", DateTimeOffset.UtcNow.ToString("yyyy-MM-dd'T'HH:mm:ss.fff'Z'"));
        File.WriteAllText(resultPath, JsonSerializer.Serialize(result, RuntimeLifecycleJournal.Json));
        var docker = new Docker();
        var handler = new Java { Reject = false, Authorize = true };
        using var java = new JavaRuntimeClient(new Uri("http://127.0.0.1"), "test-key", handler);
        try
        {
            var ack = await ManagedRecovery.RecoverAsync(java, docker, root, project, default);
            Assert.True(File.Exists(ack));
            Assert.True(docker.Calls > 0);
            Assert.True(handler.CleanupAuthCalls >= 1);
            Assert.False(Directory.Exists(Path.Combine(root, project)));
        }
        finally { Directory.Delete(root, true); }
    }

    [Fact]
    public async Task D01_MissingOrCorruptManagedManifestIsNotProofOfNoOwner()
    {
        var (root, project) = CreateFixture();
        var manifest = Path.Combine(root, ".allocation-" + project + ".json");
        File.WriteAllText(manifest, "{not-json");
        var docker = new Docker();
        var handler = new Java { Reject = false, Authorize = true };
        using var java = new JavaRuntimeClient(new Uri("http://127.0.0.1"), "test-key", handler);
        try
        {
            await Assert.ThrowsAsync<InvalidOperationException>(() => ManagedRecovery.RecoverAsync(java, docker, root, project, default));
            Assert.Equal(0, docker.Calls);
            Assert.Equal(0, handler.CleanupAuthCalls);
            File.Delete(manifest);
            await Assert.ThrowsAsync<ArgumentException>(() => ManagedRecovery.RecoverAsync(java, docker, root, project, default));
            Assert.Equal(0, docker.Calls);
            Assert.Equal(0, handler.CleanupAuthCalls);
            Assert.True(Directory.Exists(Path.Combine(root, project)));
            Assert.False(File.Exists(Path.Combine(root, ".recovery-" + project + ".json")));
        }
        finally { Directory.Delete(root, true); }
    }

    [Fact]
    public async Task D01_DirectLegacySessionRecoveryCannotBypassManagedAuthorization()
    {
        var (root, project) = CreateFixture();
        var docker = new Docker();
        try
        {
            await Assert.ThrowsAsync<InvalidOperationException>(() => SessionRecovery.RecoverAsync(root, project, docker));
            Assert.Equal(0, docker.Calls);
            Assert.True(Directory.Exists(Path.Combine(root, project)));
        }
        finally { Directory.Delete(root, true); }
    }

    private static (string Root, string Project) CreateFixture()
    {
        var root = Path.Combine(Path.GetTempPath(), "mavis-managed-recovery-" + Guid.NewGuid().ToString("N"));
        var project = "mavisrun-" + Guid.NewGuid().ToString("N");
        Directory.CreateDirectory(Path.Combine(root, project));
        File.WriteAllText(Path.Combine(root, project, "compose.yaml"), "services: {}");
        File.WriteAllText(Path.Combine(root, project, "override.json"), "{}");
        File.WriteAllText(Path.Combine(root, ".allocation-" + project + ".json"), JsonSerializer.Serialize(new
        {
            resourceProject = project, SessionId = "s", ModelVersionId = "m", SourceSnapshotId = "source",
            ProfileVersionId = "p", RunConfigurationVersionId = "c", ScenarioVersionId = "v"
        }));
        return (root, project);
    }
}