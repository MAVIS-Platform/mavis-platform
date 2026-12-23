using System.Net;
using System.Text;
using System.Text.Json;
using MAVIS.Runner;

namespace MAVIS.Worker.Tests.Integration;

public sealed class ManagedDockerFactAttribute : FactAttribute
{
    public ManagedDockerFactAttribute()
    {
        if (Environment.GetEnvironmentVariable("MAVIS_MANAGED_DOCKER_TEST_ROOT") is null)
            Skip = "Opt-in real Docker PoC; supply absolute samples/runtime-poc directory.";
    }
}

public sealed class ManagedDockerRuntimeTests
{
    [ManagedDockerFact]
    public async Task InteractiveStudioProcessesStopStartScaleBeforeFinishingAndCleaning()
        => await RunInteractiveStudio(false);

    [ManagedDockerFact]
    public async Task PreparedStudioActivatesMissingBlockAndConfirmsRealDockerChanges()
        => await RunInteractiveStudio(true);

    [ManagedDockerFact]
    public async Task MuslStudioCollectsRealTracesAndConfirmsDockerChanges()
        => await RunInteractiveStudio(false, true);

    private static async Task RunInteractiveStudio(bool prepared, bool musl = false)
    {
        var poc = Environment.GetEnvironmentVariable("MAVIS_MANAGED_DOCKER_TEST_ROOT")!;
        using var manifest = JsonDocument.Parse(File.ReadAllText(Path.Combine(poc, "artifacts", "manifest.json")));
        var images = manifest.RootElement.GetProperty("images");
        var project = "mavisrun-" + Guid.NewGuid().ToString("N");
        var root = Path.Combine(poc, "artifacts", "studio-tests-" + Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(root);
        var definition = new RuntimeRunDefinition("studio-" + Guid.NewGuid().ToString("N"), "model", "source", "profile",
            $"services:\n  orders:\n    image: {images.GetProperty(musl ? "orders-musl" : "orders").GetString()}\n    environment:\n      PAYMENT_URL: http://payment:8080\n  payment:\n    image: {images.GetProperty("payment").GetString()}\n",
            new(manifest.RootElement.GetProperty("collectorImage").GetString()!,
                manifest.RootElement.GetProperty("instrumentationVolume").GetString()!,
                new Dictionary<string, RuntimeServiceProfile> { ["orders"] = new(musl ? "dotnet8-linux-x64-musl" : "dotnet8-linux-x64-glibc",8080), ["payment"] = new("java",8080) },
                MemoryMiB:512, TimeoutSeconds:290, ApprovedForLocalPoc:true, ScenarioRunnerImage:images.GetProperty("runner").GetString()),
            new("placeholder", [new("request","orders","GET","/orders",200)]),
            new Dictionary<string,string> { ["orders"]="550e8400-e29b-41d4-a716-446655440001", ["payment"]="550e8400-e29b-41d4-a716-446655440002" },
            "config","scenario",project,InteractiveStudio:true);
        definition = definition with { Scenario = definition.Scenario with { SessionId = definition.SessionId } };
        if (prepared) {
            var applications = new Dictionary<string, RuntimeServiceProfile>(definition.Profile.Applications)
                { ["orders-payment-route"] = new("dotnet8-linux-x64-glibc",8080) };
            var mappings = new Dictionary<string,string>(definition.ConfirmedServiceMappings)
                { ["orders-payment-route"] = "550e8400-e29b-41d4-a716-446655440003" };
            definition = definition with {
                ComposeYaml = definition.ComposeYaml.Replace("PAYMENT_URL: http://payment:8080", "PAYMENT_URL: http://orders-payment-route:8080")
                    + $"  orders-payment-route:\n    image: {images.GetProperty("route-controller").GetString()}\n    environment:\n      UPSTREAM_URL: http://payment:8080\n",
                ConfirmedServiceMappings = mappings,
                Profile = definition.Profile with {
                    Applications = applications,
                    StudioTopology = new(1, [new("orders", "Orders", true), new("payment", "Payment", InitiallyStopped: true)],
                        [new("orders","payment","orders-payment-route","HTTP",true)])
                }
            };
        }
        var handler = new StudioJava(definition, prepared, extendedFaults: !prepared && !musl);
        using var client = new JavaRuntimeClient(new Uri("http://127.0.0.1:8080"),"fixture-managed-key",handler);
        var outcome = await new ManagedRuntimeAdapter(client,new RecordedDocker(root))
            .RunAsync(definition.SessionId,Path.Combine(poc,"collector.yaml"),root);
        Assert.Equal("Completed",outcome.ExecutionStatus);
        Assert.Equal("Confirmed",outcome.CleanupStatus);
        var expectedActions = prepared
            ? new[]{"START","START","STOP","START","SCALE"}
            : (!musl
                ? new[]{"STOP","START","PAUSE","RESUME","THROTTLE_CPU","SET_LOAD","SCALE"}
                : new[]{"STOP","START","SCALE"});
        Assert.Equal(expectedActions, outcome.InfrastructureActions!.Select(action=>action.Action));
        if (prepared) {
            Assert.Equal(0, outcome.InfrastructureActions![0].ReplicasBefore);
            Assert.Equal(1, outcome.InfrastructureActions[0].ReplicasAfter);
            Assert.Equal(0d, outcome.InfrastructureActions[1].MetricsAfter["errorRatePercent"]!.GetValue<double>());
            Assert.Equal(100d, outcome.InfrastructureActions[2].MetricsAfter["errorRatePercent"]!.GetValue<double>());
            Assert.Equal(0d, outcome.InfrastructureActions[3].MetricsAfter["errorRatePercent"]!.GetValue<double>());
        }
        Assert.All(outcome.InfrastructureActions!, action=>Assert.True(action.Confirmed));
        Assert.Equal(2,outcome.InfrastructureActions!.Last().ReplicasAfter);
        Assert.Equal(expectedActions.Length,handler.Acknowledged);
        Assert.True(handler.Telemetry.Count>=4);
        Assert.Contains(handler.Telemetry,sample=>sample.GetProperty("spans").GetArrayLength()>0);
        Assert.Contains(handler.Telemetry,sample=>sample.TryGetProperty("probe",out var probe)&&probe.ValueKind==JsonValueKind.Object);
        Assert.All(handler.Telemetry,sample=>Assert.Equal(prepared ? 3 : 2,sample.GetProperty("services").GetArrayLength()));
        Assert.False(Directory.Exists(Path.Combine(root,project)));
        Assert.NotEmpty(outcome.Trace!.Spans);
    }

    private sealed class StudioJava(RuntimeRunDefinition definition, bool prepared = false, bool extendedFaults = false) : HttpMessageHandler
    {
        public int Acknowledged;
        public List<JsonElement> Telemetry {get;}=[];
        private readonly string[] ids = Enumerable.Range(0,8).Select(_=>Guid.NewGuid().ToString()).ToArray();
        protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request,CancellationToken ct)
        {
            object response;
            var route=request.RequestUri!.Segments.Last();
            if(route=="run-definition") response=definition;
            else if(route=="commands")
            {
                var plan = prepared
                    ? new (string Action, string Service, int? Replicas, int? Cpu, int? Rps)[] {
                        ("START","payment",null,null,null),("START","orders-payment-route",null,null,null),
                        ("STOP","orders-payment-route",null,null,null),("START","orders-payment-route",null,null,null),
                        ("SCALE","orders",2,null,null) }
                    : (extendedFaults
                        ? new (string Action, string Service, int? Replicas, int? Cpu, int? Rps)[] {
                            ("STOP","payment",null,null,null),("START","payment",null,null,null),
                            ("PAUSE","payment",null,null,null),("RESUME","payment",null,null,null),
                            ("THROTTLE_CPU","orders",null,50,null),("SET_LOAD","orders",null,null,15),
                            ("SCALE","orders",2,null,null) }
                        : new (string Action, string Service, int? Replicas, int? Cpu, int? Rps)[] {
                            ("STOP","payment",null,null,null),("START","payment",null,null,null),("SCALE","orders",2,null,null) });
                var done = Acknowledged >= plan.Length;
                response=new {definition.SessionId,definition.ResourceProject,finishRequested=done,
                    command=done?null:new {actionId=ids[Acknowledged],action=plan[Acknowledged].Action,
                        service=plan[Acknowledged].Service,replicas=plan[Acknowledged].Replicas,
                        cpuPercent=plan[Acknowledged].Cpu,targetRps=plan[Acknowledged].Rps}};
            }
            else {
                var body=await request.Content!.ReadAsStringAsync(ct);
                using var json=JsonDocument.Parse(body);
                if(route=="telemetry") {
                    Telemetry.Add(json.RootElement.GetProperty("telemetry").Clone());
                    response=new {definition.SessionId,definition.ResourceProject};
                }
                else if(route=="ack") {
                    Assert.Equal(ids[Acknowledged],json.RootElement.GetProperty("actionId").GetString());
                    Assert.Equal("CONFIRMED",json.RootElement.GetProperty("status").GetString());
                    response=new {actionId=ids[Acknowledged++],status="CONFIRMED"};
                } else if(route=="lifecycle-ack")
                    response=new {definition.SessionId,definition.ResourceProject,stage=json.RootElement.GetProperty("stage").GetString()};
                else {
                    Assert.Equal("ingest-receipt-ack",route);
                    var signature=System.Security.Cryptography.HMACSHA256.HashData(Encoding.UTF8.GetBytes("fixture-managed-key"),
                        Encoding.UTF8.GetBytes(ReceiptCanonicalJson.Digest(body)));
                    Assert.Equal("hmac-sha256:"+Convert.ToHexString(signature).ToLowerInvariant(),
                        Assert.Single(request.Headers.GetValues("X-Mavis-Receipt-Signature")));
                    response=new {definition.SessionId,definition.ResourceProject,receiptDigest=ReceiptCanonicalJson.Digest(body),persistenceStatus="COMMITTED"};
                }
            }
            return new(HttpStatusCode.OK) {Content=new StringContent(JsonSerializer.Serialize(new {status=200,data=response},RuntimeLifecycleJournal.Json),Encoding.UTF8,"application/json")};
        }
    }

    [ManagedDockerFact]
    public async Task RealDockerSuccessAndCancellationUseManagedIdentityAndDurableAcknowledgement()
    {
        var poc = Environment.GetEnvironmentVariable("MAVIS_MANAGED_DOCKER_TEST_ROOT")!;
        using var manifest = JsonDocument.Parse(File.ReadAllText(Path.Combine(poc, "artifacts", "manifest.json")));
        var profile = manifest.RootElement;
        var root = Path.Combine(poc, "artifacts", "managed-tests-" + Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(root);
        // DS-03c: repeat enough mixed terminal paths to prove teardown leaves zero
        // managed projects behind, instead of relying on a single happy-path run.
        foreach (var cancel in new[] { false, true, false, true, false })
        {
            var session = "managed-" + Guid.NewGuid().ToString("N");
            var project = "mavisrun-" + Guid.NewGuid().ToString("N");
            var image = profile.GetProperty("images");
            var definition = new RuntimeRunDefinition(session, "poc-model", "poc-source", "poc-profile",
                $"services:\n  orders:\n    image: {image.GetProperty("orders").GetString()}\n    environment:\n      PAYMENT_URL: http://payment:8080\n  payment:\n    image: {image.GetProperty("payment").GetString()}\n",
                new(profile.GetProperty("collectorImage").GetString()!, profile.GetProperty("instrumentationVolume").GetString()!,
                    new Dictionary<string, RuntimeServiceProfile> { ["orders"] = new("dotnet8-linux-x64-glibc", 8080), ["payment"] = new("java", 8080) },
                    MemoryMiB: 512, TimeoutSeconds: 290, ApprovedForLocalPoc: true, ScenarioRunnerImage: image.GetProperty("runner").GetString()),
                new(session, [new("request", "orders", "GET", "/orders", 200)]),
                new Dictionary<string, string> { ["orders"] = "550e8400-e29b-41d4-a716-446655440001", ["payment"] = "550e8400-e29b-41d4-a716-446655440002" }, "poc-config", "poc-scenario", project,
                InfrastructureActions: [new("SCALE", "orders", 2)]);
            var events = new List<string>();
            var handler = new FakeJava(definition, root, cancel, events);
            using var java = new JavaRuntimeClient(new Uri("http://127.0.0.1:8080"), "fixture-managed-key", handler);
            var outcome = await new ManagedRuntimeAdapter(java, new RecordedDocker(root)).RunAsync(session, Path.Combine(poc, "collector.yaml"), root);
            Assert.Equal(cancel ? "Cancelled" : "Completed", outcome.ExecutionStatus);
            Assert.Equal("Confirmed", outcome.CleanupStatus);
            if (!cancel)
            {
                Assert.Equal("Passed", outcome.ScenarioStatus);
                Assert.Equal("Available", outcome.EvidenceStatus);
                Assert.NotEmpty(outcome.Trace!.Interactions!);
                var action = Assert.Single(outcome.InfrastructureActions!);
                Assert.Equal("SCALE", action.Action);
                Assert.Equal(1, action.ReplicasBefore);
                Assert.Equal(2, action.ReplicasAfter);
                Assert.True(action.Confirmed);
                Assert.Equal(1, action.MetricsBefore["requestCount"]!.GetValue<int>());
                Assert.Equal(1, action.MetricsAfter["requestCount"]!.GetValue<int>());
                Assert.NotNull(action.MetricsAfter["p95LatencyMs"]);
                Assert.Equal(0d, action.MetricsAfter["errorRatePercent"]!.GetValue<double>());
            }
            Assert.Equal(new[] { "ALLOCATED", "RUNNING" }, events);
            var receiptPath = Path.Combine(root, "receipts", project + ".json");
            Assert.True(File.Exists(receiptPath));
            Assert.True(File.Exists(Path.Combine(root, "receipts", project + ".ack.json")));
            using var receipt = JsonDocument.Parse(File.ReadAllText(receiptPath));
            Assert.Equal(project, receipt.RootElement.GetProperty("resourceProject").GetString());
            Assert.True(receipt.RootElement.GetProperty("sandboxEnforcementConfirmed").GetBoolean());
            Assert.Equal("Verified", receipt.RootElement.GetProperty("imageSourceCorrespondence").GetString());
            Assert.Equal("Verified", receipt.RootElement.GetProperty("profileAcceptance").GetString());
            if (!cancel) Assert.Single(receipt.RootElement.GetProperty("infrastructureActions").EnumerateArray());
            Assert.False(Directory.Exists(Path.Combine(root, project)));
            // Cleanup result itself checks actual containers, volumes and networks through DockerCommands.
        }
        // Keep redacted receipts/events as local evidence; never delete leftover Docker state after a failing assertion.
    }

    // T14: SWAP_VERSION to a bad image must not confirm; the verified rollback must restore the
    // previous pinned digest and readiness. The "bad" target is the fixture runner image
    // (manifest images.runner, digest-pinned and present locally): its ENTRYPOINT is
    // `dotnet MAVIS.Runner.dll` with no mode argument, so a recreated orders container exits
    // immediately (RunnerProgram.Main usage path, exit 2) and never serves /health.
    // The payment image is deliberately NOT used here: it serves /health on 8080 too, so
    // swapping orders->payment would legitimately become ready and CONFIRM, proving nothing
    // about rollback. AlternateImages allowlists the runner digest for orders (the swap
    // preflight requires a pinned, allowlisted target), so the failure is a real
    // recreate/readiness failure against Docker, not a SWAP_IMAGE_INVALID rejection.
    // Watch in CI: if `compose up --wait` waits out its timeout on the exited container
    // instead of failing fast, this test runs longer but must still end RESTORED within
    // the 300s session deadline; a TimedOut outcome here means switch the bad target to
    // the collector image (same harness, readiness-only failure, fixed 60s probe).
    [ManagedDockerFact]
    public async Task T14_SwapVersionToCrashingImageRollsBackAndRestoresPreviousDigestAndReadiness()
    {
        var poc = Environment.GetEnvironmentVariable("MAVIS_MANAGED_DOCKER_TEST_ROOT")!;
        using var manifest = JsonDocument.Parse(File.ReadAllText(Path.Combine(poc, "artifacts", "manifest.json")));
        var profile = manifest.RootElement;
        var images = profile.GetProperty("images");
        var ordersImage = images.GetProperty("orders").GetString()!;
        var crashingImage = images.GetProperty("runner").GetString()!;
        var session = "managed-t14-" + Guid.NewGuid().ToString("N");
        var project = "mavisrun-" + Guid.NewGuid().ToString("N");
        var root = Path.Combine(poc, "artifacts", "managed-t14-" + Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(root);
        var definition = ManagedOrdersPaymentDefinition(profile, session, project,
            [new("SWAP_VERSION", "orders", TargetImage: crashingImage)],
            alternateImages: new Dictionary<string, string> { ["orders"] = crashingImage });
        var events = new List<string>();
        var handler = new FakeJava(definition, root, false, events);
        var docker = new RecordedDocker(root);
        using var java = new JavaRuntimeClient(new Uri("http://127.0.0.1:8080"), "fixture-managed-key", handler);
        var outcome = await new ManagedRuntimeAdapter(java, docker).RunAsync(session, Path.Combine(poc, "collector.yaml"), root);
        // The baseline scenario passed before the action, so Failed here is the unconfirmed
        // postcondition (INFRASTRUCTURE_ACTION_UNCONFIRMED), not a startup failure.
        Assert.Equal("Passed", outcome.ScenarioStatus);
        Assert.Equal("Failed", outcome.ExecutionStatus);
        Assert.Equal("Confirmed", outcome.CleanupStatus);
        var action = Assert.Single(outcome.InfrastructureActions!);
        Assert.Equal("SWAP_VERSION", action.Action);
        Assert.Equal("orders", action.Service);
        Assert.False(action.Confirmed);
        Assert.Contains(action.VerificationStatus!, new[] { "EXECUTION_FAILED", "NOT_VERIFIED" });
        Assert.Equal("RESTORED", action.MetricsAfter["rollbackStatus"]!.GetValue<string>());
        Assert.True(action.MetricsAfter["rollbackImageVerified"]!.GetValue<bool>());
        Assert.Equal(ordersImage, action.MetricsAfter["preChangeImage"]!.GetValue<string>());
        // The attempted target is recorded in metrics for diagnosis; it must not remain
        // in the action override once rollback has restored the previous image.
        Assert.Equal(crashingImage, action.MetricsAfter["image"]!.GetValue<string>());
        Assert.Equal(1, action.ReplicasAfter);
        Assert.Contains(docker.ActionOverrideSnapshots, snapshot => snapshot.Contains(crashingImage, StringComparison.Ordinal));
        Assert.DoesNotContain(crashingImage, docker.ActionOverrideSnapshots.Last(snapshot => snapshot.Contains("services", StringComparison.Ordinal)));
        Assert.False(Directory.Exists(Path.Combine(root, project)));
        await AssertNoDockerLeftoversAsync(project, profile.GetProperty("instrumentationVolume").GetString()!, poc);
    }

    // T20: cancelling while the SET_ENV force-recreate (`up --force-recreate --wait`) is in
    // flight must terminate the session as Cancelled, restore the action override file, and
    // leave no Docker resources behind. No action result is recorded for a cancelled
    // recreate: DockerComposeSession restores the override with CancellationToken.None and
    // rethrows before a result is added, so InfrastructureActions stays empty. Cancellation
    // is synchronized to the recreate command itself, not a fixed delay from session start:
    // RecordedDocker.OnCommandStarted fires when the session dispatches the recreate, then
    // writes the same cancel.request marker the managed adapter watches (200ms poll). A real
    // container stop/create/start takes well over that window, so the cancel lands inside
    // DockerCommands' process wait, which kills the compose process tree. The docker-commands
    // log assertion below proves the cancel hit the recreate dispatch (TaskCanceledException
    // on the --force-recreate line) rather than some later readiness probe; if bm04 ever
    // shows the override-restore assertion failing instead, the recreate finished first and
    // the 150ms grace here should be lowered, not the assertions weakened.
    [ManagedDockerFact]
    public async Task T20_CancelDuringForceRecreateRestoresOverrideAndLeavesNoDockerResources()
    {
        var poc = Environment.GetEnvironmentVariable("MAVIS_MANAGED_DOCKER_TEST_ROOT")!;
        using var manifest = JsonDocument.Parse(File.ReadAllText(Path.Combine(poc, "artifacts", "manifest.json")));
        var profile = manifest.RootElement;
        var session = "managed-t20-" + Guid.NewGuid().ToString("N");
        var project = "mavisrun-" + Guid.NewGuid().ToString("N");
        var root = Path.Combine(poc, "artifacts", "managed-t20-" + Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(root);
        var definition = ManagedOrdersPaymentDefinition(profile, session, project,
            [new("SET_ENV", "orders", EnvKey: "FEATURE_FAST_CHECKOUT", EnvValue: "true")],
            allowedEnvKeys: new Dictionary<string, IReadOnlyList<string>> { ["orders"] = ["FEATURE_FAST_CHECKOUT"] });
        var events = new List<string>();
        var handler = new FakeJava(definition, root, false, events);
        var docker = new RecordedDocker(root);
        var cancelPath = Path.Combine(root, project, "cancel.request");
        var cancelSignalled = 0;
        docker.OnCommandStarted = args =>
        {
            if (args.Contains("--force-recreate") && args.Contains("--wait") &&
                Interlocked.Exchange(ref cancelSignalled, 1) == 0)
            {
                _ = Task.Run(async () =>
                {
                    await Task.Delay(150, CancellationToken.None);
                    try { File.WriteAllText(cancelPath, "cancel"); } catch (Exception) { /* session state may already be gone */ }
                });
            }
        };
        using var java = new JavaRuntimeClient(new Uri("http://127.0.0.1:8080"), "fixture-managed-key", handler);
        var outcome = await new ManagedRuntimeAdapter(java, docker).RunAsync(session, Path.Combine(poc, "collector.yaml"), root);
        Assert.Equal("Cancelled", outcome.ExecutionStatus);
        Assert.Equal("Confirmed", outcome.CleanupStatus);
        Assert.Empty(outcome.InfrastructureActions!);
        var logLines = (await File.ReadAllTextAsync(Path.Combine(root, "docker-commands.log")))
            .Split(Environment.NewLine, StringSplitOptions.RemoveEmptyEntries);
        Assert.Contains(logLines, line => line.Contains("--force-recreate", StringComparison.Ordinal) &&
            line.Contains("Canceled", StringComparison.Ordinal));
        Assert.Contains(docker.ActionOverrideSnapshots, snapshot => snapshot.Contains("FEATURE_FAST_CHECKOUT", StringComparison.Ordinal));
        Assert.DoesNotContain("FEATURE_FAST_CHECKOUT", docker.ActionOverrideSnapshots.Last(snapshot => snapshot.Contains("services", StringComparison.Ordinal)));
        Assert.False(Directory.Exists(Path.Combine(root, project)));
        await AssertNoDockerLeftoversAsync(project, profile.GetProperty("instrumentationVolume").GetString()!, poc);
    }

    // Concurrency smoke: two managed sessions launched at the same time on the same Docker
    // host (distinct session/project/root, shared external instrumentation volume) must both
    // complete with a confirmed SCALE, and neither may leave containers/networks/volumes
    // behind. Overlap is proven, not assumed: the shared FakeJava event sequence must show
    // both RUNNING lifecycle acks before either session's receipt ingest, so the runs were
    // genuinely in flight together rather than accidentally sequential. Each session keeps
    // its own state root (receipts/events/docker log) so the only shared resource under
    // test is the Docker host itself. Generous 10-minute ceiling: a single session already
    // allows 300s, and two cold compose stacks on one host start slower than one.
    [ManagedDockerFact]
    public async Task ConcurrencySmoke_TwoManagedSessionsRunConcurrentlyOnSameDockerHostBothComplete()
    {
        var poc = Environment.GetEnvironmentVariable("MAVIS_MANAGED_DOCKER_TEST_ROOT")!;
        using var manifest = JsonDocument.Parse(File.ReadAllText(Path.Combine(poc, "artifacts", "manifest.json")));
        var profile = manifest.RootElement;
        var baseRoot = Path.Combine(poc, "artifacts", "managed-concurrency-" + Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(baseRoot);
        var sequence = new System.Collections.Concurrent.ConcurrentQueue<string>();

        async Task<(RuntimeSessionOutcome Outcome, string Project, string Root, List<string> Events)> RunOneAsync(string label)
        {
            var session = "managed-concurrency-" + label + "-" + Guid.NewGuid().ToString("N");
            var project = "mavisrun-" + Guid.NewGuid().ToString("N");
            var root = Path.Combine(baseRoot, label);
            Directory.CreateDirectory(root);
            var definition = ManagedOrdersPaymentDefinition(profile, session, project,
                [new("SCALE", "orders", 2)]);
            var events = new List<string>();
            var handler = new FakeJava(definition, root, false, events, stage => sequence.Enqueue(label + ":" + stage));
            using var java = new JavaRuntimeClient(new Uri("http://127.0.0.1:8080"), "fixture-managed-key", handler);
            var outcome = await new ManagedRuntimeAdapter(java, new RecordedDocker(root))
                .RunAsync(session, Path.Combine(poc, "collector.yaml"), root);
            return (outcome, project, root, events);
        }

        // Both local functions start before either is awaited, so the sessions overlap.
        var runA = RunOneAsync("a");
        var runB = RunOneAsync("b");
        var results = await Task.WhenAll(runA, runB).WaitAsync(TimeSpan.FromMinutes(10));

        var order = sequence.ToArray();
        var runningA = Array.IndexOf(order, "a:RUNNING");
        var runningB = Array.IndexOf(order, "b:RUNNING");
        Assert.True(runningA >= 0 && runningB >= 0, "Both sessions must reach RUNNING: " + string.Join(",", order));
        foreach (var receipt in new[] { "a:RECEIPT", "b:RECEIPT" })
        {
            var receiptAt = Array.IndexOf(order, receipt);
            Assert.True(receiptAt > runningA && receiptAt > runningB,
                receipt + " must land only after both sessions were RUNNING (no real overlap): " + string.Join(",", order));
        }

        foreach (var (outcome, project, root, events) in results)
        {
            Assert.Equal("Completed", outcome.ExecutionStatus);
            Assert.Equal("Confirmed", outcome.CleanupStatus);
            Assert.Equal("Passed", outcome.ScenarioStatus);
            Assert.Equal("Available", outcome.EvidenceStatus);
            var action = Assert.Single(outcome.InfrastructureActions!);
            Assert.Equal("SCALE", action.Action);
            Assert.Equal(1, action.ReplicasBefore);
            Assert.Equal(2, action.ReplicasAfter);
            Assert.True(action.Confirmed);
            Assert.Equal(new[] { "ALLOCATED", "RUNNING" }, events);
            Assert.True(File.Exists(Path.Combine(root, "receipts", project + ".json")));
            Assert.True(File.Exists(Path.Combine(root, "receipts", project + ".ack.json")));
            Assert.False(Directory.Exists(Path.Combine(root, project)));
            await AssertNoDockerLeftoversAsync(project, profile.GetProperty("instrumentationVolume").GetString()!, poc);
        }
    }

    private static RuntimeRunDefinition ManagedOrdersPaymentDefinition(
        JsonElement profile, string session, string project,
        IReadOnlyList<RuntimeInfrastructureActionDefinition> actions,
        IReadOnlyDictionary<string, string>? alternateImages = null,
        IReadOnlyDictionary<string, IReadOnlyList<string>>? allowedEnvKeys = null)
    {
        var images = profile.GetProperty("images");
        return new RuntimeRunDefinition(session, "poc-model", "poc-source", "poc-profile",
            $"services:\n  orders:\n    image: {images.GetProperty("orders").GetString()}\n    environment:\n      PAYMENT_URL: http://payment:8080\n  payment:\n    image: {images.GetProperty("payment").GetString()}\n",
            new(profile.GetProperty("collectorImage").GetString()!, profile.GetProperty("instrumentationVolume").GetString()!,
                new Dictionary<string, RuntimeServiceProfile> { ["orders"] = new("dotnet8-linux-x64-glibc", 8080), ["payment"] = new("java", 8080) },
                MemoryMiB: 512, TimeoutSeconds: 300, ApprovedForLocalPoc: true, ScenarioRunnerImage: images.GetProperty("runner").GetString(),
                AllowedEnvKeys: allowedEnvKeys, AlternateImages: alternateImages),
            new(session, [new("request", "orders", "GET", "/orders", 200)]),
            new Dictionary<string, string> { ["orders"] = "550e8400-e29b-41d4-a716-446655440001", ["payment"] = "550e8400-e29b-41d4-a716-446655440002" }, "poc-config", "poc-scenario", project,
            InfrastructureActions: actions);
    }

    // Independent post-session check, beyond backend CleanupStatus: no container, network or
    // project-labelled volume may remain for this generated project, while the shared external
    // instrumentation volume (external:true in the generated override, so `down --volumes`
    // must not remove it) is preserved for later sessions.
    private static async Task AssertNoDockerLeftoversAsync(string project, string instrumentationVolume, string workDirectory)
    {
        var docker = new DockerCommands();
        foreach (var args in new[]
        {
            new[] { "ps", "-aq", "--filter", "label=com.docker.compose.project=" + project },
            new[] { "network", "ls", "-q", "--filter", "label=com.docker.compose.project=" + project },
            new[] { "volume", "ls", "-q", "--filter", "label=com.docker.compose.project=" + project }
        })
        {
            var result = await docker.RunAsync(args, workDirectory, 15, CancellationToken.None);
            Assert.True(result.ExitCode == 0 && string.IsNullOrWhiteSpace(result.StandardOutput),
                $"Leftover Docker resources for {project}: exit={result.ExitCode} stdout={result.StandardOutput} stderr={result.StandardError}");
        }
        var volume = await docker.RunAsync(new[] { "volume", "inspect", "--format", "{{.Name}}", instrumentationVolume }, workDirectory, 15, CancellationToken.None);
        Assert.True(volume.ExitCode == 0 && volume.StandardOutput.Trim() == instrumentationVolume,
            $"Shared instrumentation volume {instrumentationVolume} was not preserved.");
    }

    // Keep command timing, never stdin/headers, so an opt-in infrastructure failure is diagnosable.
    private sealed class RecordedDocker(string root) : IDockerCommands
    {
        private readonly DockerCommands docker = new();
        private readonly object snapshotGate = new();
        // Content of action-override.json observed at each Docker dispatch. The session deletes
        // its project directory during cleanup, so post-run assertions about the override file
        // (issued vs restored) have to use these in-flight snapshots.
        public List<string> ActionOverrideSnapshots {get;}=[ ];
        public Action<IReadOnlyList<string>>? OnCommandStarted {get;set;}
        public Task<DockerCommandResult> RunAsync(IReadOnlyList<string> args, string directory, int timeout, CancellationToken ct)
        {
            Observe(args, directory);
            return Record(args, () => docker.RunAsync(args, directory, timeout, ct));
        }
        public Task<DockerCommandResult> RunWithInputAsync(IReadOnlyList<string> args, string directory, int timeout, string input, CancellationToken ct)
        {
            Observe(args, directory);
            return Record(args, () => docker.RunWithInputAsync(args, directory, timeout, input, ct));
        }
        private void Observe(IReadOnlyList<string> args, string directory)
        {
            try { OnCommandStarted?.Invoke(args); } catch (Exception) { /* test synchronisation must never break Docker dispatch */ }
            try
            {
                var path = Path.Combine(directory, "action-override.json");
                if (File.Exists(path))
                {
                    var text = File.ReadAllText(path);
                    lock (snapshotGate) ActionOverrideSnapshots.Add(text);
                }
            }
            catch (Exception ex) when (ex is IOException or UnauthorizedAccessException) { /* override is being rewritten */ }
        }
        public Task<IAsyncDisposable?> StartLineStreamAsync(IReadOnlyList<string> args, string directory, string? input, Action<string> onLine, CancellationToken ct)
            => docker.StartLineStreamAsync(args, directory, input, onLine, ct);
        public Task<ILineStreamHandle?> StartInteractiveLineStreamAsync(IReadOnlyList<string> args, string directory, string initialLine, Action<string> onLine, CancellationToken ct)
            => docker.StartInteractiveLineStreamAsync(args, directory, initialLine, onLine, ct);
        private async Task<DockerCommandResult> Record(IReadOnlyList<string> args, Func<Task<DockerCommandResult>> run)
        {
            var timer = System.Diagnostics.Stopwatch.StartNew();
            try { var result = await run(); Log("exit=" + result.ExitCode); return result; }
            catch (Exception ex) { Log(ex.GetType().Name); throw; }
            void Log(string result) => File.AppendAllText(Path.Combine(root, "docker-commands.log"),
                $"{timer.ElapsedMilliseconds}ms {result} {string.Join(' ', args)}{Environment.NewLine}");
        }
    }

    private sealed class FakeJava(RuntimeRunDefinition definition, string root, bool cancel, List<string> events, Action<string>? onEvent = null) : HttpMessageHandler
    {
        protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken ct)
        {
            Assert.Equal("fixture-managed-key", Assert.Single(request.Headers.GetValues("X-Mavis-Runner-Key")));
            var action = request.RequestUri!.Segments.Last();
            object result;
            if (action == "run-definition") result = definition;
            else
            {
                var body = await request.Content!.ReadAsStringAsync(ct);
                using var doc = JsonDocument.Parse(body);
                if (action == "lifecycle-ack")
                {
                    var stage = doc.RootElement.GetProperty("stage").GetString()!;
                    events.Add(stage);
                    onEvent?.Invoke(stage);
                    Assert.True(File.Exists(Path.Combine(root, "events", definition.ResourceProject + "-" + stage.ToLowerInvariant() + ".json")));
                    if (cancel && stage == "RUNNING")
                        File.WriteAllText(Path.Combine(root, definition.ResourceProject!, "cancel.request"), "cancel");
                    result = new { definition.SessionId, definition.ResourceProject, stage };
                }
                else
                {
                    Assert.Equal("ingest-receipt-ack", action);
                    onEvent?.Invoke("RECEIPT");
                    Assert.True(File.Exists(Path.Combine(root, "receipts", definition.ResourceProject + ".json")));
                    result = new { definition.SessionId, definition.ResourceProject, receiptDigest = ReceiptCanonicalJson.Digest(body), persistenceStatus = "COMMITTED" };
                }
            }
            return new(HttpStatusCode.OK) { Content = new StringContent(JsonSerializer.Serialize(new { status = 200, data = result }, RuntimeLifecycleJournal.Json), Encoding.UTF8, "application/json") };
        }
    }
}
