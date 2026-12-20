using System.Text.Json;

namespace MAVIS.Runner;

public static class RunnerProgram
{
    public static async Task<int> Main(string[] args)
    {
        if (args is not ["preflight", _] && args is not ["scenario", _, _] && args is not ["correlate", _, _, _, _] && args is not ["run", _, _, _] && args is not ["plan", _, _] && args is not ["stdin-scenario"] && args is not ["live-probe"] && args is not ["recover", _, _] &&
            args is not ["managed", _, _, _, _] && args is not ["deliver", _, _, _] && args is not ["deliver-pending", _, _] && args is not ["ack-lifecycle", _, _] && args is not ["managed-recover", _, _, _] &&
            args is not ["worker", _, _, _] && args is not ["worker", _, _, _, _])
        {
            Console.Error.WriteLine("Usage: MAVIS.Runner preflight <compose.yml> | plan <session.json> <collector.yaml> | scenario <scenario.json> <endpoints.json> | correlate <sessionId> <modelVersionId> <otlp.json> <mappings.json> | run <session.json> <collector.yaml> <state-root> | recover <state-root> <resource-project> | managed <java-url> <session-id> <collector.yaml> <state-root> | deliver <java-url> <state-root> <resource-project> | deliver-pending <java-url> <state-root> | ack-lifecycle <java-url> <event.json> | worker <java-url> <collector.yaml> <state-root> [concurrency]");
            return 2;
        }
        try
        {
            var jsonOptions = new JsonSerializerOptions { PropertyNamingPolicy = JsonNamingPolicy.CamelCase, PropertyNameCaseInsensitive = true, WriteIndented = true };
            if (args[0] == "worker")
            {
                if (Environment.GetEnvironmentVariable("MAVIS_RUNNER_ALLOW_LOCAL_POC") != "1") throw new ArgumentException();
                using var shutdown = new CancellationTokenSource();
                Console.CancelKeyPress += (_, e) => { e.Cancel = true; shutdown.Cancel(); };
                AppDomain.CurrentDomain.ProcessExit += (_, _) => shutdown.Cancel();
                using var java = new JavaRuntimeClient(new Uri(args[1]), Environment.GetEnvironmentVariable("MAVIS_RUNNER_SERVICE_KEY") ?? "",
                    ownerId: Environment.GetEnvironmentVariable("MAVIS_RUNNER_OWNER_ID"),
                    leaseToken: Environment.GetEnvironmentVariable("MAVIS_RUNNER_LEASE_TOKEN"),
                    fenceToken: Environment.GetEnvironmentVariable("MAVIS_RUNNER_FENCE_TOKEN"));
                var concurrencyRaw = args.Length >= 5 ? args[4] : Environment.GetEnvironmentVariable("MAVIS_WORKER_CONCURRENCY");
                var concurrency = ParseWorkerConcurrency(concurrencyRaw);
                var workerId = Environment.GetEnvironmentVariable("MAVIS_WORKER_ID");
                if (string.IsNullOrWhiteSpace(workerId)) workerId = Environment.MachineName + "-" + Environment.ProcessId;
                var ociRuntime = Environment.GetEnvironmentVariable("MAVIS_RUNNER_OCI_RUNTIME") ?? "auto";
                var envWritable = Environment.GetEnvironmentVariable("MAVIS_RUNNER_GVISOR_WRITABLE_ROOTFS");
                var writable = !(string.Equals(envWritable, "0", StringComparison.OrdinalIgnoreCase) ||
                                 string.Equals(envWritable, "false", StringComparison.OrdinalIgnoreCase));
                await WorkerPoolLoop.RunAsync(java, new DockerCommands(), args[2], args[3], concurrency, workerId, ociRuntime, writable, shutdown.Token);
                return 0;
            }
            // Allow full interactive Studio session lease (or 7m for short CLI operations) plus drain/teardown/delivery margin.
            var cliTimeout = args[0] is "managed" or "run" or "live-probe"
                ? TimeSpan.FromSeconds(RuntimeSessionLifecycle.ResolveInteractiveSessionMaxSeconds() + 300)
                : TimeSpan.FromMinutes(7);
            using var cancellation = new CancellationTokenSource(cliTimeout);
            Console.CancelKeyPress += (_, e) => { e.Cancel = true; cancellation.Cancel(); };
            if (args[0] is "managed" or "deliver" or "deliver-pending" or "ack-lifecycle" or "managed-recover")
            {
                if (Environment.GetEnvironmentVariable("MAVIS_RUNNER_ALLOW_LOCAL_POC") != "1") throw new ArgumentException();
                using var java = new JavaRuntimeClient(new Uri(args[1]), Environment.GetEnvironmentVariable("MAVIS_RUNNER_SERVICE_KEY") ?? "",
                    ownerId: Environment.GetEnvironmentVariable("MAVIS_RUNNER_OWNER_ID"),
                    leaseToken: Environment.GetEnvironmentVariable("MAVIS_RUNNER_LEASE_TOKEN"),
                    fenceToken: Environment.GetEnvironmentVariable("MAVIS_RUNNER_FENCE_TOKEN"));
                if (args[0] == "managed-recover")
                {
                    await ManagedRecovery.RecoverAsync(java,new DockerCommands(),args[2],args[3],cancellation.Token);
                    Console.WriteLine("Recovery cleanup acknowledged.");
                    return 0;
                }
                if (args[0] == "ack-lifecycle")
                {
                    RuntimeAllocation.RejectLinks(args[2]);
                    var notification = JsonSerializer.Deserialize<RuntimeLifecycleEvent>(await Read(args[2], 1_048_576), jsonOptions) ?? throw new ArgumentException();
                    await java.AcknowledgeAsync(notification, cancellation.Token);
                    Console.WriteLine("Lifecycle acknowledged.");
                    return 0;
                }
                if (args[0] == "deliver-pending")
                {
                    if (!Path.IsPathFullyQualified(args[2])) throw new ArgumentException();
                    var directory = Path.Combine(args[2], "receipts");
                    RuntimeAllocation.RejectLinks(directory);
                    if (!Directory.Exists(directory)) return 0;
                    var pending = Directory.EnumerateFiles(directory, "mavisrun-*.json").Where(p => !p.EndsWith(".ack.json", StringComparison.Ordinal))
                        .Order(StringComparer.Ordinal).Take(257).ToArray();
                    if (pending.Length > 256) throw new ArgumentException("Delivery batch exceeds budget.");
                    foreach (var path in pending) await new RuntimeReceiptDelivery(java).DeliverAsync(args[2], Path.GetFileNameWithoutExtension(path), cancellation.Token);
                    Console.WriteLine("Receipt delivery batch acknowledged.");
                    return 0;
                }
                if (args[0] == "deliver")
                {
                    await new RuntimeReceiptDelivery(java).DeliverAsync(args[2], args[3], cancellation.Token);
                    Console.WriteLine("Receipt acknowledged.");
                    return 0;
                }
                var allowlist = (Environment.GetEnvironmentVariable("MAVIS_RUNNER_SECRET_ALLOWLIST") ?? "").Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries);
                if (allowlist.Length > 64 || allowlist.Any(name => name.Length is < 1 or > 128 || name.Any(c => !char.IsAsciiLetterOrDigit(c) && c != '_')))
                    throw new ArgumentException("Invalid secret allowlist.");
                var secrets = allowlist.Distinct(StringComparer.Ordinal).ToDictionary(name => name,
                    name => Environment.GetEnvironmentVariable(name) ?? throw new ArgumentException("Protected reference unavailable."), StringComparer.Ordinal);
                var activeHintRaw = Environment.GetEnvironmentVariable("MAVIS_ACTIVE_SESSIONS_HINT");
                Func<RuntimeRunDefinition, CancellationToken, Task<RuntimeRunDefinition>>? elasticPrepare = null;
                if (int.TryParse(activeHintRaw, out var activeHint) && activeHint >= 1)
                {
                    elasticPrepare = (definition, _) =>
                    {
                        var preflight = ComposePreflight.Check(definition.ComposeYaml);
                        var appCount = Math.Max(1, definition.Profile.Applications.Count);
                        var infraCount = preflight.Compatible ? Math.Max(0, preflight.Services.Count - appCount) : 0;
                        var hostNow = ElasticResourceAllocator.ProbeHost(args[4]);
                        var slice = ElasticResourceAllocator.ComputeSlice(hostNow, definition.Profile, appCount, infraCount, activeHint);
                        return Task.FromResult(definition with { Profile = ElasticResourceAllocator.ApplySlice(definition.Profile, slice) });
                    };
                }
                var outcome = await new ManagedRuntimeAdapter(java, new DockerCommands(), prepareDefinition: elasticPrepare).RunAsync(args[2], args[3], args[4], secrets, cancellation.Token);
                Console.WriteLine(JsonSerializer.Serialize(outcome, jsonOptions));
                return outcome.ExecutionStatus == "Completed" && outcome.ScenarioStatus == "Passed" && outcome.CleanupStatus == "Confirmed" ? 0 : 1;
            }
            if (args[0] == "recover")
            {
                if (Environment.GetEnvironmentVariable("MAVIS_RUNNER_ALLOW_LOCAL_POC") != "1") throw new ArgumentException();
                // Managed projects carry allocation/journal/marker ownership metadata and must use managed-recover
                // (backend authorization + lock). Only truly metadata-free legacy standalone projects keep this path.
                var blocked = LegacyRecoverBlockReason(args[1], args[2]);
                if (blocked != null) throw new InvalidOperationException(blocked);
                var localMarker = RuntimeAllocation.ReadStandaloneLocalMarker(args[1], args[2]);
                var recovered = await SessionRecovery.RecoverAsync(args[1], args[2], new DockerCommands(), cancellation.Token,
                    managedAuthorizationVerified: localMarker.Exists);
                Console.WriteLine(JsonSerializer.Serialize(new { resourceProject = args[2], cleanupStatus = recovered ? "Confirmed" : "Incomplete" }, jsonOptions));
                return recovered ? 0 : 1;
            }
            if (args[0] == "stdin-scenario")
            {
                if (Environment.GetEnvironmentVariable("MAVIS_RUNNER_INTERNAL_NETWORK") != "1") throw new ArgumentException();
                var text = await Console.In.ReadToEndAsync(cancellation.Token);
                if (text.Length > 1_048_576) throw new ArgumentException();
                var envelope = JsonSerializer.Deserialize<ScenarioEnvelope>(text, jsonOptions) ?? throw new ArgumentException();
                var outcome = await new HttpScenarioRunner(allowContainerDns: true).RunAsync(envelope.Scenario, envelope.Endpoints, envelope.Secrets, cancellation.Token);
                Console.WriteLine(JsonSerializer.Serialize(outcome, jsonOptions));
                return outcome.Status == "Passed" ? 0 : 1;
            }
            if (args[0] == "live-probe")
            {
                if (Environment.GetEnvironmentVariable("MAVIS_RUNNER_INTERNAL_NETWORK") != "1") throw new ArgumentException();
                AppDomain.CurrentDomain.ProcessExit += (_, _) => cancellation.Cancel();
                // Use raw async StreamReader (not SyncTextReader Console.In) so control reads never block synchronously.
                using var stdin = new StreamReader(Console.OpenStandardInput(), System.Text.Encoding.UTF8, detectEncodingFromByteOrderMarks: false);
                var text = await stdin.ReadLineAsync(cancellation.Token);
                if (string.IsNullOrWhiteSpace(text) || text.Length > 1_048_576) throw new ArgumentException();
                var envelope = JsonSerializer.Deserialize<LiveProbeEnvelope>(text, jsonOptions) ?? throw new ArgumentException();
                await new LiveProbeRunner().RunAsync(envelope, Console.Out, cancellation.Token, stdin);
                return 0;
            }
            if (args[0] == "plan")
            {
                var definition = RuntimeDefinitionReader.Read(await Read(args[1], 1_048_576));
                Console.WriteLine(ComposeOverrideBuilder.Build(ComposePreflight.Check(definition.ComposeYaml), definition.Profile, Path.GetFullPath(args[2])));
                return 0;
            }
            if (args[0] == "run")
            {
                if (Environment.GetEnvironmentVariable("MAVIS_RUNNER_ALLOW_LOCAL_POC") != "1")
                    throw new ArgumentException("Operator must explicitly enable the local PoC adapter.");
                var definition = RuntimeDefinitionReader.Read(await Read(args[1], 1_048_576));
                if (definition.Profile is null || definition.Scenario is null || definition.ConfirmedServiceMappings is null || definition.ComposeYaml is null)
                    throw new ArgumentException("Required runtime inputs are missing.");
                var backend = new DockerComposeSession(definition, args[3], await Read(args[2], 1_048_576), new DockerCommands(),
                    standaloneLocalRun: true);
                Console.Error.WriteLine("MAVIS_SESSION_RESOURCE=" + backend.ResourceProject);
                using var watcherStop = new CancellationTokenSource();
                var watcher = WatchCancellation(Path.Combine(Path.GetFullPath(args[3]), backend.ResourceProject, "cancel.request"), cancellation, watcherStop.Token);
                RuntimeSessionOutcome outcome;
                try { outcome = await RuntimeSessionLifecycle.RunAsync(backend, definition.Profile.TimeoutSeconds, cancellation.Token); }
                finally { watcherStop.Cancel(); try { await watcher; } catch (OperationCanceledException) { } }
                if (!backend.AllocationReserved)
                {
                    Console.Error.WriteLine("Runtime allocation was not acquired; no receipt was published.");
                    return 1;
                }
                var receipt = ManagedRuntimeAdapter.SerializeReceipt(definition, backend, outcome);
                RuntimeReceiptStore.Save(args[3], backend.ResourceProject, receipt);
                Console.WriteLine(receipt);
                return outcome.ExecutionStatus == "Completed" && outcome.ScenarioStatus == "Passed" && outcome.CleanupStatus == "Confirmed" ? 0 : 1;
            }
            if (args[0] == "scenario")
            {
                var scenario = JsonSerializer.Deserialize<HttpScenarioDefinition>(await Read(args[1], 1_048_576), jsonOptions) ?? throw new ArgumentException();
                var endpoints = JsonSerializer.Deserialize<Dictionary<string, Uri>>(await Read(args[2], 1_048_576), jsonOptions) ?? throw new ArgumentException();
                // Secrets are deliberately not accepted from CLI arguments or persisted scenario literals here.
                var outcome = await new HttpScenarioRunner().RunAsync(scenario, endpoints, new Dictionary<string, string>(), cancellation.Token);
                Console.WriteLine(JsonSerializer.Serialize(outcome, jsonOptions));
                return outcome.Status == "Passed" ? 0 : 1;
            }
            if (args[0] == "correlate")
            {
                var mappings = JsonSerializer.Deserialize<Dictionary<string, string>>(await Read(args[4], 1_048_576), jsonOptions) ?? throw new ArgumentException();
                var correlation = TraceCorrelator.Correlate(args[1], args[2], await Read(args[3], 16_777_216), mappings);
                Console.WriteLine(JsonSerializer.Serialize(correlation, jsonOptions));
                return correlation.Spans.Count == 0 ? 1 : 0;
            }
            var file = new FileInfo(args[1]);
            if (!file.Exists || file.Length > 1_048_576) { Console.Error.WriteLine("Compose is missing or exceeds 1 MiB."); return 2; }
            var result = ComposePreflight.Check(await File.ReadAllTextAsync(args[1]));
            Console.WriteLine(JsonSerializer.Serialize(result, new JsonSerializerOptions { PropertyNamingPolicy = JsonNamingPolicy.CamelCase, WriteIndented = true }));
            return result.Compatible ? 0 : 1;
        }
        catch (RuntimeStageException ex) { Console.Error.WriteLine("MAVIS_RUNTIME_DIAGNOSTIC=" + ex.Code); return 2; }
        catch (OperationCanceledException) { Console.Error.WriteLine("Runner operation cancelled or timed out."); return 3; }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException or ArgumentException or JsonException or InvalidOperationException or KeyNotFoundException)
        {
            if (Environment.GetEnvironmentVariable("MAVIS_RUNNER_DEBUG") == "1") Console.Error.WriteLine(ex);
            Console.Error.WriteLine("MAVIS_RUNTIME_DIAGNOSTIC=RUNNER_INPUT_OR_IO_ERROR");
            Console.Error.WriteLine("Input could not be processed; check the supported profile and input references.");
            return 2;
        }
    }

    /// <summary>Returns why legacy "recover" is refused, or null when the project is a metadata-free legacy
    /// directory or has an explicit local-PoC run marker. Managed allocation metadata without that marker never
    /// reaches local cleanup.</summary>
    public static string? LegacyRecoverBlockReason(string stateRoot, string project)
    {
        var allocation = RuntimeAllocation.ReadAllocationManifest(stateRoot, project);
        if (allocation.Error != null) return "Managed runtime allocation manifest is invalid; cleanup deferred.";
        var localMarker = RuntimeAllocation.ReadStandaloneLocalMarker(stateRoot, project);
        if (localMarker.Error != null) return "Local standalone recovery marker is invalid; cleanup deferred.";
        if (StudioActionJournal.HasCleanupDeferred(stateRoot, project) || StudioActionJournal.List(stateRoot, project).Count > 0)
            return "Managed runtime project requires managed-recover with backend cleanup authorization.";
        if (allocation.Exists && !localMarker.Exists)
            return "Managed runtime project requires managed-recover with backend cleanup authorization.";
        return null;
    }

    public static int ParseWorkerConcurrency(string? raw)
    {
        if (string.IsNullOrWhiteSpace(raw)) return 0; // 0 = uncapped elastic mode
        var trimmed = raw.Trim();
        if (string.Equals(trimmed, "auto", StringComparison.OrdinalIgnoreCase) ||
            string.Equals(trimmed, "unlimited", StringComparison.OrdinalIgnoreCase) ||
            string.Equals(trimmed, "elastic", StringComparison.OrdinalIgnoreCase))
            return 0;
        return int.TryParse(trimmed, out var parsed) ? parsed : 0;
    }

    private static async Task<string> Read(string path, int limit)
    {
        var file = new FileInfo(path);
        if (!file.Exists || file.Length > limit) throw new ArgumentException("Input size limit.");
        return await File.ReadAllTextAsync(path);
    }

    private static async Task WatchCancellation(string marker, CancellationTokenSource cancellation, CancellationToken stopping)
    {
        using var timer = new PeriodicTimer(TimeSpan.FromMilliseconds(200));
        while (await timer.WaitForNextTickAsync(stopping))
            if (File.Exists(marker)) { cancellation.Cancel(); return; }
    }
}
