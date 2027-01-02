using System.Collections.Concurrent;
using System.Diagnostics;
using System.Globalization;
using System.Net;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

namespace MAVIS.Runner;

public sealed record RuntimeRunDefinition(string SessionId, string ModelVersionId, string SourceSnapshotId,
    string ProfileVersionId, string ComposeYaml, RunnerExecutionProfile Profile, HttpScenarioDefinition Scenario,
    IReadOnlyDictionary<string, string> ConfirmedServiceMappings, string? RunConfigurationVersionId = null, string? ScenarioVersionId = null,
    string? ResourceProject = null, bool ProtectedEnvironmentAvailable = false,
    IReadOnlyList<RuntimeInfrastructureActionDefinition>? InfrastructureActions = null, bool InteractiveStudio = false);

public sealed record RuntimeInfrastructureActionDefinition(string Action, string Service, int? Replicas = null, int? CpuPercent = null, int? TargetRps = null, string? EnvKey = null, string? EnvValue = null, string? TargetImage = null);
public sealed record RuntimeInfrastructureActionResult(string Action, string Service, int ReplicasBefore, int ReplicasAfter,
    JsonObject MetricsBefore, JsonObject MetricsAfter, DateTimeOffset PerformedAt, bool Confirmed,
    string? VerificationStatus = null, IReadOnlyList<string>? Warnings = null);
public sealed record StudioAckFailureContext(string ActionId, string ExecutionStatus, int Attempts, long ElapsedMs, int? LastHttpStatus);

/// <summary>Operator-invoked local PoC adapter. Not an internet-facing arbitrary repository execution service.</summary>
public sealed class DockerComposeSession(RuntimeRunDefinition definition, string stateRoot, string collectorConfiguration,
    IDockerCommands docker, IReadOnlyDictionary<string, string>? secrets = null,
    IRuntimeLifecycleObserver? lifecycle = null, JavaRuntimeClient? studio = null,
    string? ociRuntime = null, bool writableRootfsUnderKernelSandbox = true, Action? onRemoteCancel = null,
    TimeSpan? studioAckDeliveryTimeout = null, TimeSpan? studioAckRetryDelay = null,
    Func<int, TimeSpan>? studioAckJitter = null, TimeSpan? studioActionHeartbeatInterval = null,
    bool standaloneLocalRun = false) : IRuntimeSessionBackend
{
    public string ResourceProject { get; } = RuntimeAllocation.ProjectName(definition.ResourceProject);
    public bool InteractiveStudio => definition.InteractiveStudio;
    public bool AllocationReserved { get; private set; }
    public string Stage { get; private set; } = "VALIDATE";
    public string IsolationRuntime { get; private set; } = "runc";
    public Dictionary<string, string> ActualImageIds { get; } = new(StringComparer.Ordinal);
    public bool ImageSourceCorrespondenceVerified { get; private set; }
    public bool SandboxEnforcementConfirmed { get; private set; }
    public Dictionary<string, string> DeclaredInstrumentationVersions { get; } = new(StringComparer.Ordinal);
    private string? _directory;
    private FileStream? _lease;
    private bool _resourcesMayExist;
    private readonly Dictionary<string, Uri> _endpoints = new();
    private readonly Dictionary<string, string> _studioTraceSteps = new(StringComparer.Ordinal);
    private readonly List<RuntimeInfrastructureActionResult> _observedActions = [];
    private readonly List<string> _failureDiagnostics = [];
    private static readonly TimeSpan DefaultStudioAckDeliveryTimeout = TimeSpan.FromSeconds(30);
    private static readonly TimeSpan DefaultStudioAckRetryDelay = TimeSpan.FromMilliseconds(500);
    private readonly TimeSpan _studioAckDeliveryTimeout = studioAckDeliveryTimeout is { } ackTimeout && ackTimeout > TimeSpan.Zero
        ? ackTimeout : DefaultStudioAckDeliveryTimeout;
    private readonly TimeSpan _studioAckRetryDelay = studioAckRetryDelay is { } ackRetryDelay && ackRetryDelay > TimeSpan.Zero
        ? ackRetryDelay : DefaultStudioAckRetryDelay;
    private readonly Func<int, TimeSpan> _studioAckJitter = studioAckJitter ?? DefaultAckJitter;
    private static readonly TimeSpan DefaultStudioActionHeartbeatInterval = TimeSpan.FromSeconds(10);
    private readonly TimeSpan _studioActionHeartbeatInterval = studioActionHeartbeatInterval is { } heartbeat && heartbeat > TimeSpan.Zero
        ? heartbeat : DefaultStudioActionHeartbeatInterval;
    private bool _ownershipLost;
    private bool _ownershipUncertain;
    public bool CleanupDeferred => _ownershipLost || _ownershipUncertain;
    public void NotifyOwnershipLost() => MarkOwnershipLost();
    private readonly HashSet<string> _observedActionJournalIds = new(StringComparer.Ordinal);
    private sealed record StudioActionOutcome(string Status, RuntimeInfrastructureActionResult? Result, string? ErrorCode, string? ErrorMessage);
    private sealed record PendingAcknowledgement(
        string ActionId,
        string Status,
        RuntimeInfrastructureActionResult? Result,
        string? ErrorCode,
        string? ErrorMessage,
        long StartedAtTimestamp,
        int Attempts,
        TimeSpan NextDelay,
        int? LastHttpStatus);
    private IReadOnlyList<string> _composeServices = [];
    private Dictionary<string, string> _originalPinnedImages = new(StringComparer.Ordinal);
    private readonly Dictionary<string, Dictionary<string, string>> _actionEnvOverrides = new(StringComparer.Ordinal);
    private readonly Dictionary<string, string> _actionImageOverrides = new(StringComparer.Ordinal);
    private bool _hasActionOverride;
    public IReadOnlyList<RuntimeInfrastructureActionResult> ObservedInfrastructureActions => _observedActions.AsReadOnly();
    public IReadOnlyList<string> FailureDiagnostics => _failureDiagnostics.AsReadOnly();
    public StudioAckFailureContext? LastStudioAckFailure { get; private set; }

    public async Task PrepareAndStartAsync(CancellationToken ct)
    {
        if (!Path.IsPathFullyQualified(stateRoot) || string.IsNullOrWhiteSpace(definition.SessionId) ||
            definition.Scenario.SessionId != definition.SessionId || string.IsNullOrWhiteSpace(definition.ModelVersionId) ||
            string.IsNullOrWhiteSpace(definition.SourceSnapshotId) || string.IsNullOrWhiteSpace(definition.ProfileVersionId) ||
            string.IsNullOrWhiteSpace(definition.RunConfigurationVersionId) || string.IsNullOrWhiteSpace(definition.ScenarioVersionId))
            throw new ArgumentException("Invalid session provenance or operator state root.");
        var preflight = ComposePreflight.Check(definition.ComposeYaml);
        if (!preflight.Compatible) throw new RuntimeStageException("PREFLIGHT_FAILED");
        _composeServices = preflight.Services;
        _originalPinnedImages = preflight.PinnedImages is null
            ? new Dictionary<string, string>(StringComparer.Ordinal)
            : new Dictionary<string, string>(preflight.PinnedImages, StringComparer.Ordinal);
        ValidateStudioTopology();
        var requestedRuntime = ComposeOverrideBuilder.NormalizeOciRuntime(ociRuntime);
        _ = ComposeOverrideBuilder.Build(preflight, definition.Profile, Path.Combine(Path.GetFullPath(stateRoot), "validate", "collector.yaml"), secrets,
            requestedRuntime == "auto" ? null : requestedRuntime, writableRootfsUnderKernelSandbox);
        if (!PinnedRunnerImage(definition.Profile.ScenarioRunnerImage)) throw new ArgumentException("A content-addressed scenario runner image is required.");
        new HttpScenarioRunner(allowContainerDns: true).ValidateDefinition(definition.Scenario,
            definition.Profile.Applications.ToDictionary(p => p.Key, p => new Uri($"http://{p.Key}:{p.Value.ContainerPort}")),
            secrets ?? new Dictionary<string, string>());
        Stage = "ALLOCATE";
        RuntimeAllocation.RejectLinks(stateRoot);
        var leasePath = Path.Combine(stateRoot, "runner-" + ResourceProject + ".lock");
        RuntimeAllocation.RejectLinks(leasePath);
        Directory.CreateDirectory(stateRoot);
        // Sessions are independent resources; serialize only the same resource project.
        _lease = new FileStream(leasePath, FileMode.OpenOrCreate, FileAccess.ReadWrite, FileShare.None);
        _directory = RuntimeAllocation.Reserve(Path.GetFullPath(stateRoot), ResourceProject, definition);
        AllocationReserved = true;
        // Only after Reserve truly succeeded. Managed runs never set standaloneLocalRun, so they never get a
        // local-PoC recovery marker and remain protected by backend ownership checks.
        if (standaloneLocalRun) RuntimeAllocation.MarkStandaloneLocalRun(Path.GetFullPath(stateRoot), ResourceProject);
        if (!OperatingSystem.IsWindows()) File.SetUnixFileMode(_directory, UnixFileMode.UserRead | UnixFileMode.UserWrite | UnixFileMode.UserExecute);
        var collectorPath = Path.Combine(_directory, "collector.yaml");
        Stage = "OVERRIDE";
        var tracesDir = Path.Combine(_directory, "traces");
        Directory.CreateDirectory(tracesDir);
        if (!OperatingSystem.IsWindows())
            File.SetUnixFileMode(tracesDir,
                UnixFileMode.UserRead | UnixFileMode.UserWrite | UnixFileMode.UserExecute |
                UnixFileMode.GroupRead | UnixFileMode.GroupWrite | UnixFileMode.GroupExecute |
                UnixFileMode.OtherRead | UnixFileMode.OtherWrite | UnixFileMode.OtherExecute);
        var overrides = ComposeOverrideBuilder.Build(preflight, definition.Profile, collectorPath, secrets, tracesDirectory: tracesDir);
        await File.WriteAllTextAsync(collectorPath, collectorConfiguration, ct);
        if (!OperatingSystem.IsWindows())
            File.SetUnixFileMode(collectorPath, UnixFileMode.UserRead | UnixFileMode.UserWrite | UnixFileMode.GroupRead | UnixFileMode.OtherRead);
        await File.WriteAllTextAsync(Path.Combine(_directory, "compose.yaml"), definition.ComposeYaml, ct);
        await File.WriteAllTextAsync(Path.Combine(_directory, "override.json"), overrides, ct);
        await CheckpointAsync("ALLOCATED", 1, ct);
        Stage = "DOCKER_INFO";
        var info = await docker.RunAsync(["info", "--format", "{{.OSType}}"], _directory, 10, ct);
        if (info.ExitCode != 0 || info.StandardOutput.Trim() != "linux") throw new InvalidOperationException("Linux Docker engine is unavailable.");
        IsolationRuntime = await ResolveIsolationRuntimeAsync(docker, _directory, requestedRuntime, ct);
        if (ComposeOverrideBuilder.IsKernelSandboxedRuntime(IsolationRuntime))
        {
            overrides = ComposeOverrideBuilder.Build(preflight, definition.Profile, collectorPath, secrets, IsolationRuntime, writableRootfsUnderKernelSandbox, tracesDir);
            await File.WriteAllTextAsync(Path.Combine(_directory, "override.json"), overrides, ct);
        }
        Stage = "INSTRUMENTATION_PROFILE";
        var instrumentedRuntimes = definition.Profile.Applications.Values.Select(a => a.Runtime).Where(r => r != "passthrough").Distinct().ToArray();
        if (instrumentedRuntimes.Length > 0)
        {
            var volume = await docker.RunAsync(["volume", "inspect", "--format", "{{json .Labels}}", definition.Profile.InstrumentationVolume], _directory, 10, ct);
            if (volume.ExitCode != 0) throw new RuntimeStageException("INSTRUMENTATION_BUNDLE_UNAVAILABLE");
            using var labels = JsonDocument.Parse(volume.StandardOutput);
            foreach (var runtime in instrumentedRuntimes)
            {
                var isJava = runtime == "java";
                var label = runtime == "dotnet8-linux-x64-musl" ? "mavis.dotnet.musl.version"
                    : isJava ? "mavis.java.version" : "mavis.dotnet.version";
                var expected = isJava ? definition.Profile.JavaInstrumentationVersion : definition.Profile.DotnetInstrumentationVersion;
                if (string.IsNullOrWhiteSpace(expected) || !labels.RootElement.TryGetProperty(label, out var actual) || actual.GetString() != expected)
                    throw new RuntimeStageException("INSTRUMENTATION_VERSION_MISMATCH");
                DeclaredInstrumentationVersions[isJava ? "java" : "dotnet"] = expected;
            }
        }
        Stage = "IMAGE_AVAILABILITY";
        if (preflight.PinnedImages is not null)
        {
            var shaPinned = preflight.PinnedImages
                .Where(pair => pair.Value.StartsWith("sha256:", StringComparison.Ordinal))
                .ToArray();
            if (shaPinned.Length > 0)
            {
                var availabilityResults = await Task.WhenAll(
                    shaPinned.Select(pair => docker.RunAsync(["image", "inspect", "--format", "{{.Id}}", pair.Value], _directory, 10, ct)));
                for (var i = 0; i < shaPinned.Length; i++)
                {
                    var localImg = availabilityResults[i];
                    if (localImg.ExitCode != 0 || !localImg.StandardOutput.Trim().StartsWith("sha256:", StringComparison.Ordinal))
                        throw new RuntimeStageException(DiagnosticCode("LOCAL_IMAGE_MISSING", shaPinned[i].Key));
                }
            }
        }
        _resourcesMayExist = true; // Even a failed `up` may allocate partial resources.
        Stage = "DOCKER_UP";
        using var startupCts = CancellationTokenSource.CreateLinkedTokenSource(ct);
        using var cancelWatcherStop = new CancellationTokenSource();
        var cancelWatcher = WatchRemoteCancelDuringStartupAsync(startupCts, cancelWatcherStop.Token);
        try
        {
            try
            {
                await Require(["up", "--detach", "--wait", "--wait-timeout",
                    Math.Clamp(definition.Profile.TimeoutSeconds, 1, 300).ToString(System.Globalization.CultureInfo.InvariantCulture)], startupCts.Token);
            }
            catch (RuntimeStageException ex) when (ex.Code == "DOCKER_UP_CONTAINER_EXITED" && !ct.IsCancellationRequested && !startupCts.Token.IsCancellationRequested)
            {
                // Transient startup exits (e.g. a sandbox broker exiting during first-boot init while a previous
                // session is still tearing down on a small host) often succeed on a second converge: `up` is
                // idempotent and recreates/restarts exited containers. Retry exactly once; persistent exits
                // still fail with the same diagnostics as before.
                RecordDiagnostic("DOCKER_UP_RETRY_AFTER_CONTAINER_EXIT");
                await Task.Delay(5000, startupCts.Token);
                await Require(["up", "--detach", "--wait", "--wait-timeout",
                    Math.Clamp(definition.Profile.TimeoutSeconds, 1, 300).ToString(System.Globalization.CultureInfo.InvariantCulture)], startupCts.Token);
            }
        }
        catch (Exception error) when (error is RuntimeStageException or OperationCanceledException)
        {
            // Startup cancellation must not discard logs before the lifecycle tears down containers.
            using var diagnostics = new CancellationTokenSource(TimeSpan.FromSeconds(15));
            await CaptureFailureDiagnosticsAsync(preflight.Services, diagnostics.Token);
            throw;
        }
        finally
        {
            cancelWatcherStop.Cancel();
            try { await cancelWatcher; } catch (OperationCanceledException) { }
        }
        Stage = "IMAGE_PROVENANCE";
        var orderedServices = preflight.Services.Append("mavis-collector").ToArray();
        var psAll = await Require(["ps", "--all", "--format", "{{.Service}}|{{.ID}}"], ct);
        var idsByService = new Dictionary<string, List<string>>(StringComparer.Ordinal);
        foreach (var rawLine in psAll.StandardOutput.Split(['\r', '\n'], StringSplitOptions.RemoveEmptyEntries))
        {
            var parts = rawLine.Split('|', 2);
            if (parts.Length != 2) continue;
            var svcName = parts[0].Trim();
            var containerId = parts[1].Trim();
            if (string.IsNullOrEmpty(svcName) || string.IsNullOrEmpty(containerId)) continue;
            if (!idsByService.TryGetValue(svcName, out var list))
            {
                list = [];
                idsByService[svcName] = list;
            }
            list.Add(containerId);
        }
        var orderedShortIds = new string[orderedServices.Length];
        var requestedByService = new Dictionary<string, string>(StringComparer.Ordinal);
        var imageRefsToResolve = new List<string>();
        var seenImageRefs = new HashSet<string>(StringComparer.Ordinal);
        for (var i = 0; i < orderedServices.Length; i++)
        {
            var service = orderedServices[i];
            if (!idsByService.TryGetValue(service, out var ids) || ids.Count != 1)
                throw new RuntimeStageException("INVALID_CONTAINER_ID");
            var shortId = ids[0];
            if (shortId.Length is < 12 or > 64 || !shortId.All(Uri.IsHexDigit))
                throw new RuntimeStageException("INVALID_CONTAINER_ID");
            orderedShortIds[i] = shortId;
            var requested = service == "mavis-collector"
                ? definition.Profile.CollectorImage
                : preflight.PinnedImages?.GetValueOrDefault(service);
            if (requested is null) throw new RuntimeStageException("IMAGE_SOURCE_CORRESPONDENCE_UNCONFIRMED");
            requestedByService[service] = requested;
            if (!requested.StartsWith("sha256:", StringComparison.Ordinal) && seenImageRefs.Add(requested))
                imageRefsToResolve.Add(requested);
        }
        // Registry pins identify manifests. Docker reports a config image ID on each container.
        // Batch container inspect, image digest resolution, and internal network verification concurrently.
        var inspectTask = docker.RunAsync(
            new[] { "inspect", "--format", "{{.Id}}|{{.Image}}|{{json .HostConfig}}" }.Concat(orderedShortIds).ToArray(),
            _directory, 15, ct);
        var imageTasks = imageRefsToResolve
            .Select(req => docker.RunAsync(["image", "inspect", "--format", "{{.Id}}", req], _directory, 10, ct))
            .ToArray();
        var networkTask = docker.RunAsync(["network", "inspect", ResourceProject + "_default", "--format", "{{.Internal}}"], _directory, 10, ct);
        await Task.WhenAll(new Task[] { inspectTask, networkTask }.Concat(imageTasks));

        var resolvedExpectedImage = new Dictionary<string, string>(StringComparer.Ordinal);
        for (var i = 0; i < imageRefsToResolve.Count; i++)
        {
            var imageResult = imageTasks[i].Result;
            var resolvedId = imageResult.StandardOutput.Trim();
            if (imageResult.ExitCode != 0 || !resolvedId.StartsWith("sha256:", StringComparison.Ordinal))
                throw new RuntimeStageException("IMAGE_PROVENANCE_UNAVAILABLE");
            resolvedExpectedImage[imageRefsToResolve[i]] = resolvedId;
        }

        var inspectResult = inspectTask.Result;
        if (inspectResult.ExitCode != 0)
            throw new RuntimeStageException("IMAGE_PROVENANCE_UNAVAILABLE");
        var inspectLines = inspectResult.StandardOutput.Split(['\r', '\n'], StringSplitOptions.RemoveEmptyEntries);
        if (inspectLines.Length != orderedServices.Length)
            throw new RuntimeStageException("IMAGE_PROVENANCE_UNAVAILABLE");
        for (var i = 0; i < orderedServices.Length; i++)
        {
            var service = orderedServices[i];
            var shortId = orderedShortIds[i];
            var parts = inspectLines[i].Split('|', 3);
            if (parts.Length != 3) throw new RuntimeStageException("IMAGE_PROVENANCE_UNAVAILABLE");
            var fullId = parts[0].Trim();
            if (fullId.Length != 64 || !fullId.All(Uri.IsHexDigit) || !fullId.StartsWith(shortId, StringComparison.OrdinalIgnoreCase))
                throw new RuntimeStageException("INVALID_CONTAINER_ID");
            var actualImage = parts[1].Trim();
            if (!actualImage.StartsWith("sha256:", StringComparison.Ordinal))
                throw new RuntimeStageException("IMAGE_PROVENANCE_UNAVAILABLE");
            ActualImageIds[service] = actualImage;
            var requested = requestedByService[service];
            var expectedImageId = requested.StartsWith("sha256:", StringComparison.Ordinal)
                ? requested
                : resolvedExpectedImage[requested];
            if (!StringComparer.Ordinal.Equals(expectedImageId, actualImage))
                throw new RuntimeStageException("IMAGE_ID_MISMATCH");
            JsonDocument host;
            try { host = JsonDocument.Parse(parts[2]); }
            catch (JsonException) { throw new RuntimeStageException("SANDBOX_ENFORCEMENT_UNCONFIRMED"); }
            using (host)
            {
                var settings = host.RootElement;
                var memory = service == "mavis-collector" ? Math.Clamp(definition.Profile.CollectorMemoryMiB, 64, 512) : definition.Profile.MemoryMiB;
                var cpus = service == "mavis-collector" ? Math.Clamp(double.IsFinite(definition.Profile.CollectorCpus) ? definition.Profile.CollectorCpus : 1.0, 0.1, 2.0) : definition.Profile.Cpus;
                var pids = service == "mavis-collector" ? 64 : 256;
                // Infrastructure services (!Applications) explicitly receive read_only=false in ComposeOverrideBuilder
                // so postgres/redis/kafka-native can initialize their data/config dirs under runc; application services
                // and mavis-collector remain read-only under runc.
                var isInfraService = service != "mavis-collector" && !definition.Profile.Applications.ContainsKey(service);
                var workloadUsesKernelSandbox = service != "mavis-collector" && ComposeOverrideBuilder.IsKernelSandboxedRuntime(IsolationRuntime);
                var expectReadonlyRootfs = service == "mavis-collector"
                    || (!isInfraService && !(workloadUsesKernelSandbox && writableRootfsUnderKernelSandbox));
                if (settings.GetProperty("Privileged").GetBoolean() ||
                    (expectReadonlyRootfs && !settings.GetProperty("ReadonlyRootfs").GetBoolean()) ||
                    (workloadUsesKernelSandbox && (!settings.TryGetProperty("Runtime", out var actualRuntime) ||
                        !StringComparer.Ordinal.Equals(actualRuntime.GetString(), IsolationRuntime))) ||
                    settings.GetProperty("Memory").GetInt64() != memory * 1024L * 1024L ||
                    settings.GetProperty("NanoCpus").GetInt64() != (long)Math.Round(cpus * 1_000_000_000.0) ||
                    settings.GetProperty("PidsLimit").GetInt64() != pids ||
                    !settings.GetProperty("CapDrop").EnumerateArray().Any(c => c.GetString() == "ALL") ||
                    !settings.GetProperty("SecurityOpt").EnumerateArray().Any(c => c.GetString()?.StartsWith("no-new-privileges", StringComparison.Ordinal) == true))
                    throw new RuntimeStageException("SANDBOX_ENFORCEMENT_UNCONFIRMED");
            }
        }
        var network = networkTask.Result;
        if (network.ExitCode != 0 || network.StandardOutput.Trim() != "true") throw new RuntimeStageException("INTERNAL_NETWORK_UNCONFIRMED");
        ImageSourceCorrespondenceVerified = true;
        SandboxEnforcementConfirmed = true;
        foreach (var app in definition.Profile.Applications)
            _endpoints[app.Key] = new Uri($"http://{app.Key}:{app.Value.ContainerPort}");
        _endpoints["mavis-collector"] = new Uri("http://mavis-collector:13133");

    }

    public async Task WaitUntilReadyAsync(CancellationToken ct)
    {
        Stage = "READINESS";
        var steps = definition.Profile.Applications.Select(p => new HttpScenarioStep(p.Key, p.Key, "GET", p.Value.ReadinessPath, 200, AllowClientError: p.Value.AllowClientErrorReadiness))
            .Append(new("collector", "mavis-collector", "GET", "/", 200)).ToArray();
        var probe = new HttpScenarioDefinition("readiness", steps, Math.Clamp(definition.Profile.TimeoutSeconds, 15, 60));
        HttpScenarioOutcome? lastResult = null;
        using var readinessCts = CancellationTokenSource.CreateLinkedTokenSource(ct);
        using var cancelWatcherStop = new CancellationTokenSource();
        var cancelWatcher = WatchRemoteCancelDuringStartupAsync(readinessCts, cancelWatcherStop.Token);
        var effectiveCt = readinessCts.Token;
        try
        {
            for (var attempt = 0; attempt < 120; attempt++)
            {
                effectiveCt.ThrowIfCancellationRequested();
                HttpScenarioOutcome? result = null;
                try
                {
                    result = await RunInsideNetwork(probe, _endpoints, new Dictionary<string, string>(), effectiveCt);
                }
                catch (OperationCanceledException) when (!effectiveCt.IsCancellationRequested)
                {
                    // A probe can time out while Docker is still warming up. The session deadline still applies.
                    if (!await ScenarioContainerCleanup.RemoveAsync(docker, _directory!, ResourceProject, effectiveCt))
                        throw new RuntimeStageException("READINESS_PROBE_CLEANUP_UNCONFIRMED");
                }

                if (result is not null) lastResult = result;
                if (result?.Status == "Passed")
                {
                    if (definition.Profile.SeedHook is { } seed)
                        await ExecuteSeedHookAsync(seed, effectiveCt);
                    if (definition.InteractiveStudio && definition.Profile.StudioTopology is { } topology)
                    {
                        var stopped = topology.Blocks.Where(block => block.InitiallyStopped).Select(block => block.Service)
                            .Concat(topology.Connections.Where(link => link.InitiallyStopped).Select(link => link.ControllerService))
                            .ToArray();
                        if (stopped.Length > 0)
                            await Require(new[] { "stop", "--timeout", "5" }.Concat(stopped).ToArray(), effectiveCt);
                    }
                    if (definition.InteractiveStudio && definition.Profile.InitialCpuLimits is { Count: > 0 } cpuLimits)
                    {
                        // Apply initial CPU limits after JVM/app readiness & HostConfig provenance check so startup never stalls.
                        foreach (var (svc, pct) in cpuLimits)
                        {
                            if (pct is < 10 or >= 100 || !definition.Profile.Applications.ContainsKey(svc)) continue;
                            var state = await ReadServiceState(svc, effectiveCt);
                            if (state.runningIds.Length == 0) continue;
                            var observation = await ApplyAndVerifyCpuQuotaAsync(svc, pct, state.runningIds, effectiveCt);
                            if (!observation.Verified)
                                throw new RuntimeStageException(observation.Error == "DOCKER_UPDATE_FAILED"
                                    ? "DOCKER_UPDATE_FAILED" : "CPU_QUOTA_NOT_VERIFIED");
                            _activeCpuLimits[svc] = pct;
                            _cpuQuotaObservations[svc] = observation;
                        }
                    }
                    await CheckpointAsync("RUNNING", 2, effectiveCt);
                    // Do not publish telemetry here: the lifecycle runs the initial baseline scenario before
                    // ExecuteInfrastructureActionsAsync, so a frame from readiness would precede baseline evidence.
                    return;
                }
                await Task.Delay(500, effectiveCt);
            }
        }
        catch (OperationCanceledException) when (effectiveCt.IsCancellationRequested)
        {
            // The session deadline usually ends readiness; still record which probe failed and why, then rethrow.
            RecordReadinessFailures(lastResult);
            using var diagnostics = new CancellationTokenSource(TimeSpan.FromSeconds(15));
            await CaptureFailureDiagnosticsAsync(_composeServices.Count > 0 ? _composeServices : definition.Profile.Applications.Keys, diagnostics.Token);
            throw;
        }
        finally
        {
            cancelWatcherStop.Cancel();
            try { await cancelWatcher; } catch (OperationCanceledException) { }
        }
        RecordReadinessFailures(lastResult);
        await CaptureFailureDiagnosticsAsync(_composeServices.Count > 0 ? _composeServices : definition.Profile.Applications.Keys, ct);
        throw new RuntimeStageException("READINESS_NOT_CONFIRMED");
    }

    private void RecordReadinessFailures(HttpScenarioOutcome? lastResult)
    {
        if (lastResult?.Steps is null)
        {
            RecordDiagnostic("READINESS_NO_PROBE_RESULT");
            return;
        }
        foreach (var failed in lastResult.Steps.Where(step => step.Status != "Passed"))
        {
            var suffix = failed.StatusCode is int statusCode ? "HTTP_" + statusCode : "UNREACHABLE";
            RecordDiagnostic(DiagnosticCode("READINESS_FAILED", failed.StepId, suffix));
        }
    }

    public async Task<HttpScenarioOutcome> ExecuteScenarioAsync(CancellationToken ct)
    {
        Stage = "SCENARIO";
        _scenario = await ExecuteWorkloadAsync(ct);
        RememberTraceSteps(_scenario);
        return _scenario;
    }

    private Task<HttpScenarioOutcome> ExecuteWorkloadAsync(CancellationToken ct) =>
        RunInsideNetwork(definition.Scenario, _endpoints.Where(p => p.Key != "mavis-collector").ToDictionary(),
            secrets ?? new Dictionary<string, string>(), ct);

    private void ValidateStudioTopology()
    {
        if (definition.Profile.StudioTopology is not { } topology) return;
        if (!definition.InteractiveStudio || topology.Version != 1 || topology.Blocks is null ||
            topology.Connections is null || topology.Blocks.Count is < 1 or > 10 || topology.Connections.Count > 20)
            throw new ArgumentException("Invalid prepared Studio topology.");
        var blocks = new HashSet<string>(StringComparer.Ordinal);
        foreach (var block in topology.Blocks)
            if (block is null || !definition.Profile.Applications.ContainsKey(block.Service) ||
                !definition.ConfirmedServiceMappings.ContainsKey(block.Service) ||
                string.IsNullOrWhiteSpace(block.Label) || block.Label.Length > 64 || !blocks.Add(block.Service))
                throw new ArgumentException("Invalid prepared Studio block.");
        var controllers = new HashSet<string>(StringComparer.Ordinal);
        var pairs = new HashSet<(string, string)>();
        foreach (var connection in topology.Connections)
            if (connection is null || !blocks.Contains(connection.From) || !blocks.Contains(connection.To) ||
                connection.From == connection.To || blocks.Contains(connection.ControllerService) ||
                !definition.Profile.Applications.ContainsKey(connection.ControllerService) ||
                !definition.ConfirmedServiceMappings.ContainsKey(connection.ControllerService) ||
                string.IsNullOrWhiteSpace(connection.Protocol) || connection.Protocol.Length > 32 ||
                !controllers.Add(connection.ControllerService) || !pairs.Add((connection.From, connection.To)))
                throw new ArgumentException("Invalid prepared Studio connection.");
    }

    public async Task<IReadOnlyList<RuntimeInfrastructureActionResult>> ExecuteInfrastructureActionsAsync(CancellationToken ct)
    {
        if (definition.InteractiveStudio) {
            if (studio is null) throw new RuntimeStageException("STUDIO_REQUIRES_MANAGED_RUNNER");
            // Fast first frame after the initial baseline scenario: only `compose ps` (no docker stats / logs / trace
            // sweep) so the UI gets observedAt quickly without publishing pre-baseline state. The regular telemetry loop
            // fills metrics/traces moments later.
            await PublishFastStudioBaselineSafeAsync(ct);
            using var telemetryStop = CancellationTokenSource.CreateLinkedTokenSource(ct);
            var probeName = ResourceProject + "-probe";
            _currentProbeRps = Math.Clamp(definition.Profile.ProbeRps, 1, 50);
            var probeHandle = await StartLiveProbeAsync(probeName, telemetryStop.Token);
            _probeStream = probeHandle as ILineStreamHandle;
            var telemetryLoop = RunTelemetryLoopAsync(telemetryStop.Token);
            _ = RunLiveTraceLoopAsync(telemetryStop.Token);
            var snapshotLoop = RunServiceSnapshotLoopAsync(telemetryStop.Token);
            PendingAcknowledgement? pendingAck = null;
            LastStudioAckFailure = null;
            try {
                var consecutivePollErrors = 0;
                while (true) {
                    ct.ThrowIfCancellationRequested();
                    Stage = "STUDIO_LOOP";
                    if (pendingAck is not null)
                    {
                        await DeliverPendingAcknowledgementAsync(pendingAck, ct);
                        pendingAck = null;
                        _forceTraceRefresh = true;
                        await PublishStudioTelemetrySafeAsync(ct);
                        continue;
                    }
                    JavaRuntimeClient.StudioPoll command;
                    try {
                        command = await studio.NextStudioCommandAsync(definition.SessionId, ResourceProject, ct);
                        consecutivePollErrors = 0;
                    } catch (RunnerOwnershipLostException) {
                        MarkOwnershipLost();
                        throw;
                    } catch (Exception) when (!ct.IsCancellationRequested && ++consecutivePollErrors <= 5) {
                        var retryDelayMs = Math.Min(1000 * (1 << (consecutivePollErrors - 1)), 8000);
                        await Task.Delay(retryDelayMs, ct);
                        continue;
                    }
                    if (command.CancelRequested)
                    {
                        onRemoteCancel?.Invoke();
                        ct.ThrowIfCancellationRequested();
                        throw new OperationCanceledException(ct);
                    }
                    if (command.FinishRequested)
                    {
                        if (StudioActionJournal.Unresolved(stateRoot, ResourceProject, definition.SessionId).Count > 0)
                            throw new RuntimeStageException("ACTION_RECOVERY_REQUIRED");
                        var replayAck = StudioActionJournal.List(stateRoot, ResourceProject, definition.SessionId)
                            .FirstOrDefault(entry => entry.Phase == StudioActionJournal.AckPending);
                        if (replayAck is not null)
                        {
                            if (replayAck.Result is not null) AddObservedRecovered(replayAck.ActionId, replayAck.Result);
                            pendingAck = new PendingAcknowledgement(replayAck.ActionId,
                                replayAck.Status ?? (replayAck.Result?.Confirmed == true ? "CONFIRMED" : "FAILED"),
                                replayAck.Result, replayAck.ErrorCode, replayAck.ErrorMessage,
                                Stopwatch.GetTimestamp(), 0, TimeSpan.Zero, null);
                            continue;
                        }
                        return _observedActions.ToArray();
                    }
                    if (command.Command is null)
                    {
                        var replayAck = StudioActionJournal.List(stateRoot, ResourceProject, definition.SessionId)
                            .FirstOrDefault(entry => entry.Phase == StudioActionJournal.AckPending);
                        if (replayAck is not null)
                        {
                            if (replayAck.Result is not null) AddObservedRecovered(replayAck.ActionId, replayAck.Result);
                            pendingAck = new PendingAcknowledgement(replayAck.ActionId,
                                replayAck.Status ?? (replayAck.Result?.Confirmed == true ? "CONFIRMED" : "FAILED"),
                                replayAck.Result, replayAck.ErrorCode, replayAck.ErrorMessage,
                                Stopwatch.GetTimestamp(), 0, TimeSpan.Zero, null);
                            continue;
                        }
                        await Task.Delay(400, ct);
                        continue;
                    }
                    var item = command.Command;
                    var outstandingAck = StudioActionJournal.List(stateRoot, ResourceProject, definition.SessionId)
                        .FirstOrDefault(entry => entry.Phase == StudioActionJournal.AckPending && entry.ActionId != item.ActionId);
                    if (outstandingAck is not null)
                    {
                        if (outstandingAck.Result is not null) AddObservedRecovered(outstandingAck.ActionId, outstandingAck.Result);
                        pendingAck = new PendingAcknowledgement(outstandingAck.ActionId,
                            outstandingAck.Status ?? (outstandingAck.Result?.Confirmed == true ? "CONFIRMED" : "FAILED"),
                            outstandingAck.Result, outstandingAck.ErrorCode, outstandingAck.ErrorMessage,
                            Stopwatch.GetTimestamp(), 0, TimeSpan.Zero, null);
                        continue;
                    }
                    var itemDef = new RuntimeInfrastructureActionDefinition(item.Action, item.Service, item.Replicas,
                        item.CpuPercent, item.TargetRps, item.EnvKey, item.EnvValue, item.TargetImage);
                    var resultCount = _observedActions.Count;
                    StudioActionOutcome outcome;
                    try
                    {
                        if (_ownershipLost) throw new RuntimeStageException("RUNNER_OWNERSHIP_LOST");
                        var existing = StudioActionJournal.TryRead(stateRoot, definition.SessionId, ResourceProject, item.ActionId);
                        if (existing is not null)
                        {
                            outcome = await ReplayOrReconcileStudioActionAsync(item, itemDef, existing, ct);
                        }
                        else
                        {
                            if (StudioActionJournal.Unresolved(stateRoot, ResourceProject, definition.SessionId, excludingActionId: item.ActionId).Count > 0)
                                throw new RuntimeStageException("ACTION_RECOVERY_REQUIRED");
                            try
                            {
                                Stage = "INFRASTRUCTURE_" + (itemDef.Action ?? "").Trim().ToUpperInvariant();
                                await ExecuteActionsAsync([itemDef], ct, item.ActionId, item.RequestedAt, DateTimeOffset.UtcNow);
                                var executed = _observedActions.Last();
                                outcome = new(executed.Confirmed ? "CONFIRMED" : "FAILED", executed,
                                    executed.Confirmed ? null : CpuQuotaErrorCode(executed) ?? "DOCKER_UPDATE_FAILED",
                                    executed.Confirmed ? null : "Studio infrastructure action completed without confirmation.");
                            }
                            catch (RuntimeStageException ex) when (!ct.IsCancellationRequested)
                            {
                                var observed = _observedActions.Count > resultCount ? _observedActions.Last() : null;
                                outcome = new("FAILED", observed, ex.Code, ex.Code);
                            }
                            catch (Exception ex) when (!ct.IsCancellationRequested && (ex is OperationCanceledException || ex is TimeoutException))
                            {
                                var observed = _observedActions.Count > resultCount ? _observedActions.Last() : null;
                                outcome = new("FAILED", observed, "ACTION_TIMEOUT", "Studio infrastructure action timed out.");
                            }
                            catch (Exception) when (!ct.IsCancellationRequested)
                            {
                                // Any single action failure (command timeout, bad probe output) is acknowledged, not fatal to the session.
                                var observed = _observedActions.Count > resultCount ? _observedActions.Last() : null;
                                outcome = new("FAILED", observed, "DOCKER_ACTION_FAILED", "Studio infrastructure action failed on Runner.");
                            }
                        }
                    }
                    catch (RunnerOwnershipLostException)
                    {
                        MarkOwnershipLost();
                        throw;
                    }
                    catch (RuntimeStageException ex) when (!ct.IsCancellationRequested)
                    {
                        // Reusing an actionId with different command content is a journal tampering/contract failure:
                        // never rewrite the stored outcome or send a conflicting ACK.
                        if (ex.Code == "STUDIO_ACTION_ID_CONFLICT") throw;
                        var observed = _observedActions.Count > resultCount ? _observedActions.Last() : null;
                        outcome = new("FAILED", observed, ex.Code, ex.Code);
                    }
                    catch (Exception) when (!ct.IsCancellationRequested)
                    {
                        var observed = _observedActions.Count > resultCount ? _observedActions.Last() : null;
                        outcome = new("FAILED", observed, "DOCKER_ACTION_FAILED", "Studio infrastructure action failed on Runner.");
                    }
                    finally
                    {
                        Stage = "STUDIO_LOOP";
                    }
                    if (outcome.ErrorCode == "RUNNER_OWNERSHIP_LOST") _ownershipLost = true;
                    if (_ownershipLost) throw new RuntimeStageException("RUNNER_OWNERSHIP_LOST");
                    await PersistStudioActionOutcomeAsync(item.ActionId, outcome, ct);
                    var result = outcome.Result;
                    var status = outcome.Status;
                    var errorCode = outcome.ErrorCode;
                    var errorMessage = outcome.ErrorMessage;
                    var startedAt = Stopwatch.GetTimestamp();
                    var firstRemaining = _studioAckDeliveryTimeout - Stopwatch.GetElapsedTime(startedAt);
                    if (firstRemaining <= TimeSpan.Zero)
                    {
                        RecordAckFailureContext(item.ActionId, status, null, contractRejected: false, attempts: 1, TimeSpan.Zero);
                        throw new RuntimeStageException("ACK_DELIVERY_FAILED");
                    }
                    var ack = await AcknowledgeWithinBudgetAsync(item.ActionId, status, result, errorCode, errorMessage, firstRemaining, ct);
                    var firstElapsed = Stopwatch.GetElapsedTime(startedAt);
                    if (ack is null)
                    {
                        RecordAckFailureContext(item.ActionId, status, null, contractRejected: false, attempts: 1, firstElapsed);
                        throw new RuntimeStageException("ACK_DELIVERY_FAILED");
                    }
                    if (ack.Delivered)
                    {
                        // Publish the post-action frame before polling the next command or finishRequested so no action's state is lost.
                        TryMarkActionAcked(item.ActionId);
                        _forceTraceRefresh = true;
                        await PublishStudioTelemetrySafeAsync(ct);
                    }
                    else if (!ack.Retryable)
                    {
                        RecordAckFailureContext(item.ActionId, status, ack.HttpStatus, contractRejected: true, attempts: 1, firstElapsed);
                        throw new RuntimeStageException("ACK_DELIVERY_FAILED");
                    }
                    else if (firstElapsed >= _studioAckDeliveryTimeout)
                    {
                        RecordAckFailureContext(item.ActionId, status, ack.HttpStatus, contractRejected: false, attempts: 1, firstElapsed);
                        throw new RuntimeStageException("ACK_DELIVERY_FAILED");
                    }
                    else
                    {
                        pendingAck = new PendingAcknowledgement(item.ActionId, status, result, errorCode, errorMessage,
                            startedAt, 1, AckRetryDelay(_studioAckRetryDelay, 1, ack.RetryAfter, _studioAckJitter), ack.HttpStatus);
                    }
                }
            } finally {
                _probeStream = null;
                telemetryStop.Cancel();
                try { await telemetryLoop; } catch (OperationCanceledException) { }
                try { await snapshotLoop; } catch (OperationCanceledException) { }
                if (probeHandle is not null)
                {
                    try { await probeHandle.DisposeAsync(); } catch { }
                    try
                    {
                        using var rmCts = new CancellationTokenSource(TimeSpan.FromSeconds(5));
                        await docker.RunAsync(["rm", "--force", probeName], _directory!, 5, rmCts.Token);
                    }
                    catch { }
                }
            }
        }
        return await ExecuteActionsAsync(definition.InfrastructureActions ?? [], ct);
    }

    private async Task<JavaRuntimeClient.StudioAckResult> AcknowledgeActionSafeAsync(string actionId, string status,
        RuntimeInfrastructureActionResult? result, string? errorCode, string? errorMessage, CancellationToken ct)
    {
        if (studio is null) return new JavaRuntimeClient.StudioAckResult(true, false, null, null);
        return await studio.TryAcknowledgeStudioActionAsync(definition.SessionId, ResourceProject, actionId, status, result,
            errorCode, errorMessage, ct);
    }

    private static string? CpuQuotaErrorCode(RuntimeInfrastructureActionResult result)
    {
        try
        {
            return result.MetricsAfter.TryGetPropertyValue("cpuQuotaError", out var errorNode)
                ? errorNode?.GetValue<string>()
                : null;
        }
        catch (Exception) { return null; }
    }

    private async Task<JavaRuntimeClient.StudioAckResult?> AcknowledgeWithinBudgetAsync(
        string actionId, string status, RuntimeInfrastructureActionResult? result, string? errorCode, string? errorMessage,
        TimeSpan budget, CancellationToken ct)
    {
        using var attemptCts = CancellationTokenSource.CreateLinkedTokenSource(ct);
        attemptCts.CancelAfter(budget);
        var remoteSignal = new TaskCompletionSource<bool>(TaskCreationOptions.RunContinuationsAsynchronously);
        using var watchStop = CancellationTokenSource.CreateLinkedTokenSource(ct);
        var watcher = studio is null
            ? Task.CompletedTask
            : WatchStudioCancelDuringAttemptAsync(attemptCts, remoteSignal, watchStop.Token);
        try
        {
            JavaRuntimeClient.StudioAckResult ack;
            try
            {
                ack = await WaitWithBudgetAsync(
                    AcknowledgeActionSafeAsync(actionId, status, result, errorCode, errorMessage, attemptCts.Token),
                    attemptCts.Token);
            }
            catch (RunnerOwnershipLostException)
            {
                MarkOwnershipLost();
                throw;
            }
            catch (OperationCanceledException) when (ct.IsCancellationRequested)
            {
                if (_ownershipLost) throw new RunnerOwnershipLostException("Runner lease lost while acknowledging Studio action.", 409);
                throw;
            }
            catch (OperationCanceledException)
            {
                if (_ownershipLost) throw new RunnerOwnershipLostException("Runner lease lost while acknowledging Studio action.", 409);
                if (remoteSignal.Task.IsCompletedSuccessfully)
                {
                    onRemoteCancel?.Invoke();
                    throw new OperationCanceledException(ct);
                }
                return null;
            }
            if (_ownershipLost) throw new RunnerOwnershipLostException("Runner lease lost while acknowledging Studio action.", 409);
            if (remoteSignal.Task.IsCompletedSuccessfully)
            {
                onRemoteCancel?.Invoke();
                throw new OperationCanceledException(ct);
            }
            return ack;
        }
        finally
        {
            watchStop.Cancel();
            try { await watcher; } catch (OperationCanceledException) { } catch (Exception) { }
        }
    }

    private async Task DeliverPendingAcknowledgementAsync(PendingAcknowledgement pending, CancellationToken ct)
    {
        while (true)
        {
            ct.ThrowIfCancellationRequested();
            if (_ownershipLost) throw new RunnerOwnershipLostException("Runner lease lost before pending ACK replay.", 409);
            var elapsed = Stopwatch.GetElapsedTime(pending.StartedAtTimestamp);
            var remaining = _studioAckDeliveryTimeout - elapsed;
            if (remaining <= TimeSpan.Zero)
            {
                RecordAckFailureContext(pending.ActionId, pending.Status, pending.LastHttpStatus,
                    contractRejected: false, attempts: pending.Attempts, elapsed);
                throw new RuntimeStageException("ACK_DELIVERY_FAILED");
            }
            if (pending.NextDelay >= remaining)
            {
                // The server-requested delay/backoff cannot fit before the ACK deadline. Never retry early:
                // observe cancellation while waiting out the remaining budget, then fail at the deadline.
                while (true)
                {
                    ct.ThrowIfCancellationRequested();
                    var left = _studioAckDeliveryTimeout - Stopwatch.GetElapsedTime(pending.StartedAtTimestamp);
                    if (left <= TimeSpan.Zero) break;
                    var cancelSeen = await WaitForRetryWindowWithCancelProbeAsync(left, ct);
                    if (cancelSeen)
                    {
                        onRemoteCancel?.Invoke();
                        throw new OperationCanceledException(ct);
                    }
                }
                ct.ThrowIfCancellationRequested();
                elapsed = Stopwatch.GetElapsedTime(pending.StartedAtTimestamp);
                RecordAckFailureContext(pending.ActionId, pending.Status, pending.LastHttpStatus,
                    contractRejected: false, attempts: pending.Attempts, elapsed);
                throw new RuntimeStageException("ACK_DELIVERY_FAILED");
            }
            var wait = pending.NextDelay;
            if (wait > TimeSpan.Zero)
            {
                var waitStarted = Stopwatch.GetTimestamp();
                var cancelled = await WaitForRetryWindowWithCancelProbeAsync(wait, ct);
                if (cancelled)
                {
                    onRemoteCancel?.Invoke();
                    throw new OperationCanceledException(ct);
                }
                // Monotonic floor: a timer that wakes a millisecond early must never retry before the
                // server's Retry-After target or the computed backoff.
                while (Stopwatch.GetElapsedTime(waitStarted) < wait)
                {
                    ct.ThrowIfCancellationRequested();
                    var residual = wait - Stopwatch.GetElapsedTime(waitStarted);
                    if (residual <= TimeSpan.Zero) break;
                    await Task.Delay(residual, ct);
                }
            }
            ct.ThrowIfCancellationRequested();
            elapsed = Stopwatch.GetElapsedTime(pending.StartedAtTimestamp);
            remaining = _studioAckDeliveryTimeout - elapsed;
            if (remaining <= TimeSpan.Zero)
            {
                // A remote cancel can arrive while the retry delay is elapsing. Give that
                // cancellation one final chance to win the race with the delivery deadline;
                // otherwise callers observe ACK_DELIVERY_FAILED instead of cancellation.
                if (await TryDetectRemoteCancelBeforeAckFailureAsync(ct))
                {
                    onRemoteCancel?.Invoke();
                    throw new OperationCanceledException(ct);
                }
                RecordAckFailureContext(pending.ActionId, pending.Status, pending.LastHttpStatus,
                    contractRejected: false, attempts: pending.Attempts, elapsed);
                throw new RuntimeStageException("ACK_DELIVERY_FAILED");
            }
            var attemptsThisRound = pending.Attempts + 1;
            var ack = await AcknowledgeWithinBudgetAsync(pending.ActionId, pending.Status, pending.Result,
                pending.ErrorCode, pending.ErrorMessage, remaining, ct);
            elapsed = Stopwatch.GetElapsedTime(pending.StartedAtTimestamp);
            if (ack is null)
            {
                RecordAckFailureContext(pending.ActionId, pending.Status, pending.LastHttpStatus,
                    contractRejected: false, attempts: attemptsThisRound, elapsed);
                throw new RuntimeStageException("ACK_DELIVERY_FAILED");
            }
            if (ack.Delivered)
            {
                TryMarkActionAcked(pending.ActionId);
                return;
            }
            if (!ack.Retryable)
            {
                RecordAckFailureContext(pending.ActionId, pending.Status, ack.HttpStatus,
                    contractRejected: true, attempts: attemptsThisRound, elapsed);
                throw new RuntimeStageException("ACK_DELIVERY_FAILED");
            }
            pending = pending with
            {
                Attempts = attemptsThisRound,
                NextDelay = AckRetryDelay(_studioAckRetryDelay, attemptsThisRound, ack.RetryAfter, _studioAckJitter),
                LastHttpStatus = ack.HttpStatus
            };
            if (elapsed >= _studioAckDeliveryTimeout)
            {
                RecordAckFailureContext(pending.ActionId, pending.Status, pending.LastHttpStatus,
                    contractRejected: false, attempts: pending.Attempts, elapsed);
                throw new RuntimeStageException("ACK_DELIVERY_FAILED");
            }
        }
    }

    private async Task<bool> TryDetectRemoteCancelBeforeAckFailureAsync(CancellationToken ct)
    {
        if (studio is null) return false;

        using var probeCts = CancellationTokenSource.CreateLinkedTokenSource(ct);
        probeCts.CancelAfter(TimeSpan.FromMilliseconds(250));
        try
        {
            var status = await WaitWithBudgetAsync(
                studio.TryGetStudioCancelStatusAsync(definition.SessionId, ResourceProject, probeCts.Token),
                probeCts.Token);
            return status is { CancelRequested: true };
        }
        catch (RunnerOwnershipLostException)
        {
            MarkOwnershipLost();
            throw;
        }
        catch (OperationCanceledException) when (ct.IsCancellationRequested)
        {
            throw;
        }
        catch (Exception)
        {
            // Preserve the original ACK failure when the best-effort final probe cannot complete.
            return false;
        }
    }

    private async Task<bool> WaitForRetryWindowWithCancelProbeAsync(TimeSpan wait, CancellationToken ct)
    {
        using var waitCts = CancellationTokenSource.CreateLinkedTokenSource(ct);
        waitCts.CancelAfter(wait);
        var delayTask = Task.Delay(wait, waitCts.Token);
        if (studio is not null)
        {
            // Probe repeatedly during long retry windows: a single probe at window start can miss a
            // remote cancel that lands mid-window, and the delivery loop would then fail on timeout
            // instead of honoring the cancel. Slices stay short so cancel is observed promptly.
            var probeInterval = TimeSpan.FromMilliseconds(150);
            var probeTimeout = TimeSpan.FromSeconds(2);
            while (!waitCts.IsCancellationRequested)
            {
                using var sliceCts = CancellationTokenSource.CreateLinkedTokenSource(waitCts.Token);
                sliceCts.CancelAfter(probeTimeout);
                var probeTask = studio.TryGetStudioCancelStatusAsync(definition.SessionId, ResourceProject, sliceCts.Token);
                try
                {
                    var status = await WaitWithBudgetAsync(probeTask, sliceCts.Token);
                    if (status is { CancelRequested: true })
                    {
                        waitCts.Cancel();
                        try { await delayTask; } catch (OperationCanceledException) { }
                        return true;
                    }
                }
                catch (RunnerOwnershipLostException) { MarkOwnershipLost(); throw; }
                catch (OperationCanceledException) when (ct.IsCancellationRequested) { throw; }
                catch (Exception) { }
                if (waitCts.IsCancellationRequested) break;
                try { await Task.Delay(probeInterval, waitCts.Token); }
                catch (OperationCanceledException) when (ct.IsCancellationRequested) { throw; }
                catch (OperationCanceledException) { break; }
            }
        }
        try { await delayTask; }
        catch (OperationCanceledException) when (ct.IsCancellationRequested) { throw; }
        catch (OperationCanceledException) { }
        return false;
    }
    private async Task WatchStudioCancelDuringAttemptAsync(CancellationTokenSource attemptCts,
        TaskCompletionSource<bool> remoteSignal, CancellationToken monitorCt)
    {
        if (studio is null) return;
        var pollInterval = TimeSpan.FromMilliseconds(500);
        var requestTimeout = TimeSpan.FromSeconds(2);
        try
        {
            await Task.Delay(TimeSpan.FromMilliseconds(50), monitorCt);
            while (!monitorCt.IsCancellationRequested && !attemptCts.IsCancellationRequested)
            {
                try
                {
                    using var pollCts = CancellationTokenSource.CreateLinkedTokenSource(monitorCt, attemptCts.Token);
                    pollCts.CancelAfter(requestTimeout);
                    var status = await WaitWithBudgetAsync(
                        studio.TryGetStudioCancelStatusAsync(definition.SessionId, ResourceProject, pollCts.Token),
                        pollCts.Token);
                    if (status is { CancelRequested: true })
                    {
                        remoteSignal.TrySetResult(true);
                        attemptCts.Cancel();
                        return;
                    }
                }
                catch (RunnerOwnershipLostException)
                {
                    MarkOwnershipLost();
                    attemptCts.Cancel();
                    return;
                }
                catch (OperationCanceledException) when (monitorCt.IsCancellationRequested) { return; }
                catch (Exception) { }
                try { await Task.Delay(pollInterval, monitorCt); }
                catch (OperationCanceledException) { return; }
            }
        }
        catch (OperationCanceledException) { }
    }

    private static async Task<T> WaitWithBudgetAsync<T>(Task<T> task, CancellationToken token)
    {
        try
        {
            return await task.WaitAsync(token);
        }
        catch (OperationCanceledException)
        {
            _ = task.ContinueWith(t => _ = t.Exception, CancellationToken.None,
                TaskContinuationOptions.OnlyOnFaulted | TaskContinuationOptions.ExecuteSynchronously, TaskScheduler.Default);
            throw;
        }
    }

    private static TimeSpan AckRetryDelay(TimeSpan baseDelay, int failedAttempts, TimeSpan? serverRetryAfter = null,
        Func<int, TimeSpan>? jitter = null)
    {
        if (baseDelay <= TimeSpan.Zero) return TimeSpan.FromMilliseconds(1);
        var exponent = Math.Min(Math.Max(failedAttempts - 1, 0), 6);
        var backoff = TimeSpan.FromMilliseconds(Math.Min(baseDelay.TotalMilliseconds * Math.Pow(2, exponent), 5000));
        if (serverRetryAfter is { } requested && requested > backoff) backoff = requested;
        var extra = TimeSpan.Zero;
        try { extra = jitter?.Invoke(failedAttempts) ?? DefaultAckJitter(failedAttempts); }
        catch (Exception) { extra = TimeSpan.Zero; }
        if (extra < TimeSpan.Zero) extra = TimeSpan.Zero;
        // Jitter is strictly additive: it can delay a retry after the server/backoff floor, never advance it.
        var maxJitter = TimeSpan.FromMilliseconds(Math.Max(10, Math.Min(100, backoff.TotalMilliseconds * 0.1)));
        if (extra > maxJitter) extra = maxJitter;
        return backoff + extra;
    }

    private static TimeSpan DefaultAckJitter(int failedAttempts)
    {
        _ = failedAttempts;
        return TimeSpan.FromMilliseconds(Random.Shared.Next(0, 11));
    }

    private void RecordAckFailureContext(string actionId, string status, int? httpStatus, bool contractRejected,
        int attempts, TimeSpan elapsed)
    {
        var code = contractRejected
            ? (httpStatus is >= 400 and < 500 ? "STUDIO_ACK_REJECTED_HTTP_" + httpStatus : "STUDIO_ACK_REJECTED_RESPONSE")
            : (httpStatus is int statusCode ? "STUDIO_ACK_UNCONFIRMED_HTTP_" + statusCode : "STUDIO_ACK_UNCONFIRMED_NETWORK");
        if (!_failureDiagnostics.Contains(code)) _failureDiagnostics.Add(code);
        var context = new StudioAckFailureContext(actionId, status, attempts,
            (long)Math.Max(0, Math.Round(elapsed.TotalMilliseconds, MidpointRounding.AwayFromZero)), httpStatus);
        LastStudioAckFailure = context;
        try
        {
            Console.Error.WriteLine("[studio-ack] " + JsonSerializer.Serialize(context, RuntimeLifecycleJournal.Json));
        }
        catch (Exception) { }
    }

    private async Task RunActionHeartbeatLoopAsync(StudioActionJournalEntry entry, CancellationToken stop)
    {
        if (studio is null || !studio.HasOwnership) return;
        while (!stop.IsCancellationRequested)
        {
            try { await Task.Delay(_studioActionHeartbeatInterval, stop); }
            catch (OperationCanceledException) { return; }
            if (stop.IsCancellationRequested) return;
            var result = await studio.TrySendActionHeartbeatAsync(definition.SessionId, ResourceProject,
                entry.ActionId, StudioActionJournal.Executing, stop);
            if (result is not null)
            {
                if (result.OwnershipLost)
                {
                    MarkOwnershipLost();
                    return;
                }
                if (IsTransientHeartbeatFailure(result))
                {
                    // Network/5xx/timeout is not ownership loss; keep the action running and retry next tick.
                    continue;
                }
                if (!result.Accepted || result.CancelRequested ||
                    result.ActionStatus is "INTERRUPTED" or "CANCELLED" or "FAILED" or "CONFIRMED")
                {
                    try { onRemoteCancel?.Invoke(); } catch (Exception) { }
                    return;
                }
            }
            try { StudioActionJournal.MarkHeartbeat(stateRoot, definition.SessionId, ResourceProject, entry.ActionId, DateTimeOffset.UtcNow); }
            catch (Exception) { /* heartbeat journal timestamp is best-effort; EXECUTING remains durable */ }
        }
    }

    private static bool IsTransientHeartbeatFailure(JavaRuntimeClient.StudioActionHeartbeatResult result)
    {
        if (result.Accepted || result.OwnershipLost || result.CancelRequested) return false;
        var failure = result.Failure ?? "";
        if (failure is "network" or "io" or "timeout" or "invalid-json" or "response-budget" or "contract") return true;
        if (failure.StartsWith("http-", StringComparison.Ordinal) &&
            int.TryParse(failure["http-".Length..], out var status) &&
            (status is 408 or 429 || status >= 500)) return true;
        return false;
    }

    private void MarkOwnershipLost()
    {
        _ownershipLost = true;
        try { onRemoteCancel?.Invoke(); } catch (Exception) { /* cancellation callback is best effort */ }
    }

    private void MarkCleanupDeferredByOwnership(string reason)
    {
        _ownershipUncertain = true;
        try
        {
            // Malformed fence metadata must never prevent the deferred-cleanup marker from being persisted.
            StudioActionJournal.TryParseFenceToken(studio?.FenceToken, out var fenceToken);
            StudioActionJournal.MarkCleanupDeferred(stateRoot, ResourceProject, definition.SessionId, reason,
                studio?.OwnerId, fenceToken, studio?.LeaseToken);
        }
        catch (Exception) { /* the durable journal remains the fallback recovery manifest */ }
    }

    /// <summary>
    /// Verifies current ownership with a read-only guarded call immediately before any destructive action.
    /// Explicit RUNNER_OWNERSHIP_LOST means fenced; network/5xx/timeout is "unknown" (never mislabeled as loss)
    /// and also skips teardown so maintenance can reconcile safely.
    /// </summary>
    private async Task<bool> VerifyOwnershipForDestructiveAsync(CancellationToken ct, string purpose)
    {
        if (_ownershipLost || _ownershipUncertain) return false;
        if (studio is null || !studio.HasOwnership) return true;
        using var verifyCts = CancellationTokenSource.CreateLinkedTokenSource(ct);
        verifyCts.CancelAfter(TimeSpan.FromSeconds(5));
        try
        {
            var owned = await studio.TryVerifyRunnerOwnershipAsync(definition.SessionId, ResourceProject, verifyCts.Token);
            if (owned != true)
            {
                MarkCleanupDeferredByOwnership(purpose + "_UNVERIFIED");
                return false;
            }
            return true;
        }
        catch (RunnerOwnershipLostException)
        {
            _ownershipLost = true;
            MarkCleanupDeferredByOwnership(purpose + "_OWNERSHIP_LOST");
            return false;
        }
        catch (OperationCanceledException) when (ct.IsCancellationRequested)
        {
            MarkCleanupDeferredByOwnership(purpose + "_UNVERIFIED");
            return false;
        }
        catch (Exception)
        {
            MarkCleanupDeferredByOwnership(purpose + "_UNVERIFIED");
            return false;
        }
    }

    private void MarkJournalRecoveryRequired(string actionId, string reason)
    {
        try
        {
            var evidence = new JsonObject { ["source"] = "runner", ["reason"] = reason };
            StudioActionJournal.MarkRecoveryRequired(stateRoot, definition.SessionId, ResourceProject, actionId, reason, evidence);
        }
        catch (Exception) { /* keep the original EXECUTING journal if it cannot be updated */ }
    }

    private void TryMarkActionAcked(string actionId)
    {
        try { StudioActionJournal.MarkAcked(stateRoot, definition.SessionId, ResourceProject, actionId); }
        catch (Exception) { /* journal remains ACK_PENDING; replay will resend the same ACK */ }
    }

    private void AddObservedRecovered(string actionId, RuntimeInfrastructureActionResult result)
    {
        if (_observedActionJournalIds.Add(actionId)) _observedActions.Add(result);
    }

    private async Task<StudioActionOutcome> ReplayOrReconcileStudioActionAsync(JavaRuntimeClient.StudioCommand command,
        RuntimeInfrastructureActionDefinition item, StudioActionJournalEntry existing, CancellationToken ct)
    {
        if (existing.CommandFingerprint != StudioActionJournal.Fingerprint(item))
            throw new RuntimeStageException("STUDIO_ACTION_ID_CONFLICT");
        switch (existing.Phase)
        {
            case StudioActionJournal.Acked:
            case StudioActionJournal.AckPending:
                if (existing.Result is not null) AddObservedRecovered(command.ActionId, existing.Result);
                return new(existing.Status ?? (existing.Result?.Confirmed == true ? "CONFIRMED" : "FAILED"),
                    existing.Result, existing.ErrorCode, existing.ErrorMessage);
            case StudioActionJournal.RecoveryRequired:
                return new("FAILED", null, existing.ErrorCode ?? "ACTION_RECOVERY_REQUIRED",
                    existing.ErrorMessage ?? "Studio action requires operator reconciliation; refusing to re-execute or confirm.");
            case StudioActionJournal.Executing:
                var reconciled = await StudioActionRecovery.ReconcileExecutingAsync(docker, stateRoot,
                    _directory ?? Path.Combine(Path.GetFullPath(stateRoot), ResourceProject), existing, ct);
                if (reconciled.Phase == StudioActionJournal.AckPending && reconciled.Result is not null)
                {
                    AddObservedRecovered(command.ActionId, reconciled.Result);
                    return new("CONFIRMED", reconciled.Result, null, null);
                }
                return new("FAILED", null, "ACTION_RECOVERY_REQUIRED",
                    "Studio action requires operator reconciliation; refusing to re-execute or confirm.");
            default:
                throw new RuntimeStageException("ACTION_JOURNAL_INVALID_PHASE");
        }
    }

    private async Task PersistStudioActionOutcomeAsync(string actionId, StudioActionOutcome outcome, CancellationToken ct)
    {
        var existing = StudioActionJournal.TryRead(stateRoot, definition.SessionId, ResourceProject, actionId);
        if (existing is null) return;
        // Stored outcomes are immutable: ACK_PENDING/ACKED replay paths must never overwrite the original result.
        if (existing.Phase is StudioActionJournal.AckPending or StudioActionJournal.Acked) return;
        if (existing.Phase == StudioActionJournal.Executing && outcome.ErrorCode == "STUDIO_ACTION_ID_CONFLICT")
        {
            MarkJournalRecoveryRequired(actionId, "STUDIO_ACTION_ID_CONFLICT");
            return;
        }
        try
        {
            StudioActionJournal.MarkAckPending(stateRoot, definition.SessionId, ResourceProject, actionId,
                outcome.Result, outcome.Status, outcome.ErrorCode, outcome.ErrorMessage);
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException or InvalidOperationException or ArgumentException)
        {
            throw new RuntimeStageException("ACTION_JOURNAL_UNAVAILABLE");
        }
        await Task.CompletedTask;
    }

    private async Task<IReadOnlyList<RuntimeInfrastructureActionResult>> ExecuteActionsAsync(
        IReadOnlyList<RuntimeInfrastructureActionDefinition> requested, CancellationToken ct,
        string? journalActionId = null, DateTimeOffset? requestedAt = null, DateTimeOffset? dispatchedAt = null)
    {
        if (requested.Count == 0) return [];
        var results = _observedActions;
        bool replayable = definition.Scenario.Steps.Count > 0 && definition.Scenario.Steps.All(step => step.Method is "GET" or "HEAD");
        var beforeWorkload = replayable ? _scenario : null;
        foreach (var item in requested)
        {
            var action = item.Action?.Trim().ToUpperInvariant();
            var service = item.Service?.Trim();
            if (action is not ("STOP" or "START" or "SCALE" or "PAUSE" or "RESUME" or "THROTTLE_CPU" or "SET_LOAD" or "SET_ENV" or "SWAP_VERSION") || string.IsNullOrWhiteSpace(service) ||
                !definition.Profile.Applications.ContainsKey(service))
                throw new RuntimeStageException("INFRASTRUCTURE_ACTION_INVALID");
            if (action == "SCALE" && item.Replicas is not (>= 1 and <= 3))
                throw new RuntimeStageException("REPLICA_BOUNDS_EXCEEDED");
            if (action == "THROTTLE_CPU" && item.CpuPercent is not (>= 10 and <= 100))
                throw new RuntimeStageException("CPU_THROTTLE_BOUNDS_EXCEEDED");
            if (action == "SET_LOAD" && item.TargetRps is not (>= 1 and <= 50))
                throw new RuntimeStageException("LOAD_BOUNDS_EXCEEDED");
            if (action == "SET_ENV" && !IsAllowedRuntimeEnvOverride(service, item.EnvKey, item.EnvValue))
                throw new RuntimeStageException("ENV_OVERRIDE_INVALID");
            if (action == "SWAP_VERSION" && !IsAllowedAlternateImage(service, item.TargetImage))
                throw new RuntimeStageException("SWAP_IMAGE_INVALID");

            Stage = "INFRASTRUCTURE_" + action;
            var before = await ReadServiceState(service, ct);
            StudioActionJournalEntry? journalEntry = null;
            CancellationTokenSource? hbStop = null;
            Task? hbTask = null;
            var hbStopped = false;
            async Task StopActionHeartbeatAsync()
            {
                if (hbStop is null || hbStopped) return;
                hbStopped = true;
                hbStop.Cancel();
                try { if (hbTask is not null) await hbTask; } catch (OperationCanceledException) { } catch (Exception) { }
                hbStop.Dispose();
                hbStop = null;
            }
            if (definition.InteractiveStudio && studio is not null && journalActionId is not null)
            {
                if (StudioActionJournal.TryRead(stateRoot, definition.SessionId, ResourceProject, journalActionId) is not null)
                    throw new RuntimeStageException("ACTION_RECOVERY_REQUIRED");
                var requestedValue = requestedAt ?? dispatchedAt ?? DateTimeOffset.UtcNow;
                var dispatchedValue = dispatchedAt ?? requestedValue;
                var beforeState = new StudioActionBeforeState(before.total, before.running, before.paused, before.runningIds,
                    before.pausedIds, before.allIds);
                try
                {
                    StudioActionJournal.TryParseFenceToken(studio.FenceToken, out var fenceToken);
                    journalEntry = StudioActionJournal.CreateExecuting(stateRoot, definition.SessionId, ResourceProject,
                        journalActionId, item, requestedValue, dispatchedValue, beforeState, studio.OwnerId, studio.LeaseToken, fenceToken);
                }
                catch (IOException) { throw new RuntimeStageException("ACTION_RECOVERY_REQUIRED"); }
                catch (UnauthorizedAccessException) { throw new RuntimeStageException("ACTION_JOURNAL_UNAVAILABLE"); }
                if (studio.HasOwnership)
                {
                    var fence = await studio.TrySendActionHeartbeatAsync(definition.SessionId, ResourceProject,
                        journalActionId, StudioActionJournal.Executing, ct);
                    if (fence is null || !fence.Accepted)
                    {
                        if (fence?.OwnershipLost == true)
                        {
                            _ownershipLost = true;
                            onRemoteCancel?.Invoke();
                            throw new RuntimeStageException("RUNNER_OWNERSHIP_LOST");
                        }
                        if (fence?.CancelRequested == true)
                        {
                            MarkJournalRecoveryRequired(journalActionId, "CANCELLED_BEFORE_SIDE_EFFECT");
                            onRemoteCancel?.Invoke();
                            throw new OperationCanceledException(ct);
                        }
                        throw new RuntimeStageException("RUNNER_OWNER_UNAVAILABLE");
                    }
                    if (fence.CancelRequested || fence.ActionStatus is "INTERRUPTED" or "CANCELLED" or "FAILED" or "CONFIRMED")
                    {
                        MarkJournalRecoveryRequired(journalActionId, "ACTION_STOPPED_BEFORE_SIDE_EFFECT");
                        onRemoteCancel?.Invoke();
                        throw new OperationCanceledException(ct);
                    }
                    hbStop = CancellationTokenSource.CreateLinkedTokenSource(ct);
                    hbTask = RunActionHeartbeatLoopAsync(journalEntry, hbStop.Token);
                }
            }
            try
            {
            JsonNode? warmProbeBefore;
            lock (_probeLock) warmProbeBefore = _latestProbeNode?.DeepClone();
            // Spring Boot + OTel javaagent + Kafka/RabbitMQ replicas can take ~65s under load to pass healthchecks cleanly.
            var actionWaitTimeout = ComposeOverrideBuilder.IsKernelSandboxedRuntime(IsolationRuntime) ? "150" : "120";
            double? appliedCpus = null;
            CpuQuotaObservation? cpuObservation = null;
            ImageObservation? imageObservation = null;
            EnvObservation? envObservation = null;
            int? rpsBefore = null;
            int? rpsAfter = null;
            string? appliedEnvKey = null;
            string? appliedEnvVal = null;
            string? imageBefore = null;
            string? imageAfter = null;
            bool envHadPrevious = false;
            string? envPrevious = null;
            bool imageHadPrevious = false;
            string? imagePrevious = null;
            string? rollbackStatus = null;
            // 2B LIVE-06: snapshot the pre-change state rollback must restore and re-verify:
            // effective image digest, replica count and active CPU quota for this service.
            var preChangeImage = action is "SET_ENV" or "SWAP_VERSION"
                ? (_actionImageOverrides.GetValueOrDefault(service) ?? _originalPinnedImages.GetValueOrDefault(service) ?? "")
                : "";
            var preChangeReplicas = before.running;
            var preChangeCpuPercent = _activeCpuLimits.GetValueOrDefault(service, 100);
            var recreateFailed = false;
            bool? rollbackImageVerified = null;
            bool? rollbackEnvVerified = null;
            CpuQuotaObservation? rollbackCpuObservation = null;
            if (action == "STOP") await Require(["stop", "--timeout", "5", service], ct);
            else if (action == "START") await Require(["start", service], ct);
            else if (action == "PAUSE") await Require(["pause", service], ct);
            else if (action == "RESUME") await Require(["unpause", service], ct);
            else if (action == "THROTTLE_CPU")
            {
                if (before.runningIds.Length == 0) throw new RuntimeStageException("INFRASTRUCTURE_ACTION_UNCONFIRMED");
                cpuObservation = await ApplyAndVerifyCpuQuotaAsync(service, item.CpuPercent!.Value, before.runningIds, ct);
                // 2A: an unverified throttle is a partial failure, not a pre-result fatal throw.
                // Fall through so the FAILED result (cpuQuotaError annotation + real replica
                // counts) is recorded and journaled ACK_PENDING before it is ACKed as FAILED.
                if (cpuObservation.Verified)
                {
                    appliedCpus = cpuObservation.ExpectedCpus;
                    if (item.CpuPercent.Value < 100) {
                        _activeCpuLimits[service] = item.CpuPercent.Value;
                        _cpuQuotaObservations[service] = cpuObservation;
                    } else {
                        _activeCpuLimits.TryRemove(service, out _);
                        _cpuQuotaObservations.TryRemove(service, out _);
                    }
                }
            }
            else if (action == "SET_LOAD")
            {
                if (_probeStream is null) throw new RuntimeStageException("LIVE_PROBE_UNAVAILABLE");
                rpsBefore = _currentProbeRps > 0 ? _currentProbeRps : Math.Clamp(definition.Profile.ProbeRps, 1, 50);
                rpsAfter = item.TargetRps!.Value;
                var cmdJson = JsonSerializer.Serialize(new { targetRps = rpsAfter.Value });
                await _probeStream.WriteLineAsync(cmdJson, ct);
                _currentProbeRps = rpsAfter.Value;
            }
            else if (action == "SET_ENV")
            {
                imageBefore = preChangeImage;
                appliedEnvKey = item.EnvKey!.Trim();
                appliedEnvVal = item.EnvValue!;
                if (!_actionEnvOverrides.TryGetValue(service, out var envMap))
                    _actionEnvOverrides[service] = envMap = new Dictionary<string, string>(StringComparer.Ordinal);
                envHadPrevious = envMap.TryGetValue(appliedEnvKey, out var prevEnvVal);
                envPrevious = prevEnvVal;
                envMap[appliedEnvKey] = appliedEnvVal;
                await WriteActionOverrideAsync(ct);
                try
                {
                    await Require(["up", "--detach", "--no-deps", "--force-recreate", "--no-build", "--pull", "never",
                        "--wait", "--wait-timeout", actionWaitTimeout, "--scale", $"{service}={Math.Max(1, before.running)}", service], ct);
                }
                catch (OperationCanceledException) when (ct.IsCancellationRequested)
                {
                    // 2B LIVE-06/T20: cancellation wins; restore the override file only and let
                    // session lifecycle cleanup own the containers (no rollback recreate).
                    if (envHadPrevious) envMap[appliedEnvKey] = envPrevious!;
                    else envMap.Remove(appliedEnvKey);
                    await WriteActionOverrideAsync(CancellationToken.None);
                    throw;
                }
                catch (Exception)
                {
                    // 2B LIVE-06/08: record the recreate as an execution failure and fall through
                    // to the verified-rollback path below instead of escaping without a result.
                    recreateFailed = true;
                }
            }
            else if (action == "SWAP_VERSION")
            {
                imageBefore = _actionImageOverrides.GetValueOrDefault(service) ?? _originalPinnedImages.GetValueOrDefault(service) ?? "";
                imageAfter = item.TargetImage!.Trim();
                imageHadPrevious = _actionImageOverrides.TryGetValue(service, out var prevImgVal);
                imagePrevious = prevImgVal;
                _actionImageOverrides[service] = imageAfter;
                await WriteActionOverrideAsync(ct);
                try
                {
                    await Require(["up", "--detach", "--no-deps", "--force-recreate", "--no-build", "--pull", "never",
                        "--wait", "--wait-timeout", actionWaitTimeout, "--scale", $"{service}={Math.Max(1, before.running)}", service], ct);
                }
                catch (OperationCanceledException) when (ct.IsCancellationRequested)
                {
                    if (imageHadPrevious) _actionImageOverrides[service] = imagePrevious!;
                    else _actionImageOverrides.Remove(service);
                    await WriteActionOverrideAsync(CancellationToken.None);
                    throw;
                }
                catch (Exception)
                {
                    recreateFailed = true;
                }
            }
            else await Require(["up", "--detach", "--no-deps", "--no-recreate", "--no-build", "--pull", "never",
                "--wait", "--wait-timeout", actionWaitTimeout, "--scale", service + "=" + item.Replicas, service], ct);
            // Post-side-effect verification must never lose the action result: a transient docker/daemon
            // error while reading state or probing readiness degrades to NOT_VERIFIED (below) instead of
            // escaping before results.Add and leaving InfrastructureActions empty.
            var after = before;
            var postVerifyFailed = false;
            try
            {
            after = await ReadServiceState(service, ct);
            if (action == "RESUME" && (after.paused > 0 || after.running == 0))
            {
                for (var settle = 0; settle < 4 && (after.paused > 0 || after.running == 0); settle++)
                {
                    await Task.Delay(250, ct);
                    after = await ReadServiceState(service, ct);
                }
            }
            else if (action == "PAUSE" && (after.paused == 0 || after.running > 0))
            {
                for (var settle = 0; settle < 4 && (after.paused == 0 || after.running > 0); settle++)
                {
                    await Task.Delay(250, ct);
                    after = await ReadServiceState(service, ct);
                }
            }
            }
            catch (Exception) when (!ct.IsCancellationRequested) { postVerifyFailed = true; }
            var expected = action switch
            {
                "STOP" => before.running > 0 && after.running == 0,
                "START" => before.running == 0 && after.running >= 1,
                // 2B LIVE-07/T12: PAUSE/RESUME must transition exactly the pre-action container set.
                "PAUSE" => before.running > 0 && after.running == 0 && after.paused > 0 && SameContainerIdSet(after.pausedIds, before.runningIds),
                "RESUME" => before.paused > 0 && after.running >= 1 && after.paused == 0 && SameContainerIdSet(after.runningIds, before.pausedIds),
                "THROTTLE_CPU" => before.running > 0 && after.running == before.running && (cpuObservation?.Verified ?? true),
                "SET_LOAD" => after.running == before.running && rpsAfter is >= 1 and <= 50,
                "SET_ENV" => after.running >= 1 && !string.IsNullOrEmpty(appliedEnvKey),
                "SWAP_VERSION" => after.running >= 1 && !string.IsNullOrEmpty(imageAfter),
                _ => before.running > 0 && after.running == item.Replicas && before.running != after.running
            };
            // 2B LIVE-07: a RUNNING replica reported unhealthy by its Docker healthcheck must block confirmation.
            if (expected && after.unhealthy > 0) expected = false;
            if (recreateFailed) expected = false;
            var skipReadinessForScaleDown = action == "SCALE" && item.Replicas < before.running;
            if (expected && !postVerifyFailed && !skipReadinessForScaleDown && action is "START" or "SCALE" or "RESUME" or "SET_ENV" or "SWAP_VERSION")
            {
              try
              {
                expected = await WaitForServiceReadyAsync(service, ct);
                if (expected && action == "SCALE")
                {
                    // Re-read state after readiness so a newly scaled replica that crashed mid-boot never confirms.
                    after = await ReadServiceState(service, ct);
                    expected = after.running == item.Replicas && before.running != after.running && after.unhealthy == 0;
                }
                else if (expected && action == "START")
                {
                    after = await ReadServiceState(service, ct);
                    expected = after.running >= 1 && after.unhealthy == 0;
                }
              }
              catch (Exception) when (!ct.IsCancellationRequested) { postVerifyFailed = true; expected = false; }
            }
            // 2B LIVE-06 rollback runs after the CPU/digest/env verification below.
            // 2A: SCALE adds containers (and SET_ENV/SWAP_VERSION recreate them) without the previous
            // CPU quota; re-apply it and verify every running replica. A failed verification must not
            // be reported as a confirmed action.
            if (expected && after.runningIds.Length > 0
                && _activeCpuLimits.TryGetValue(service, out var persistedPct) && persistedPct < 100
                && action is "SCALE" or "SET_ENV" or "SWAP_VERSION")
            {
                cpuObservation = await ApplyAndVerifyCpuQuotaAsync(service, persistedPct, after.runningIds, ct);
                _cpuQuotaObservations[service] = cpuObservation;
                appliedCpus = cpuObservation.ExpectedCpus;
                if (!cpuObservation.Verified) expected = false;
            }
            // 2B LIVE-07: readiness alone does not prove the recreated container runs the requested digest.
            if (expected && action == "SWAP_VERSION" && after.runningIds.Length > 0 && !string.IsNullOrEmpty(imageAfter))
            {
                imageObservation = await VerifyRunningImageAsync(after.runningIds, imageAfter!, ct);
                if (!imageObservation.Verified) expected = false;
            }
            if (expected && action == "SET_ENV" && after.runningIds.Length > 0 && appliedEnvKey is not null && appliedEnvVal is not null)
            {
                envObservation = await VerifyRunningEnvAsync(after.runningIds, appliedEnvKey, appliedEnvVal, ct);
                if (!envObservation.Verified) expected = false;
            }
            // 2B LIVE-06: any failed postcondition of SET_ENV/SWAP_VERSION (recreate throw, readiness,
            // digest/env/CPU verification above) rolls back to the recorded pre-change state. The
            // override file is always restored; the old service is recreated only when not cancelled,
            // then readiness + digest/env + CPU quota are re-verified before claiming RESTORED.
            if (!expected && action is "SET_ENV" or "SWAP_VERSION")
            {
                try
                {
                    if (action == "SET_ENV" && appliedEnvKey is not null && _actionEnvOverrides.TryGetValue(service, out var restoreEnv))
                    {
                        if (envHadPrevious) restoreEnv[appliedEnvKey] = envPrevious!;
                        else restoreEnv.Remove(appliedEnvKey);
                    }
                    else if (action == "SWAP_VERSION")
                    {
                        if (imageHadPrevious) _actionImageOverrides[service] = imagePrevious!;
                        else _actionImageOverrides.Remove(service);
                    }
                    await WriteActionOverrideAsync(CancellationToken.None);
                    if (ct.IsCancellationRequested)
                    {
                        rollbackStatus = "ROLLBACK_SKIPPED_CANCELLED";
                    }
                    else
                    {
                        await Require(["up", "--detach", "--no-deps", "--force-recreate", "--no-build", "--pull", "never",
                            "--wait", "--wait-timeout", actionWaitTimeout, "--scale", $"{service}={Math.Max(1, preChangeReplicas)}", service], CancellationToken.None);
                        var restoredReady = await WaitForServiceReadyAsync(service, ct);
                        after = await ReadServiceState(service, ct);
                        var rollbackVerified = restoredReady
                            && after.running == Math.Max(1, preChangeReplicas) && after.unhealthy == 0;
                        if (rollbackVerified && action == "SWAP_VERSION" && !string.IsNullOrEmpty(preChangeImage) && after.runningIds.Length > 0)
                        {
                            var rollbackImage = await VerifyRunningImageAsync(after.runningIds, preChangeImage, ct);
                            rollbackImageVerified = rollbackImage.Verified;
                            if (!rollbackImage.Verified) rollbackVerified = false;
                        }
                        if (rollbackVerified && action == "SET_ENV" && appliedEnvKey is not null && after.runningIds.Length > 0)
                        {
                            var rollbackEnv = envHadPrevious
                                ? await VerifyRunningEnvAsync(after.runningIds, appliedEnvKey, envPrevious!, ct)
                                : await VerifyRunningEnvAbsentAsync(after.runningIds, appliedEnvKey, ct);
                            rollbackEnvVerified = rollbackEnv.Verified;
                            if (!rollbackEnv.Verified) rollbackVerified = false;
                        }
                        if (rollbackVerified && preChangeCpuPercent is >= 10 and < 100 && after.runningIds.Length > 0)
                        {
                            rollbackCpuObservation = await ApplyAndVerifyCpuQuotaAsync(service, preChangeCpuPercent, after.runningIds, ct);
                            if (rollbackCpuObservation.Verified) _cpuQuotaObservations[service] = rollbackCpuObservation;
                            else rollbackVerified = false;
                        }
                        rollbackStatus = rollbackVerified ? "RESTORED" : restoredReady ? "RESTORE_UNVERIFIED" : "RESTORE_NOT_READY";
                    }
                }
                catch (OperationCanceledException) when (ct.IsCancellationRequested) { throw; }
                catch (Exception) { rollbackStatus = "ROLLBACK_FAILED"; }
            }
            var performedAt = DateTimeOffset.UtcNow;
            results.Add(new(action, service, before.running, after.running,
                Metrics(before, beforeWorkload, null, null, rpsBefore, null, null, imageBefore, warmProbeBefore),
                Metrics(after, null, item.CpuPercent, appliedCpus, rpsAfter, appliedEnvKey, appliedEnvVal is null ? null : RedactSecrets(appliedEnvVal), imageAfter, null),
                performedAt, expected));
            // In Interactive Studio, LiveProbe already probes the target endpoint continuously every 1s;
            // spawning an extra docker-run curl container on SCALE/SET_LOAD/THROTTLE_CPU adds 3-8s of lag and CPU contention.
            var useLiveProbeOnly = definition.InteractiveStudio && _probeStream is not null
                && action is "SCALE" or "SET_LOAD" or "THROTTLE_CPU";
            var observationWarnings = new List<string>();
            HttpScenarioOutcome? afterWorkload = null;
            if (expected && beforeWorkload is not null && !useLiveProbeOnly)
            {
                // 2B LIVE-08: optional post-action observation must not turn an already-verified action into FAILED.
                try { afterWorkload = await ExecuteWorkloadAsync(ct); }
                catch (OperationCanceledException) when (ct.IsCancellationRequested) { throw; }
                catch (RunnerOwnershipLostException) { throw; }
                catch (RuntimeStageException ex) { observationWarnings.Add("WORKLOAD_OBSERVATION_" + ex.Code); }
                catch (Exception) { observationWarnings.Add("WORKLOAD_OBSERVATION_FAILED"); }
            }
            if (afterWorkload is not null)
                RememberTraceSteps(afterWorkload);
            JsonNode? warmProbeAfter = null;
            if (expected && definition.InteractiveStudio && _probeStream is not null && action is "SCALE" or "SET_LOAD" or "START" or "RESUME" or "THROTTLE_CPU")
            {
                try { warmProbeAfter = await WaitForWarmProbeAfterAsync(performedAt, action == "SET_LOAD" ? rpsAfter : null, ct); }
                catch (OperationCanceledException) when (ct.IsCancellationRequested) { throw; }
                catch (RunnerOwnershipLostException) { throw; }
                catch (Exception) { observationWarnings.Add("PROBE_OBSERVATION_FAILED"); }
            }
            results[^1] = results[^1] with { MetricsAfter = Metrics(after, afterWorkload, item.CpuPercent, appliedCpus, rpsAfter, appliedEnvKey, appliedEnvVal is null ? null : RedactSecrets(appliedEnvVal), imageAfter, warmProbeAfter) };
            if (cpuObservation is not null) AnnotateCpuQuota(results[^1].MetricsAfter, cpuObservation);
            if (action == "SET_LOAD")
            {
                // 2B LIVE-07/08: SET_LOAD confirms only after the live probe actually receives the new target.
                var observedTargetRps = warmProbeAfter?["targetRps"]?.GetValue<int>();
                var probeTargetVerified = observedTargetRps == rpsAfter;
                if (!probeTargetVerified) expected = false;
                results[^1] = results[^1] with { Confirmed = expected };
                results[^1].MetricsAfter["probeTargetVerified"] = probeTargetVerified;
                if (!probeTargetVerified) results[^1].MetricsAfter["probeTargetError"] = "TARGET_RPS_NOT_OBSERVED";
            }
            if (imageObservation is not null) AnnotateImage(results[^1].MetricsAfter, imageObservation);
            if (envObservation is not null) AnnotateEnv(results[^1].MetricsAfter, envObservation);
            if (rollbackStatus is not null) results[^1].MetricsAfter["rollbackStatus"] = rollbackStatus;
            if (action is "SET_ENV" or "SWAP_VERSION")
            {
                // 2B LIVE-06: expose the recorded pre-change snapshot (digest/replicas/CPU quota).
                results[^1].MetricsBefore["preChangeReplicas"] = preChangeReplicas;
                results[^1].MetricsBefore["preChangeCpuPercent"] = preChangeCpuPercent;
                results[^1].MetricsAfter["preChangeReplicas"] = preChangeReplicas;
                results[^1].MetricsAfter["preChangeCpuPercent"] = preChangeCpuPercent;
                if (!string.IsNullOrEmpty(preChangeImage))
                {
                    results[^1].MetricsBefore["preChangeImage"] = preChangeImage;
                    results[^1].MetricsAfter["preChangeImage"] = preChangeImage;
                }
            }
            if (rollbackImageVerified is bool rollbackImageOk) results[^1].MetricsAfter["rollbackImageVerified"] = rollbackImageOk;
            if (rollbackEnvVerified is bool rollbackEnvOk) results[^1].MetricsAfter["rollbackEnvVerified"] = rollbackEnvOk;
            if (rollbackCpuObservation is not null)
            {
                results[^1].MetricsAfter["rollbackCpuVerified"] = rollbackCpuObservation.Verified;
                if (rollbackCpuObservation.Error is not null) results[^1].MetricsAfter["rollbackCpuError"] = rollbackCpuObservation.Error;
            }
            if (observationWarnings.Count > 0)
            {
                var warningArray = new JsonArray();
                foreach (var warning in observationWarnings) warningArray.Add(warning);
                results[^1].MetricsAfter["observationWarnings"] = warningArray;
            }
            // 2B LIVE-08: separate execution, verification and auxiliary observation. A failed
            // auxiliary probe after a verified postcondition stays a warning (Confirmed remains
            // true); a missing mandatory postcondition/probe is NOT_VERIFIED, never VERIFIED.
            if (postVerifyFailed) expected = false;
            var verificationStatus = expected ? "VERIFIED" : recreateFailed ? "EXECUTION_FAILED" : "NOT_VERIFIED";
            var resultWarnings = new List<string>(observationWarnings);
            if (recreateFailed) resultWarnings.Add("RECREATE_FAILED");
            if (postVerifyFailed) resultWarnings.Add("POSTACTION_VERIFY_FAILED");
            if (rollbackStatus is "RESTORE_NOT_READY" or "RESTORE_UNVERIFIED" or "ROLLBACK_FAILED" or "ROLLBACK_SKIPPED_CANCELLED")
                resultWarnings.Add("ROLLBACK_" + rollbackStatus);
            results[^1] = results[^1] with { Confirmed = expected, VerificationStatus = verificationStatus, Warnings = resultWarnings };
            results[^1].MetricsAfter["verificationStatus"] = verificationStatus;
            var allWarnings = new JsonArray();
            foreach (var warning in resultWarnings) allWarnings.Add(warning);
            results[^1].MetricsAfter["warnings"] = allWarnings;
            if (journalEntry is not null && journalActionId is not null)
            {
                // No heartbeat may race the ACK_PENDING commit: stop and await the heartbeat task first.
                await StopActionHeartbeatAsync();
                try
                {
                    StudioActionJournal.MarkAckPending(stateRoot, definition.SessionId, ResourceProject, journalActionId,
                        results[^1], expected ? "CONFIRMED" : "FAILED", expected ? null : "INFRASTRUCTURE_ACTION_UNCONFIRMED",
                        expected ? null : "Infrastructure action post-condition was not confirmed.");
                }
                catch (Exception ex) when (ex is IOException or UnauthorizedAccessException or InvalidOperationException)
                {
                    throw new RuntimeStageException("ACTION_JOURNAL_UNAVAILABLE");
                }
                _observedActionJournalIds.Add(journalActionId);
            }
            beforeWorkload = afterWorkload;
            _scenario = afterWorkload ?? _scenario;
            if (!expected) throw new RuntimeStageException("INFRASTRUCTURE_ACTION_UNCONFIRMED");
            }
            catch (OperationCanceledException)
            {
                await StopActionHeartbeatAsync();
                if (journalEntry is not null && journalActionId is not null)
                    MarkJournalRecoveryRequired(journalActionId,
                        _ownershipLost ? "OWNERSHIP_LOST_DURING_EXECUTION" : "CANCELLED_DURING_EXECUTION");
                throw;
            }
            finally
            {
                await StopActionHeartbeatAsync();
            }
        }
        return results;

        static JsonObject Metrics((int total, int running, int paused, string[] runningIds, string[] pausedIds, string[] allIds, int unhealthy) value, HttpScenarioOutcome? workload,
            int? cpuPercent, double? appliedCpus, int? targetRps, string? envKey, string? envValue, string? image, JsonNode? liveProbe)
        {
            var metrics = new JsonObject
            {
                ["replicas"] = value.total,
                ["runningReplicas"] = value.running
            };
            if (value.paused > 0) metrics["pausedReplicas"] = value.paused;
            if (cpuPercent is int pct) metrics["cpuPercent"] = pct;
            if (appliedCpus is double cpus) metrics["targetCpus"] = cpus;
            if (targetRps is int rps) metrics["targetRps"] = rps;
            if (!string.IsNullOrEmpty(envKey)) metrics["envKey"] = envKey;
            if (envValue is not null) metrics["envValue"] = envValue;
            if (!string.IsNullOrEmpty(image)) metrics["image"] = image;
            if (workload is not null)
            {
                var traceIds=new JsonArray();
                foreach(var traceId in workload.Steps.Select(step=>step.TraceId).Distinct()) traceIds.Add(traceId);
                metrics["traceIds"]=traceIds;
                var samples = workload.Steps.Select(step => step.ElapsedMilliseconds).Order().ToArray();
                metrics["metricSource"] = "WORKLOAD";
                metrics["workloadRequestCount"] = samples.Length;
                metrics["requestCount"] = samples.Length;
                if (samples.Length > 0)
                {
                    var workloadP95 = samples[(int)Math.Ceiling(samples.Length * 0.95) - 1];
                    var workloadErrorRate = 100d * workload.Steps.Count(step => step.Status != "Passed") / samples.Length;
                    metrics["workloadP95LatencyMs"] = workloadP95;
                    metrics["workloadErrorRatePercent"] = workloadErrorRate;
                    metrics["p95LatencyMs"] = workloadP95;
                    metrics["errorRatePercent"] = workloadErrorRate;
                }
            }
            // Prefer steady-state live probe over boot-time cold-start _scenario so Before->After never reports inverted p95.
            if (liveProbe is JsonObject probeObj
                && probeObj["requests"]?.GetValue<int>() is > 0
                && probeObj["p95Ms"]?.GetValue<double>() is double warmP95 && double.IsFinite(warmP95)
                && probeObj["errorRatePercent"]?.GetValue<double>() is double warmErr && double.IsFinite(warmErr))
            {
                var probeRequests = probeObj["requests"]!.GetValue<int>();
                metrics["metricSource"] = "LIVE_PROBE";
                metrics["probeRequestCount"] = probeRequests;
                metrics["requestCount"] = probeRequests;
                metrics["p95LatencyMs"] = Math.Round(warmP95, 2);
                metrics["errorRatePercent"] = Math.Round(warmErr, 2);
            }
            return metrics;
        }
    }

    private int _readinessTimeoutSeconds = 60;

    private async Task<bool> WaitForServiceReadyAsync(string service, CancellationToken ct)
    {
        var app = definition.Profile.Applications[service];
        var probe = new HttpScenarioDefinition("studio-readiness",
            [new("ready", service, "GET", app.ReadinessPath, 200, AllowClientError: app.AllowClientErrorReadiness)], 3);
        using var readinessDeadline = CancellationTokenSource.CreateLinkedTokenSource(ct);
        // A restarted JVM can legitimately need more than 30 seconds to become ready on a
        // CPU-limited runner. Treating that warm-up as an infrastructure-action failure makes
        // STOP -> START flaky even though Docker has started the service successfully.
        var readinessSeconds = _readinessTimeoutSeconds;
        readinessDeadline.CancelAfter(TimeSpan.FromSeconds(readinessSeconds));
        while (!readinessDeadline.IsCancellationRequested)
        {
            ct.ThrowIfCancellationRequested();
            try {
                var outcome = await RunInsideNetwork(probe, _endpoints, new Dictionary<string, string>(), readinessDeadline.Token);
                if (outcome.Status == "Passed") return true;
            } catch (OperationCanceledException) when (!ct.IsCancellationRequested) {
                if (!await ScenarioContainerCleanup.RemoveAsync(docker, _directory!, ResourceProject, ct))
                    throw new RuntimeStageException("STUDIO_READINESS_PROBE_CLEANUP_UNCONFIRMED");
            }
            await Task.Delay(2000, ct);
        }
        ct.ThrowIfCancellationRequested();
        return false;
    }

    private async Task<(int total, int running, int paused, string[] runningIds, string[] pausedIds, string[] allIds, int unhealthy)> ReadServiceState(string service, CancellationToken ct)
    {
        var ps = await Require(["ps", "--all", "--format", "{{.ID}}|{{.State}}|{{.Health}}", service], ct);
        var total = 0;
        var paused = 0;
        var unhealthy = 0;
        var runningIds = new List<string>();
        var pausedIds = new List<string>();
        var allIds = new List<string>();
        foreach (var rawLine in ps.StandardOutput.Split(['\r', '\n'], StringSplitOptions.RemoveEmptyEntries))
        {
            var parts = rawLine.Split('|');
            var id = parts[0].Trim();
            if (string.IsNullOrEmpty(id)) continue;
            total++;
            allIds.Add(id);
            var state = parts.Length > 1 ? parts[1].Trim() : "";
            if (state.Equals("running", StringComparison.OrdinalIgnoreCase))
            {
                runningIds.Add(id);
                if (parts.Length > 2 && "unhealthy".Equals(parts[2].Trim(), StringComparison.OrdinalIgnoreCase)) unhealthy++;
            }
            else if (state.Equals("paused", StringComparison.OrdinalIgnoreCase))
            {
                paused++;
                pausedIds.Add(id);
            }
        }
        return (total, runningIds.Count, paused, runningIds.ToArray(), pausedIds.ToArray(), allIds.ToArray(), unhealthy);
    }

    /// <summary>
    /// 2A: apply a CPU quota, then inspect every running replica and verify the effective limit.
    /// Desired % is relative to the current base CPU; Docker stores the applied value as NanoCpus
    /// (or CpuQuota/CpuPeriod on older cgroup configurations). Never report success from the update
    /// exit code alone: recreate/scale can leave replicas without the limit.
    /// </summary>
    private async Task<CpuQuotaObservation> ApplyAndVerifyCpuQuotaAsync(string service, int desiredPercent,
        string[] ids, CancellationToken ct)
    {
        var baseCpus = Volatile.Read(ref _currentBaseCpus);
        var expectedCpus = Math.Min(baseCpus, Math.Max(0.05, Math.Round(baseCpus * desiredPercent / 100.0, 2)));
        var cpuArg = expectedCpus.ToString("0.##", System.Globalization.CultureInfo.InvariantCulture);
        var updated = await docker.RunAsync(new[] { "update", "--cpus", cpuArg }.Concat(ids).ToArray(), _directory!, 15, ct);
        if (updated.ExitCode != 0)
            return new(desiredPercent, expectedCpus, null, null, false, "DOCKER_UPDATE_FAILED");
        var inspected = await docker.RunAsync(new[] { "inspect", "--format",
            "{{.HostConfig.NanoCpus}}|{{.HostConfig.CpuQuota}}|{{.HostConfig.CpuPeriod}}|{{.State.Running}}" }
            .Concat(ids).ToArray(), _directory!, 15, ct);
        if (inspected.ExitCode != 0)
            return new(desiredPercent, expectedCpus, null, null, false, "CPU_QUOTA_INSPECT_FAILED");
        var lines = inspected.StandardOutput.Split(['\r', '\n'], StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries);
        if (lines.Length != ids.Length)
            return new(desiredPercent, expectedCpus, null, null, false, "CPU_QUOTA_INSPECT_INCOMPLETE");
        double? firstObserved = null;
        double? firstObservedPercent = null;
        foreach (var line in lines)
        {
            var parts = line.Split('|');
            if (parts.Length < 4
                || !long.TryParse(parts[0], System.Globalization.NumberStyles.Integer, System.Globalization.CultureInfo.InvariantCulture, out var nanoCpus)
                || !long.TryParse(parts[1], System.Globalization.NumberStyles.Integer, System.Globalization.CultureInfo.InvariantCulture, out var cpuQuota)
                || !long.TryParse(parts[2], System.Globalization.NumberStyles.Integer, System.Globalization.CultureInfo.InvariantCulture, out var cpuPeriod)
                || !bool.TryParse(parts[3], out var running) || !running)
                return new(desiredPercent, expectedCpus, null, null, false, "CPU_QUOTA_INSPECT_UNREADABLE");
            double? observed = nanoCpus > 0 ? nanoCpus / 1_000_000_000.0
                : cpuQuota > 0 && cpuPeriod > 0 ? (double)cpuQuota / cpuPeriod : null;
            if (observed is null)
                return new(desiredPercent, expectedCpus, null, null, false, "CPU_QUOTA_NOT_OBSERVED");
            var observedPercent = baseCpus > 0 ? Math.Round(observed.Value / baseCpus * 100.0, 1) : (double?)null;
            firstObserved ??= observed;
            firstObservedPercent ??= observedPercent;
            if (Math.Abs(observed.Value - expectedCpus) > 0.011)
                return new(desiredPercent, expectedCpus, observed, observedPercent, false, "CPU_QUOTA_MISMATCH");
        }
        return new(desiredPercent, expectedCpus, firstObserved, firstObservedPercent, true, null);
    }

    private static void AnnotateCpuQuota(JsonObject metrics, CpuQuotaObservation observation)
    {
        metrics["cpuQuotaDesiredPercent"] = observation.DesiredPercent;
        if (observation.ObservedPercent is double observedPercent) metrics["cpuQuotaObservedPercent"] = observedPercent;
        metrics["cpuQuotaVerified"] = observation.Verified;
        if (observation.Error is not null) metrics["cpuQuotaError"] = observation.Error;
    }

    /// <summary>2B LIVE-07: compare every running replica's Config.Image with the SWAP_VERSION target digest.</summary>
    private async Task<ImageObservation> VerifyRunningImageAsync(string[] ids, string expectedImage, CancellationToken ct)
    {
        var inspected = await docker.RunAsync(new[] { "inspect", "--format", "{{.Config.Image}}" }.Concat(ids).ToArray(), _directory!, 15, ct);
        if (inspected.ExitCode != 0) return new(false, null, "IMAGE_INSPECT_FAILED");
        var lines = inspected.StandardOutput.Split(['\r', '\n'], StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries);
        if (lines.Length != ids.Length) return new(false, null, "IMAGE_INSPECT_INCOMPLETE");
        foreach (var line in lines)
        {
            var observed = line.Trim();
            if (!string.Equals(observed, expectedImage.Trim(), StringComparison.Ordinal))
                return new(false, observed, "IMAGE_MISMATCH");
        }
        return new(true, expectedImage.Trim(), null);
    }

    private static void AnnotateImage(JsonObject metrics, ImageObservation observation)
    {
        metrics["imageVerified"] = observation.Verified;
        if (observation.ObservedImage is not null) metrics["imageObserved"] = observation.ObservedImage;
        if (observation.Error is not null) metrics["imageError"] = observation.Error;
    }

    /// <summary>2B LIVE-07: verify the allowlisted env override on every running replica without returning its value.</summary>
    private async Task<EnvObservation> VerifyRunningEnvAsync(string[] ids, string envKey, string envValue, CancellationToken ct)
    {
        var inspected = await docker.RunAsync(new[] { "inspect", "--format", "{{json .Config.Env}}" }.Concat(ids).ToArray(), _directory!, 15, ct);
        if (inspected.ExitCode != 0) return new(false, "ENV_INSPECT_FAILED");
        var lines = inspected.StandardOutput.Split(['\r', '\n'], StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries);
        if (lines.Length != ids.Length) return new(false, "ENV_INSPECT_INCOMPLETE");
        var expected = envKey + "=" + envValue;
        foreach (var line in lines)
        {
            try
            {
                using var doc = JsonDocument.Parse(line);
                if (doc.RootElement.ValueKind != JsonValueKind.Array) return new(false, "ENV_INSPECT_UNREADABLE");
                var found = doc.RootElement.EnumerateArray().Any(item => item.ValueKind == JsonValueKind.String && item.GetString() == expected);
                if (!found) return new(false, "ENV_MISMATCH");
            }
            catch (JsonException) { return new(false, "ENV_INSPECT_UNREADABLE"); }
        }
        return new(true, null);
    }

    private static void AnnotateEnv(JsonObject metrics, EnvObservation observation)
    {
        metrics["envVerified"] = observation.Verified;
        if (observation.Error is not null) metrics["envError"] = observation.Error;
    }

    /// <summary>2B LIVE-06: rollback check that a removed SET_ENV key is absent from every replica (value never returned).</summary>
    private async Task<EnvObservation> VerifyRunningEnvAbsentAsync(string[] ids, string envKey, CancellationToken ct)
    {
        var inspected = await docker.RunAsync(new[] { "inspect", "--format", "{{json .Config.Env}}" }.Concat(ids).ToArray(), _directory!, 15, ct);
        if (inspected.ExitCode != 0) return new(false, "ENV_INSPECT_FAILED");
        var lines = inspected.StandardOutput.Split(['\r', '\n'], StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries);
        if (lines.Length != ids.Length) return new(false, "ENV_INSPECT_INCOMPLETE");
        foreach (var line in lines)
        {
            try
            {
                using var doc = JsonDocument.Parse(line);
                if (doc.RootElement.ValueKind != JsonValueKind.Array) return new(false, "ENV_INSPECT_UNREADABLE");
                var present = doc.RootElement.EnumerateArray().Any(item => item.ValueKind == JsonValueKind.String && item.GetString()?.StartsWith(envKey + "=", StringComparison.Ordinal) == true);
                if (present) return new(false, "ENV_STILL_PRESENT");
            }
            catch (JsonException) { return new(false, "ENV_INSPECT_UNREADABLE"); }
        }
        return new(true, null);
    }

    /// <summary>2B LIVE-07/T12: exact container-id set equality for PAUSE/RESUME postconditions.</summary>
    private static bool SameContainerIdSet(string[] left, string[] right) =>
        left.Length == right.Length && left.ToHashSet(StringComparer.Ordinal).SetEquals(right);
     private async Task<List<(string Service, int Total, int Running, string[] Ids)>> ReadAllServiceStatesAsync(CancellationToken ct)
    {
        var ps = await Command(["ps", "--all", "--format", "{{.Service}}|{{.ID}}|{{.State}}"], ct);
        var totals = new Dictionary<string, int>(StringComparer.Ordinal);
        var running = new Dictionary<string, List<string>>(StringComparer.Ordinal);
        if (ps.ExitCode == 0 && !string.IsNullOrWhiteSpace(ps.StandardOutput))
        {
            foreach (var rawLine in ps.StandardOutput.Split(['\r', '\n'], StringSplitOptions.RemoveEmptyEntries))
            {
                var parts = rawLine.Split('|');
                if (parts.Length < 3) continue;
                var svc = parts[0].Trim();
                var id = parts[1].Trim();
                var state = parts[2].Trim();
                if (string.IsNullOrEmpty(svc) || string.IsNullOrEmpty(id)) continue;
                totals[svc] = totals.GetValueOrDefault(svc) + 1;
                if (state.Equals("running", StringComparison.OrdinalIgnoreCase))
                {
                    if (!running.TryGetValue(svc, out var list)) running[svc] = list = [];
                    list.Add(id);
                }
            }
        }
        var states = new List<(string Service, int Total, int Running, string[] Ids)>();
        foreach (var service in definition.Profile.Applications.Keys)
        {
            var ids = running.TryGetValue(service, out var list) ? list.ToArray() : [];
            states.Add((service, totals.GetValueOrDefault(service), ids.Length, ids));
        }
        return states;
    }

    private IReadOnlyDictionary<string, string>? SnapshotTraceSteps()
    {
        lock (_studioTraceSteps)
        {
            if (_studioTraceSteps.Count > 0) return new Dictionary<string, string>(_studioTraceSteps, StringComparer.Ordinal);
        }
        return _scenario?.Steps.GroupBy(s => s.TraceId).ToDictionary(g => g.Key, g => g.First().StepId);
    }

    private void RememberTraceSteps(HttpScenarioOutcome outcome)
    {
        lock (_studioTraceSteps)
            foreach (var step in outcome.Steps) _studioTraceSteps[step.TraceId] = step.StepId;
    }

    private static readonly TimeSpan TelemetryInterval = TimeSpan.FromSeconds(1);
    private readonly SemaphoreSlim _telemetryGate = new(1, 1);
    private readonly object _probeLock = new();
    private readonly ConcurrentDictionary<string, int> _activeCpuLimits = new(StringComparer.Ordinal);
    private sealed record CpuQuotaObservation(int DesiredPercent, double ExpectedCpus, double? ObservedCpus,
        double? ObservedPercent, bool Verified, string? Error);
    private sealed record ImageObservation(bool Verified, string? ObservedImage, string? Error);
    private sealed record EnvObservation(bool Verified, string? Error);
    private readonly ConcurrentDictionary<string, CpuQuotaObservation> _cpuQuotaObservations = new(StringComparer.Ordinal);
    private double _currentBaseCpus = Math.Clamp(double.IsFinite(definition.Profile.Cpus) ? definition.Profile.Cpus : 1.0, 0.05, 4.0);
    private readonly SemaphoreSlim _rebalanceGate = new(1, 1);

    /// <summary>Live elastic CPU rebalance when other users join or leave, preserving active Lab CPU throttles.</summary>
    public async Task RebalanceCpuAsync(double newBaseCpus, int newCpuShares, CancellationToken ct)
    {
        if (!SandboxEnforcementConfirmed || _directory is null || _composeServices.Count == 0) return;
        var clampedBase = Math.Clamp(Math.Round(newBaseCpus, 2, MidpointRounding.AwayFromZero), 0.05, 4.0);
        var clampedShares = Math.Clamp(newCpuShares, 16, 1024);
        if (!await _rebalanceGate.WaitAsync(0, ct)) return;
        try
        {
            Volatile.Write(ref _currentBaseCpus, clampedBase);
            var sharesArg = clampedShares.ToString(System.Globalization.CultureInfo.InvariantCulture);
            foreach (var service in _composeServices)
            {
                ct.ThrowIfCancellationRequested();
                var ps = await docker.RunAsync(["compose", "--project-name", ResourceProject, "ps", "--quiet", service], _directory, 10, ct);
                if (ps.ExitCode != 0) continue;
                var ids = ps.StandardOutput.Split(['\r', '\n'], StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries);
                if (ids.Length == 0) continue;
                var effectiveCpu = _activeCpuLimits.TryGetValue(service, out var pct) && pct is >= 10 and < 100
                    ? Math.Max(0.05, Math.Round(clampedBase * pct / 100.0, 2))
                    : clampedBase;
                var cpuArg = effectiveCpu.ToString("0.##", System.Globalization.CultureInfo.InvariantCulture);
                var updated = await docker.RunAsync(new[] { "update", "--cpus", cpuArg, "--cpu-shares", sharesArg }.Concat(ids).ToArray(), _directory, 10, ct);
                if (updated.ExitCode != 0)
                {
                    // 2A: never swallow a failed quota update. Keep an unverified observation so
                    // telemetry cannot keep reporting the previous base as verified.
                    var desiredPct = _activeCpuLimits.TryGetValue(service, out var activePct) && activePct is >= 10 and < 100 ? activePct : 100;
                    _cpuQuotaObservations[service] = new(desiredPct, effectiveCpu, null, null, false, "DOCKER_UPDATE_FAILED");
                    RecordDiagnostic(DiagnosticCode("CPU_REBALANCE_UPDATE_FAILED", service));
                }
                else
                {
                    // The base changed successfully; any earlier observation was computed against it.
                    _cpuQuotaObservations.TryRemove(service, out _);
                }
            }
        }
        catch (OperationCanceledException) when (ct.IsCancellationRequested) { }
        catch { /* Best-effort elastic rebalance; never disrupt an active student session or teardown. */ }
        finally
        {
            _rebalanceGate.Release();
        }
    }

    public int WorkloadApplicationCount => Math.Max(1, definition.Profile.Applications.Count);
    public int WorkloadInfraCount => Math.Max(0, _composeServices.Count - definition.Profile.Applications.Count);
    public RunnerExecutionProfile BaseProfile => definition.Profile;
    private ILineStreamHandle? _probeStream;
    private int _currentProbeRps = 1;
    private JsonNode? _latestProbeNode;
    private DateTimeOffset _latestProbeObservedAt = DateTimeOffset.MinValue;
    private JsonNode? _latestServiceGraphNode;
    private volatile TraceCorrelationResult? _lastLiveTrace;
    private volatile bool _forceTraceRefresh = true;
    private static readonly TimeSpan ServiceSnapshotRefreshInterval = TimeSpan.FromSeconds(2);
    private static readonly TimeSpan ServiceSnapshotMaxAge = TimeSpan.FromSeconds(6);
    private readonly SemaphoreSlim _serviceSnapshotGate = new(1, 1);
    private volatile StudioServiceSnapshot? _studioServiceSnapshot;
    private sealed record StudioServiceSnapshot(
        List<(string Service, int Total, int Running, string[] Ids)> States,
        Dictionary<string, List<object>> StatsByService,
        Dictionary<string, string> LogsByService,
        long CapturedAtUnixMs);

    private async Task<IAsyncDisposable?> StartLiveProbeAsync(string containerName, CancellationToken ct)
    {
        if (_directory is null || !PinnedRunnerImage(definition.Profile.ScenarioRunnerImage)) return null;
        var appEndpoints = _endpoints.Where(p => p.Key != "mavis-collector").ToDictionary(p => p.Key, p => p.Value);
        if (appEndpoints.Count == 0) return null;
        try
        {
            var options = new JsonSerializerOptions { PropertyNamingPolicy = JsonNamingPolicy.CamelCase };
            var envelope = new LiveProbeEnvelope(
                definition.Scenario,
                appEndpoints,
                secrets ?? new Dictionary<string, string>(),
                TargetRps: Math.Clamp(definition.Profile.ProbeRps, 1, 50));
            var input = JsonSerializer.Serialize(envelope, options);
            var args = new List<string>
            {
                "run", "--rm", "--interactive", "--name", containerName,
                "--network", ResourceProject + "_default",
                "--label", "com.docker.compose.project=" + ResourceProject,
                "--label", "com.docker.compose.service=mavis-scenario",
                "--label", "mavis.role=live-probe",
                "--memory", "128m", "--cpus", "0.5", "--pids-limit", "64",
                "--read-only", "--tmpfs", "/tmp:rw,noexec,nosuid,size=32m",
                "--cap-drop", "ALL", "--security-opt", "no-new-privileges:true",
                "--env", "MAVIS_RUNNER_INTERNAL_NETWORK=1",
                "--env", "MAVIS_STUDIO_MAX_SESSION_SECONDS=" + RuntimeSessionLifecycle.ResolveInteractiveSessionMaxSeconds()
            };
            if (ComposeOverrideBuilder.IsKernelSandboxedRuntime(IsolationRuntime))
            {
                args.Add("--runtime");
                args.Add(IsolationRuntime);
            }
            args.Add(definition.Profile.ScenarioRunnerImage!);
            args.Add("live-probe");
            var interactive = await docker.StartInteractiveLineStreamAsync(args, _directory, input, OnLiveProbeLine, ct);
            if (interactive is not null) return interactive;
            return await docker.StartLineStreamAsync(args, _directory, input, OnLiveProbeLine, ct);
        }
        catch
        {
            return null; // Continuous live probe is strictly best-effort and must never fail a Studio session.
        }
    }

    private void OnLiveProbeLine(string line)
    {
        try
        {
            var node = JsonNode.Parse(line);
            if (node is not JsonObject obj) return;
            lock (_probeLock)
            {
                if (obj["probe"] is JsonNode probe)
                {
                    _latestProbeNode = probe.DeepClone();
                    _latestProbeObservedAt = DateTimeOffset.UtcNow;
                }
                if (obj["serviceGraph"] is JsonArray graph) _latestServiceGraphNode = graph.DeepClone();
            }
        }
        catch (JsonException) { }
    }

    // Wait briefly for a fresh post-action LiveProbe frame so SCALE/SET_LOAD MetricsAfter uses the same LIVE_PROBE basis as MetricsBefore.
    private async Task<JsonNode?> WaitForWarmProbeAfterAsync(DateTimeOffset performedAt, int? expectedTargetRps, CancellationToken ct)
    {
        DateTimeOffset initialSeen;
        lock (_probeLock) initialSeen = _latestProbeObservedAt;
        if (initialSeen == DateTimeOffset.MinValue) return null;
        var minObservedAt = performedAt.AddMilliseconds(1500);
        var deadline = DateTimeOffset.UtcNow.AddMilliseconds(3500);
        JsonNode? fallback = null;
        while (DateTimeOffset.UtcNow < deadline)
        {
            ct.ThrowIfCancellationRequested();
            lock (_probeLock)
            {
                // Tolerate integral-or-floating JSON numbers: GetValue<int>() throws on a
                // double-typed node (e.g. requests: 10.0 from some probe emitters), which
                // previously escaped as PROBE_OBSERVATION_FAILED and dropped LIVE_PROBE metrics.
                if (_latestProbeObservedAt >= performedAt && _latestProbeNode is JsonObject obj && TryGetProbeInt(obj["requests"], out var reqCount) && reqCount > 0)
                {
                    var rpsMatch = expectedTargetRps is null || (TryGetProbeInt(obj["targetRps"], out var seenRps) && seenRps == expectedTargetRps.Value);
                    if (rpsMatch)
                    {
                        fallback = obj.DeepClone();
                        if (_latestProbeObservedAt >= minObservedAt) return fallback;
                    }
                }
            }
            await Task.Delay(250, ct);
        }
        return fallback;
    }

    private static bool TryGetProbeInt(JsonNode? node, out int value)
    {
        value = 0;
        if (node is not JsonValue jv) return false;
        if (jv.TryGetValue<int>(out var i)) { value = i; return true; }
        if (jv.TryGetValue<long>(out var l) && l is >= int.MinValue and <= int.MaxValue) { value = (int)l; return true; }
        if (jv.TryGetValue<double>(out var d) && double.IsFinite(d)) { value = (int)Math.Round(d); return true; }
        return false;
    }

    // Immediate baseline frame for the LIVE transition. Skipping the slow docker stats/logs/trace sweeps keeps the
    // RUNNING -> first telemetry delay small; the regular loop republishes full metrics right afterwards.
    private async Task<bool> PublishFastStudioBaselineSafeAsync(CancellationToken ct)
    {
        try
        {
            var states = await ReadAllServiceStatesAsync(ct);
            var services = new List<object>();
            for (var index = 0; index < states.Count; index++)
            {
                var state = states[index];
                var cpuQuotaPercent = _activeCpuLimits.GetValueOrDefault(state.Service, 100);
                var quotaObservation = _cpuQuotaObservations.TryGetValue(state.Service, out var observedQuota) ? observedQuota : null;
                services.Add(new { service = state.Service, replicas = state.Total, runningReplicas = state.Running, cpuQuotaPercent,
                    cpuQuotaObservedPercent = quotaObservation?.ObservedPercent, cpuQuotaVerified = quotaObservation?.Verified,
                    cpuQuotaError = quotaObservation?.Error, stats = new List<object>(), logs = "" });
            }
            JsonNode? probeSnapshot;
            JsonNode? serviceGraphSnapshot;
            lock (_probeLock)
            {
                probeSnapshot = _latestProbeNode?.DeepClone();
                serviceGraphSnapshot = _latestServiceGraphNode?.DeepClone();
            }
            await studio!.PublishStudioTelemetryAsync(definition.SessionId, ResourceProject, new {
                observedAt = DateTimeOffset.UtcNow,
                services,
                spans = Array.Empty<object>(),
                interactions = Array.Empty<object>(),
                warnings = Array.Empty<object>(),
                workload = _scenario,
                probe = probeSnapshot,
                serviceGraph = serviceGraphSnapshot ?? new JsonArray(),
            }, ct);
            return true;
        }
        catch (RunnerOwnershipLostException)
        {
            MarkOwnershipLost();
            throw;
        }
        catch (Exception)
        {
            return false; // A missed baseline frame must never fail the Studio session.
        }
    }

    private async Task<bool> PublishStudioTelemetrySafeAsync(CancellationToken ct)
    {
        try
        {
            await _telemetryGate.WaitAsync(ct);
            try { await PublishStudioTelemetryAsync(ct); return true; }
            finally { _telemetryGate.Release(); }
        }
        catch (RunnerOwnershipLostException)
        {
            MarkOwnershipLost();
            throw;
        }
        catch (Exception)
        {
            return false; // A missed telemetry frame must never fail the Studio session.
        }
    }

    // Runs beside the command loop while idle so Stop/Start/Scale polling is never blocked by a telemetry sweep.
    private async Task RunTelemetryLoopAsync(CancellationToken ct)
    {
        var failures = 0;
        var nextDue = Stopwatch.GetTimestamp();
        while (!ct.IsCancellationRequested)
        {
            try
            {
                if (await PublishStudioTelemetrySafeAsync(ct)) failures = 0;
                else if (ct.IsCancellationRequested) return;
                else failures++;
            }
            catch (RunnerOwnershipLostException) { return; }
            catch (OperationCanceledException) { return; }
            // Fixed-phase cadence: work time is absorbed by the wait instead of being added to the interval.
            // Missed phases are skipped rather than immediately caught up, so SSE never emits stale bursts.
            var periodSeconds = failures == 0 ? TelemetryInterval.TotalSeconds : Math.Min(15, 3 * failures);
            var periodTicks = (long)(periodSeconds * Stopwatch.Frequency);
            nextDue += periodTicks;
            var now = Stopwatch.GetTimestamp();
            while (nextDue <= now) nextDue += periodTicks;
            try { await Task.Delay(TimeSpan.FromSeconds((nextDue - now) / (double)Stopwatch.Frequency), ct); }
            catch (OperationCanceledException) { return; }
        }
    }

    // Trace copy/correlation is a slow docker cp + NDJSON parse; keep it off the telemetry publication path so
    // probe/serviceGraph frames stay on a true 1s cadence. Warm-up refreshes every ~0.5s, then continuously
    // every 2s so Logs & Traces, span fallbacks and Capture never freeze after the initial four warm copies.
    private async Task RunLiveTraceLoopAsync(CancellationToken ct)
    {
        var warmCopies = 0;
        var intervalTicks = Stopwatch.Frequency * 2;
        var warmIntervalTicks = Stopwatch.Frequency / 2;
        var nextDue = Stopwatch.GetTimestamp();
        while (!ct.IsCancellationRequested)
        {
            try
            {
                var forced = _forceTraceRefresh;
                var now = Stopwatch.GetTimestamp();
                if (forced || now >= nextDue)
                {
                    _forceTraceRefresh = false;
                    var trace = await ReadTraceEvidenceAsync(ct, live: true);
                    if (trace is not null && warmCopies < 4) warmCopies++;
                    nextDue = Stopwatch.GetTimestamp() + (warmCopies < 4 ? warmIntervalTicks : intervalTicks);
                    continue;
                }
                var remainingMs = Math.Max(50L, (nextDue - now) * 1000L / Stopwatch.Frequency);
                await Task.Delay((int)Math.Min(250L, remainingMs), ct);
            }
            catch (OperationCanceledException) { return; }
            catch { /* Live trace refresh is best-effort and must never fail a Studio session. */ }
        }
    }

    public async Task<TraceCorrelationResult?> PreserveEvidenceAsync(CancellationToken ct)
    {
        if (_ownershipLost) return null;
        if (!_resourcesMayExist || _directory is null) return null;
        // Evidence preservation stops containers; verify current ownership first and never guess on network failure.
        if (!await VerifyOwnershipForDestructiveAsync(ct, "EVIDENCE")) return null;
        await Task.Delay(1500, ct); // Bounded final drain; does not assert complete trace coverage.
        // Best-effort stops: a slow or failed stop must not skip copying the evidence already on disk.
        await Command(new[] { "stop", "--timeout", "5" }.Concat(definition.Profile.Applications.Keys).ToArray(), ct);
        await Task.Delay(1500, ct); // Collector stays alive while application shutdown hooks flush spans.
        await Command(["stop", "--timeout", "5", "mavis-collector"], ct);
        return await ReadTraceEvidenceAsync(ct, live: false);
    }

    // Docker CLI stats strings ("0.53%", "12.3MiB / 512MiB", "1.2kB / 0B") are normalized to numbers here so
    // the web UI can render/aggregate them without parsing CLI-formatted text.
    private static double? ParseDockerPercent(string? raw)
    {
        if (string.IsNullOrWhiteSpace(raw)) return null;
        var text = raw.Trim().TrimEnd('%').Trim();
        return double.TryParse(text, NumberStyles.Float, CultureInfo.InvariantCulture, out var value) && double.IsFinite(value) ? value : null;
    }

    private static double? ParseDockerBytes(string? raw)
    {
        if (string.IsNullOrWhiteSpace(raw)) return null;
        var match = Regex.Match(raw.Trim(), @"^([\d.]+)\s*(B|kB|KB|KiB|MB|MiB|GB|GiB|TB|TiB)?$", RegexOptions.IgnoreCase);
        if (!match.Success || !double.TryParse(match.Groups[1].Value, NumberStyles.Float, CultureInfo.InvariantCulture, out var value) || !double.IsFinite(value))
            return null;
        return match.Groups[2].Value.ToLowerInvariant() switch
        {
            "b" => value,
            "kb" or "kib" => value * 1024,
            "mb" or "mib" => value * 1024 * 1024,
            "gb" or "gib" => value * 1024 * 1024 * 1024,
            "tb" or "tib" => value * 1024 * 1024 * 1024 * 1024,
            _ => value * 1024 * 1024,
        };
    }

    // `docker stats --no-stream` plus `docker logs` cost 1-2 s per sweep. Sampling them on their own loop keeps
    // that cost off the LiveProbe publish cadence so SSE frames stay close to TelemetryInterval apart.
    private async Task<StudioServiceSnapshot> CollectStudioServiceSnapshotAsync(CancellationToken ct)
    {
        var states = await ReadAllServiceStatesAsync(ct);
        // One `docker stats` call for every container: per-service calls cost ~1-2 s each.
        var statsById = new List<(string Id, object Stat)>();
        var allIds = states.SelectMany(s => s.Ids).ToArray();
        Task<DockerCommandResult>? statsTask = null;
        if (allIds.Length > 0)
        {
            statsTask = docker.RunAsync(new[] { "stats", "--no-stream", "--format", "{{json .}}" }.Concat(allIds).ToArray(), _directory!, 15, ct);
        }
        // Logs run in parallel with the blocking stats sweep instead of after it.
        var logTasks = states.Select(s => Command(["logs", "--no-color", "--tail", "10", s.Service], ct)).ToArray();
        var logResults = await Task.WhenAll(logTasks);
        if (statsTask is not null)
        {
            var result = await statsTask;
            foreach (var line in result.StandardOutput.Split('\n', StringSplitOptions.RemoveEmptyEntries))
            {
                try
                {
                    using var json = JsonDocument.Parse(line);
                    var data = json.RootElement;
                    var container = data.GetProperty("Container").GetString() ?? "";
                    var shortId = data.TryGetProperty("ID", out var idValue) ? idValue.GetString() ?? "" : "";
                    var cpuText = data.GetProperty("CPUPerc").GetString();
                    var memoryText = data.GetProperty("MemUsage").GetString();
                    var networkText = data.GetProperty("NetIO").GetString();
                    var memoryParts = memoryText?.Split('/');
                    var ioParts = networkText?.Split('/');
                    var memoryUsedMiB = memoryParts is { Length: 2 } ? ParseDockerBytes(memoryParts[0]) / (1024.0 * 1024.0) : null;
                    var memoryLimitMiB = memoryParts is { Length: 2 } ? ParseDockerBytes(memoryParts[1]) / (1024.0 * 1024.0) : null;
                    var netRxBytes = ioParts is { Length: 2 } ? ParseDockerBytes(ioParts[0]) : null;
                    var netTxBytes = ioParts is { Length: 2 } ? ParseDockerBytes(ioParts[1]) : null;
                    statsById.Add((container.Length > 0 ? container : shortId, new { containerId = container, cpu = cpuText,
                        memory = memoryText, network = networkText, cpuPercent = ParseDockerPercent(cpuText),
                        memoryUsedMiB, memoryLimitMiB, netRxBytes, netTxBytes }));
                }
                catch (Exception error) when (error is JsonException or KeyNotFoundException) { }
            }
        }
        var statsByService = new Dictionary<string, List<object>>(StringComparer.Ordinal);
        var logsByService = new Dictionary<string, string>(StringComparer.Ordinal);
        for (var index = 0; index < states.Count; index++)
        {
            var state = states[index];
            statsByService[state.Service] = statsById.Where(s => state.Ids.Any(id => id.StartsWith(s.Id, StringComparison.Ordinal) || s.Id.StartsWith(id, StringComparison.Ordinal)))
                .Select(s => s.Stat).ToList();
            var logs = logResults[index];
            var text = RedactSecrets(logs.StandardOutput + (string.IsNullOrEmpty(logs.StandardError) ? "" : "\n" + logs.StandardError));
            logsByService[state.Service] = text[..Math.Min(text.Length, 4000)];
        }
        return new StudioServiceSnapshot(states, statsByService, logsByService, DateTimeOffset.UtcNow.ToUnixTimeMilliseconds());
    }

    private async Task RunServiceSnapshotLoopAsync(CancellationToken ct)
    {
        while (!ct.IsCancellationRequested)
        {
            try { await Task.Delay(ServiceSnapshotRefreshInterval, ct); }
            catch (OperationCanceledException) { return; }
            try
            {
                await _serviceSnapshotGate.WaitAsync(ct);
                try { _studioServiceSnapshot = await CollectStudioServiceSnapshotAsync(ct); }
                finally { _serviceSnapshotGate.Release(); }
            }
            catch (OperationCanceledException) { return; }
            catch { /* Best-effort sampling; publish falls back to an inline sweep when no fresh snapshot exists. */ }
        }
    }

    private async Task PublishStudioTelemetryAsync(CancellationToken ct)
    {
        var snapshot = _studioServiceSnapshot;
        if (snapshot is null || DateTimeOffset.UtcNow.ToUnixTimeMilliseconds() - snapshot.CapturedAtUnixMs > ServiceSnapshotMaxAge.TotalMilliseconds)
        {
            await _serviceSnapshotGate.WaitAsync(ct);
            try
            {
                snapshot = _studioServiceSnapshot;
                if (snapshot is null || DateTimeOffset.UtcNow.ToUnixTimeMilliseconds() - snapshot.CapturedAtUnixMs > ServiceSnapshotMaxAge.TotalMilliseconds)
                {
                    snapshot = await CollectStudioServiceSnapshotAsync(ct);
                    _studioServiceSnapshot = snapshot;
                }
            }
            finally { _serviceSnapshotGate.Release(); }
        }
        var states = snapshot.States;
        var services = new List<object>();
        for (var index = 0; index < states.Count; index++)
        {
            var state = states[index];
            var stats = snapshot.StatsByService.TryGetValue(state.Service, out var cachedStats) ? cachedStats : new List<object>();
            var text = snapshot.LogsByService.TryGetValue(state.Service, out var cachedLogs) ? cachedLogs : "";
            var cpuQuotaPercent = _activeCpuLimits.GetValueOrDefault(state.Service, 100);
            var quotaObservation = _cpuQuotaObservations.TryGetValue(state.Service, out var observedQuota) ? observedQuota : null;
            services.Add(new { service = state.Service, replicas = state.Total, runningReplicas = state.Running, cpuQuotaPercent,
                cpuQuotaObservedPercent = quotaObservation?.ObservedPercent, cpuQuotaVerified = quotaObservation?.Verified,
                cpuQuotaError = quotaObservation?.Error, stats, logs = text });
        }
        var trace = _lastLiveTrace;
        // Correlator output is causal (topological) order; the live view needs the most recent spans by start time.
        var recentSpans = trace?.Spans.OrderBy(s => ulong.TryParse(s.StartTimeUnixNano, out var t) ? t : 0UL).TakeLast(200).ToArray() ?? [];
        var startBySpan = recentSpans.ToDictionary(s => (s.TraceId, s.SpanId), s => ulong.TryParse(s.StartTimeUnixNano, out var t) ? t : 0UL);
        var recentInteractions = trace?.Interactions?
            .OrderBy(i => startBySpan.GetValueOrDefault((i.TraceId, i.ChildSpanId)))
            .TakeLast(200).ToArray() ?? [];
        JsonNode? probeSnapshot;
        JsonNode? serviceGraphSnapshot;
        lock (_probeLock)
        {
            probeSnapshot = _latestProbeNode?.DeepClone();
            serviceGraphSnapshot = _latestServiceGraphNode?.DeepClone();
        }
        await studio!.PublishStudioTelemetryAsync(definition.SessionId,ResourceProject,new {
            observedAt=DateTimeOffset.UtcNow,services,
            spans=recentSpans,
            interactions=recentInteractions,
            warnings=trace?.Warnings ?? [],workload=_scenario,
            probe=probeSnapshot,
            serviceGraph=serviceGraphSnapshot ?? new JsonArray()
        },ct);
    }

    private async Task<TraceCorrelationResult?> ReadTraceEvidenceAsync(CancellationToken ct, bool live)
    {
        if (_directory is null) return null;
        var directory = Path.Combine(_directory, "raw-traces");
        Directory.CreateDirectory(directory);
        var copied = await Command(["cp", "mavis-collector:/traces/.", directory], ct);
        if (copied.ExitCode != 0 || !Directory.Exists(directory))
        {
            if (live && _lastLiveTrace is not null)
            {
                var warnings = _lastLiveTrace.Warnings.Contains("TRACE_COPY_FAILED", StringComparer.Ordinal)
                    ? _lastLiveTrace.Warnings
                    : _lastLiveTrace.Warnings.Append("TRACE_COPY_FAILED").ToArray();
                return _lastLiveTrace with { Warnings = warnings };
            }
            return null;
        }
        var paths = Directory.EnumerateFiles(directory, "traces*.json").ToArray();
        if (paths.Length == 0) return live ? _lastLiveTrace : null;
        var selected = TraceFileBudget.Select(paths, live ? TraceFileBudget.LiveBudgetBytes : TraceFileBudget.FinalBudgetBytes, out var truncated);
        var resources = new JsonArray();
        var malformed = false;
        foreach (var path in selected)
        {
            var (text, tailOnly) = live
                ? await TraceFileBudget.ReadTailAsync(path, TraceFileBudget.LiveBudgetBytes, ct)
                : (await File.ReadAllTextAsync(path, ct), false);
            truncated |= tailOnly;
            try { Append(JsonNode.Parse(text)); }
            catch (JsonException)
            {
                // NDJSON: a line cut by a killed collector or copy loses only that batch, never the whole evidence.
                foreach (var line in text.Split('\n', StringSplitOptions.RemoveEmptyEntries))
                {
                    ct.ThrowIfCancellationRequested();
                    try { Append(JsonNode.Parse(line)); }
                    catch (JsonException) { malformed = true; }
                }
            }
        }
        var payload = new JsonObject { ["resourceSpans"] = resources }.ToJsonString();
        var stepMap = SnapshotTraceSteps();
        var result = TraceCorrelator.Correlate(definition.SessionId, definition.ModelVersionId, payload, definition.ConfirmedServiceMappings, stepMap);
        var extra = new List<string>();
        if (truncated) extra.Add("TRACE_TRUNCATED_TO_PROFILE_BUDGET");
        if (malformed && !live) extra.Add("TRACE_BATCH_MALFORMED_SKIPPED");
        var finalResult = extra.Count > 0 ? result with { Warnings = result.Warnings.Concat(extra).ToArray() } : result;
        if (live) _lastLiveTrace = finalResult;
        return finalResult;

        void Append(JsonNode? node)
        {
            if (node?["resourceSpans"] is JsonArray array)
                foreach (var resource in array) resources.Add(resource?.DeepClone());
        }
    }

    private HttpScenarioOutcome? _scenario;

    private async Task CheckpointAsync(string stage, int sequence, CancellationToken ct)
    {
        Stage = "ACK_" + stage;
        var notification = new RuntimeLifecycleEvent(definition.SessionId, definition.ModelVersionId,
            definition.SourceSnapshotId, definition.ProfileVersionId, definition.RunConfigurationVersionId!,
            definition.ScenarioVersionId!, ResourceProject, stage, sequence, DateTimeOffset.UtcNow);
        RuntimeLifecycleJournal.Record(stateRoot, notification);
        if (lifecycle is not null)
        {
            try
            {
                await lifecycle.AcknowledgeAsync(notification, ct);
            }
            catch (RunnerOwnershipLostException)
            {
                MarkOwnershipLost();
                throw;
            }
            catch (InvalidOperationException) when (definition.InteractiveStudio && studio is not null && !ct.IsCancellationRequested)
            {
                // If Java rejected lifecycle-ack (HTTP 409) because the learner cancelled mid-boot, classify as Cancelled instead of Failed.
                var cancelRequested = false;
                try
                {
                    using var checkCts = new CancellationTokenSource(TimeSpan.FromSeconds(5));
                    var poll = await studio.NextStudioCommandAsync(definition.SessionId, ResourceProject, checkCts.Token);
                    cancelRequested = poll.CancelRequested;
                }
                catch
                {
                    // Preserve original AcknowledgeAsync exception if transient remote cancel probe fails.
                }
                if (cancelRequested)
                {
                    onRemoteCancel?.Invoke();
                    throw new OperationCanceledException("Session cancelled before lifecycle acknowledgement.", ct);
                }
                throw;
            }
        }
        ct.ThrowIfCancellationRequested();
    }

    public async Task<bool> CleanupAsync(CancellationToken ct)
    {
        if (_ownershipLost)
        {
            MarkCleanupDeferredByOwnership("CLEANUP_OWNERSHIP_LOST");
            _lease?.Dispose();
            _lease = null;
            return false; // a fenced-out Runner must not mutate Docker or delete recovery evidence
        }
        try
        {
            if (_directory is null) return true;
            if (_resourcesMayExist && !await VerifyOwnershipForDestructiveAsync(ct, "CLEANUP"))
            {
                _lease?.Dispose();
                _lease = null;
                return false; // unknown or lost ownership: defer to journal-driven maintenance reconciliation
            }
            if (_resourcesMayExist)
            {
                var helpersRemoved = await ScenarioContainerCleanup.RemoveAsync(docker, _directory, ResourceProject, ct);
                var down = await Command(["down", "--volumes", "--remove-orphans", "--timeout", "5"], ct);
                if (down.ExitCode != 0) return false;
                // Confirm no containers with this generated project label remain, including stopped workloads.
                var remaining = await docker.RunAsync(["ps", "-aq", "--filter", "label=com.docker.compose.project=" + ResourceProject], _directory, 10, ct);
                if (remaining.ExitCode != 0 || !string.IsNullOrWhiteSpace(remaining.StandardOutput)) return false;
                foreach (var kind in new[] { "volume", "network" })
                {
                    var resources = await docker.RunAsync([kind, "ls", "-q", "--filter", "label=com.docker.compose.project=" + ResourceProject], _directory, 10, ct);
                    if (resources.ExitCode != 0 || !string.IsNullOrWhiteSpace(resources.StandardOutput)) return false;
                }
                if (!helpersRemoved) return false;
            }
            var expected = Path.Combine(Path.GetFullPath(stateRoot), ResourceProject);
            RuntimeAllocation.RejectLinks(_directory);
            if (!Path.GetFullPath(_directory).Equals(expected, OperatingSystem.IsWindows() ? StringComparison.OrdinalIgnoreCase : StringComparison.Ordinal))
                throw new InvalidOperationException("Unexpected cleanup target.");
            Directory.Delete(_directory, recursive: true);
            try { StudioActionJournal.ClearCleanupDeferred(stateRoot, ResourceProject); } catch (Exception) { }
            return true;
        }
        finally { _lease?.Dispose(); _lease = null; }
    }

    private async Task<HttpScenarioOutcome> RunInsideNetwork(HttpScenarioDefinition scenario, IReadOnlyDictionary<string, Uri> endpoints,
        IReadOnlyDictionary<string, string> protectedValues, CancellationToken ct)
    {
        var image = definition.Profile.ScenarioRunnerImage;
        if (image is null || !(image.StartsWith("sha256:", StringComparison.Ordinal) || image.Contains("@sha256:", StringComparison.Ordinal)))
            throw new RuntimeStageException("PINNED_SCENARIO_RUNNER_IMAGE_REQUIRED");
        var options = new JsonSerializerOptions { PropertyNamingPolicy = JsonNamingPolicy.CamelCase, PropertyNameCaseInsensitive = true };
        var input = JsonSerializer.Serialize(new ScenarioEnvelope(scenario, endpoints, protectedValues), options);
        var args = new List<string>
        {
            "run", "--rm", "--interactive", "--network", ResourceProject + "_default",
            "--label", "com.docker.compose.project=" + ResourceProject, "--label", "com.docker.compose.service=mavis-scenario",
            "--memory", "256m", "--cpus", "1", "--pids-limit", "64", "--read-only", "--tmpfs", "/tmp:rw,noexec,nosuid,size=32m",
            "--cap-drop", "ALL", "--security-opt", "no-new-privileges:true", "--env", "MAVIS_RUNNER_INTERNAL_NETWORK=1"
        };
        if (ComposeOverrideBuilder.IsKernelSandboxedRuntime(IsolationRuntime))
        {
            args.Add("--runtime");
            args.Add(IsolationRuntime);
        }
        // Container startup is outside the HTTP deadline; the session token still bounds the whole run.
        args.Add(image);
        args.Add("stdin-scenario");
        var result = await docker.RunWithInputAsync(args, _directory!, Math.Min(300, scenario.TimeoutSeconds + 30), input, ct);
        if (string.IsNullOrWhiteSpace(result.StandardOutput)) throw new RuntimeStageException("SCENARIO_CONTAINER_FAILED");
        try
        {
            return JsonSerializer.Deserialize<HttpScenarioOutcome>(result.StandardOutput, options)
                ?? throw new RuntimeStageException("SCENARIO_OUTPUT_INVALID");
        }
        catch (JsonException)
        {
            throw new RuntimeStageException(result.ExitCode is 0 or 1 ? "SCENARIO_OUTPUT_INVALID" : "SCENARIO_CONTAINER_FAILED");
        }
    }

    private async Task ExecuteSeedHookAsync(SeedHookProfile seed, CancellationToken ct)
    {
        var method = seed.Method?.Trim().ToUpperInvariant() ?? "POST";
        var path = seed.Path?.Trim() ?? "";
        if (string.IsNullOrWhiteSpace(seed.Service) || !_endpoints.ContainsKey(seed.Service)
            || method is not ("GET" or "POST")
            || !path.StartsWith('/') || path.StartsWith("//", StringComparison.Ordinal) || path.Contains('\\') || path.Length > 256
            || seed.ExpectedStatus is < 200 or >= 300)
            throw new RuntimeStageException("SEED_HOOK_INVALID");
        Stage = "SEED_HOOK";
        var seedScenario = new HttpScenarioDefinition("studio-seed",
            [new("seed", seed.Service, method, path, seed.ExpectedStatus)], 15);
        var outcome = await RunInsideNetwork(seedScenario, _endpoints, secrets ?? new Dictionary<string, string>(), ct);
        if (outcome.Status != "Passed")
        {
            RecordDiagnostic(DiagnosticCode("SEED_HOOK_FAILED", seed.Service));
            throw new RuntimeStageException("SEED_HOOK_FAILED");
        }
    }

    private static readonly string[] DeniedRuntimeEnvExact =
    [
        "PATH", "NODE_OPTIONS", "PYTHONPATH", "PYTHONSTARTUP", "MAVEN_OPTS",
        "GRADLE_OPTS", "SPRING_APPLICATION_JSON", "ASPNETCORE_HOSTINGSTARTUPASSEMBLIES",
        "RUBYOPT", "PERL5OPT", "BASH_ENV", "ENV"
    ];

    private bool IsAllowedRuntimeEnvOverride(string service, string? envKey, string? envValue)
    {
        if (string.IsNullOrWhiteSpace(envKey) || envValue is null || envValue.Length > 256) return false;
        if (envValue.Any(c => c is '\r' or '\n' or '\0')) return false;
        var key = envKey.Trim();
        if (!System.Text.RegularExpressions.Regex.IsMatch(key, "^[A-Z][A-Z0-9_]{0,63}$")) return false;
        if (DeniedRuntimeEnvExact.Contains(key, StringComparer.Ordinal)
                || new[] { "OTEL_", "JAVA_", "JDK_", "DOTNET_", "CORECLR_", "LD_", "MAVIS_" }
                    .Any(prefix => key.StartsWith(prefix, StringComparison.Ordinal)))
            return false;
        if (definition.Profile.AllowedEnvKeys is null
            || !definition.Profile.AllowedEnvKeys.TryGetValue(service, out var allowed)
            || allowed is not { Count: > 0 }
            || !allowed.Contains(key, StringComparer.Ordinal))
            return false;
        return true;
    }

    private bool IsAllowedAlternateImage(string service, string? targetImage)
    {
        if (string.IsNullOrWhiteSpace(targetImage)) return false;
        var img = targetImage.Trim();
        if (!PinnedRunnerImage(img)) return false;
        if (definition.Profile.AlternateImages is not null
            && definition.Profile.AlternateImages.TryGetValue(service, out var alt)
            && StringComparer.Ordinal.Equals(alt, img))
            return true;
        return _originalPinnedImages.TryGetValue(service, out var orig) && StringComparer.Ordinal.Equals(orig, img);
    }

    private async Task WriteActionOverrideAsync(CancellationToken ct)
    {
        var servicesObj = new Dictionary<string, object>();
        foreach (var svc in _actionEnvOverrides.Keys.Union(_actionImageOverrides.Keys, StringComparer.Ordinal))
        {
            var entry = new Dictionary<string, object>();
            if (_actionImageOverrides.TryGetValue(svc, out var img)) entry["image"] = img;
            if (_actionEnvOverrides.TryGetValue(svc, out var env) && env.Count > 0)
            {
                // Escape '$' so Docker Compose never expands runner host env vars.
                entry["environment"] = env.ToDictionary(kv => kv.Key, kv => kv.Value.Replace("$", "$$", StringComparison.Ordinal));
            }
            servicesObj[svc] = entry;
        }
        var path = Path.Combine(_directory!, "action-override.json");
        var json = JsonSerializer.Serialize(new { services = servicesObj }, new JsonSerializerOptions { WriteIndented = true });
        await File.WriteAllTextAsync(path, json, ct);
        _hasActionOverride = true;
    }

    private async Task WatchRemoteCancelDuringStartupAsync(CancellationTokenSource startupCts, CancellationToken stopping)
    {
        if (!definition.InteractiveStudio || studio is null) return;
        try
        {
            await Task.Delay(TimeSpan.FromMilliseconds(250), stopping);
            while (!stopping.IsCancellationRequested)
            {
                try
                {
                    var poll = await studio.NextStudioCommandAsync(definition.SessionId, ResourceProject, stopping);
                    if (poll.CancelRequested)
                    {
                        onRemoteCancel?.Invoke();
                        try
                        {
                            startupCts.Cancel();
                        }
                        catch (ObjectDisposedException)
                        {
                            // Startup already completed or timed out before the remote cancel poll returned.
                        }
                        return;
                    }
                }
                catch (OperationCanceledException) when (stopping.IsCancellationRequested) { return; }
                catch { /* Transient poll failures during DOCKER_UP must not abort startup. */ }
                await Task.Delay(TimeSpan.FromMilliseconds(1500), stopping);
            }
        }
        catch (OperationCanceledException) { }
    }

    private Task<DockerCommandResult> Command(IReadOnlyList<string> arguments, CancellationToken ct)
    {
        var cmd = new List<string>
        {
            "compose", "--project-name", ResourceProject,
            "--file", Path.Combine(_directory!, "compose.yaml"),
            "--file", Path.Combine(_directory!, "override.json")
        };
        if (_hasActionOverride)
        {
            cmd.Add("--file");
            cmd.Add(Path.Combine(_directory!, "action-override.json"));
        }
        cmd.AddRange(arguments);
        return docker.RunAsync(
            cmd,
            _directory!, arguments[0] == "up" ? Math.Max(Math.Clamp(definition.Profile.TimeoutSeconds, 1, 300), 150) + 30
                : (arguments[0] is "down" or "stop" ? 45 : 15), ct);
    }

    private static bool PinnedRunnerImage(string? image)
    {
        if (image is null) return false;
        var digest = image.StartsWith("sha256:", StringComparison.Ordinal) ? image[7..] :
            image.Contains("@sha256:", StringComparison.Ordinal) ? image.Split("@sha256:").Last() : "";
        return digest.Length == 64 && digest.All(Uri.IsHexDigit);
    }

    private async Task<DockerCommandResult> Require(IReadOnlyList<string> args, CancellationToken ct)
    {
        var result = await Command(args, ct);
        if (result.ExitCode != 0)
        {
            // Classify known infrastructure errors without exporting arbitrary stderr/source values.
            var stderr = result.StandardError ?? "";
            var category =
                stderr.Contains("invalid reference format", StringComparison.OrdinalIgnoreCase) ? "INVALID_IMAGE_REFERENCE" :
                stderr.Contains("must be a", StringComparison.OrdinalIgnoreCase) ? "INVALID_COMPOSE_SCHEMA" :
                stderr.Contains("pull access denied", StringComparison.OrdinalIgnoreCase) ||
                stderr.Contains("No such image", StringComparison.OrdinalIgnoreCase) ||
                stderr.Contains("manifest unknown", StringComparison.OrdinalIgnoreCase) ? "IMAGE_NOT_FOUND" :
                stderr.Contains("OOMKilled", StringComparison.OrdinalIgnoreCase) ||
                stderr.Contains("Cannot allocate memory", StringComparison.OrdinalIgnoreCase) ? "OUT_OF_MEMORY" :
                stderr.Contains("is unhealthy", StringComparison.OrdinalIgnoreCase) ? "CONTAINER_UNHEALTHY" :
                stderr.Contains("exited (", StringComparison.OrdinalIgnoreCase) ? "CONTAINER_EXITED" :
                "FAILED";
            throw new RuntimeStageException("DOCKER_" + args[0].ToUpperInvariant() + "_" + category);
        }
        return result;
    }

    private async Task CaptureFailureDiagnosticsAsync(IEnumerable<string> services, CancellationToken ct)
    {
        if (_directory is null || ct.IsCancellationRequested) return;
        using var diagCts = CancellationTokenSource.CreateLinkedTokenSource(ct);
        diagCts.CancelAfter(TimeSpan.FromSeconds(15));
        try
        {
            var ps = await Command(["ps", "--all", "--format", "{{.Service}}|{{.State}}|{{.Health}}|{{.ExitCode}}"], diagCts.Token);
            var states = new Dictionary<string, List<string>>(StringComparer.Ordinal);
            var failedServices = new HashSet<string>(StringComparer.Ordinal);
            if (ps.ExitCode == 0 && !string.IsNullOrWhiteSpace(ps.StandardOutput))
            {
                foreach (var rawLine in ps.StandardOutput.Split(['\r', '\n'], StringSplitOptions.RemoveEmptyEntries))
                {
                    var parts = rawLine.Split('|');
                    if (parts.Length < 4) continue;
                    var svc = parts[0].Trim();
                    var state = parts[1].Trim().ToLowerInvariant();
                    var health = parts[2].Trim().ToLowerInvariant();
                    var exitCodeText = parts[3].Trim();
                    if (string.IsNullOrEmpty(svc)) continue;
                    if (!states.TryGetValue(svc, out var serviceStates)) states[svc] = serviceStates = [];
                    serviceStates.Add(state);
                    if (health == "unhealthy")
                    {
                        failedServices.Add(svc);
                        RecordDiagnostic(DiagnosticCode("CONTAINER_UNHEALTHY", svc));
                    }
                    else if (state is "exited" or "dead" || (int.TryParse(exitCodeText, out var exitVal) && exitVal != 0))
                    {
                        failedServices.Add(svc);
                        var exitSuffix = int.TryParse(exitCodeText, out var ec) && ec >= 0 ? "CODE_" + ec : "FAILED";
                        RecordDiagnostic(DiagnosticCode("CONTAINER_EXITED", svc, exitSuffix));
                    }
                }
            }
            if (!definition.InteractiveStudio || studio is null) return;
            var diagServices = new List<object>();
            // Reuse the single status snapshot and collect failed-service logs first.
            // Querying every healthy container can exhaust this deadline before the failing broker is reached.
            var diagnosticTargets = failedServices.Count > 0 ? failedServices : services.Distinct(StringComparer.Ordinal);
            foreach (var service in diagnosticTargets.Take(8))
            {
                if (string.IsNullOrWhiteSpace(service)) continue;
                var serviceStates = states.GetValueOrDefault(service) ?? [];
                var logs = await Command(["logs", "--no-color", "--tail", "25", service], diagCts.Token);
                var text = RedactSecrets(logs.StandardOutput + (string.IsNullOrEmpty(logs.StandardError) ? "" : "\n" + logs.StandardError));
                diagServices.Add(new
                {
                    service,
                    replicas = serviceStates.Count,
                    runningReplicas = serviceStates.Count(state => state == "running"),
                    stats = Array.Empty<object>(),
                    logs = text[..Math.Min(text.Length, 4000)]
                });
            }
            if (diagServices.Count > 0)
            {
                await studio.PublishStudioTelemetryAsync(definition.SessionId, ResourceProject, new
                {
                    observedAt = DateTimeOffset.UtcNow,
                    services = diagServices,
                    spans = Array.Empty<object>(),
                    interactions = Array.Empty<object>(),
                    warnings = _failureDiagnostics.ToArray(),
                    workload = _scenario
                }, diagCts.Token);
            }
        }
        catch
        {
            // Failure diagnostic collection must never mask the primary error or delay container cleanup.
        }
    }

    private string RedactSecrets(string text) =>
        secrets is null || secrets.Count == 0 ? text : RedactSecretValues(text, secrets.Values);

    public static string RedactSecretValues(string text, IEnumerable<string> values)
    {
        if (string.IsNullOrEmpty(text)) return text;
        var variants = new HashSet<string>(StringComparer.Ordinal);
        foreach (var raw in values)
        {
            if (string.IsNullOrWhiteSpace(raw)) continue;
            variants.Add(raw);
            if (raw.Length >= 4)
            {
                var urlEncoded = Uri.EscapeDataString(raw);
                if (urlEncoded.Length >= 4) variants.Add(urlEncoded);
                var base64 = Convert.ToBase64String(Encoding.UTF8.GetBytes(raw));
                if (base64.Length >= 4) variants.Add(base64);
            }
        }
        foreach (var token in variants.OrderByDescending(v => v.Length))
            text = text.Replace(token, "[REDACTED]", StringComparison.Ordinal);
        return text;
    }

    private void RecordDiagnostic(string code)
    {
        if (_failureDiagnostics.Count >= 12 || string.IsNullOrEmpty(code)) return;
        if (!_failureDiagnostics.Contains(code, StringComparer.Ordinal)) _failureDiagnostics.Add(code);
    }

    private static string DiagnosticCode(string prefix, string service, string? suffix = null)
    {
        var token = new string(service.ToUpperInvariant().Select(c => char.IsAsciiLetterOrDigit(c) ? c : '_').ToArray()).Trim('_');
        if (string.IsNullOrEmpty(token)) token = "SERVICE";
        var tail = string.IsNullOrEmpty(suffix) ? "" : "_" + suffix;
        var maxToken = Math.Max(1, 80 - prefix.Length - 1 - tail.Length);
        if (token.Length > maxToken) token = token[..maxToken].TrimEnd('_');
        return $"{prefix}_{token}{tail}";
    }

    internal static async Task<string> ResolveIsolationRuntimeAsync(IDockerCommands docker, string workingDirectory,
        string requestedRuntime, CancellationToken ct)
    {
        if (string.IsNullOrWhiteSpace(requestedRuntime) || requestedRuntime == "runc") return "runc";
        var probe = await docker.RunAsync(["info", "--format", "{{json .Runtimes}}"], workingDirectory, 10, ct);
        var available = new HashSet<string>(StringComparer.Ordinal);
        if (probe.ExitCode == 0 && !string.IsNullOrWhiteSpace(probe.StandardOutput))
        {
            try
            {
                using var doc = JsonDocument.Parse(probe.StandardOutput);
                if (doc.RootElement.ValueKind == JsonValueKind.Object)
                    foreach (var prop in doc.RootElement.EnumerateObject()) available.Add(prop.Name);
            }
            catch (JsonException) { }
        }
        if (requestedRuntime == "auto") return available.Contains("runsc") ? "runsc" : "runc";
        if (!available.Contains(requestedRuntime)) throw new RuntimeStageException("OCI_RUNTIME_UNAVAILABLE");
        return requestedRuntime;
    }
}
