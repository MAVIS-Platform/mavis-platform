using System.Text.Json;

namespace MAVIS.Runner;

/// <summary>Shared-root managed execution. Java endpoint support and cross-language digest fixtures are deployment gates.</summary>
public sealed class ManagedRuntimeAdapter(JavaRuntimeClient java, IDockerCommands docker,
    string? ociRuntime = null, bool? writableRootfsUnderKernelSandbox = null,
    Func<RuntimeRunDefinition, CancellationToken, Task<RuntimeRunDefinition>>? prepareDefinition = null,
    Action<DockerComposeSession>? onSessionCreated = null)
{
    public async Task<RuntimeSessionOutcome> RunAsync(string sessionId, string collectorConfigPath, string stateRoot,
        IReadOnlyDictionary<string, string>? secrets = null, CancellationToken ct = default)
    {
        if (!Path.IsPathFullyQualified(stateRoot)) throw new ArgumentException("Absolute state root required.");
        var definition = await java.GetDefinitionAsync(sessionId, ct);
        if (prepareDefinition is not null)
            definition = await prepareDefinition(definition, ct);
        if (definition.ProtectedEnvironmentAvailable)
        {
            var environment = await java.GetEnvironmentAsync(definition, ct);
            var combined = new Dictionary<string,string>(secrets ?? new Dictionary<string,string>(), StringComparer.Ordinal);
            foreach (var pair in environment) combined[pair.Key] = pair.Value;
            secrets = combined;
        }
        var collector = new FileInfo(collectorConfigPath);
        if (!collector.Exists || collector.Length > 1_048_576) throw new ArgumentException("Collector config unavailable.");
        using var cancellation = CancellationTokenSource.CreateLinkedTokenSource(ct);
        var effectiveOciRuntime = ociRuntime ?? Environment.GetEnvironmentVariable("MAVIS_RUNNER_OCI_RUNTIME");
        var envWritable = Environment.GetEnvironmentVariable("MAVIS_RUNNER_GVISOR_WRITABLE_ROOTFS");
        var effectiveWritable = writableRootfsUnderKernelSandbox ??
            !(string.Equals(envWritable, "0", StringComparison.OrdinalIgnoreCase) ||
              string.Equals(envWritable, "false", StringComparison.OrdinalIgnoreCase));
        var backend = new DockerComposeSession(definition, stateRoot, await File.ReadAllTextAsync(collector.FullName, ct), docker, secrets, java, java,
            effectiveOciRuntime, effectiveWritable, () => cancellation.Cancel());
        onSessionCreated?.Invoke(backend);
        using var stopWatcher = new CancellationTokenSource();
        var watcher = WatchAsync(Path.Combine(stateRoot, backend.ResourceProject, "cancel.request"), cancellation, stopWatcher.Token);
        using var leaseLoopStop = CancellationTokenSource.CreateLinkedTokenSource(cancellation.Token);
        var leaseLoop = RunLeaseRenewalLoopAsync(java, sessionId, backend, leaseLoopStop.Token);
        RuntimeSessionOutcome outcome;
        try { outcome = await RuntimeSessionLifecycle.RunAsync(backend, definition.Profile.TimeoutSeconds, cancellation.Token); }
        finally
        {
            stopWatcher.Cancel();
            leaseLoopStop.Cancel();
            try { await watcher; } catch (OperationCanceledException) { }
            try { await leaseLoop; } catch (OperationCanceledException) { }
        }
        if (backend.CleanupDeferred)
            throw new RuntimeStageException("OWNERSHIP_RECONCILIATION_REQUIRED");
        if (!backend.AllocationReserved)
        {
            var diagnostic = outcome.Diagnostics.FirstOrDefault();
            if (diagnostic is not null && diagnostic.Length <= 80 &&
                diagnostic.All(c => c is >= 'A' and <= 'Z' or >= '0' and <= '9' or '_'))
                throw new RuntimeStageException(diagnostic);
            throw new RuntimeStageException("ALLOCATION_NOT_ACQUIRED");
        }
        var receipt = SerializeReceipt(definition, backend, outcome);
        RuntimeReceiptStore.Save(stateRoot, backend.ResourceProject, receipt);
        // Caller cancellation must not erase receipt; use a fresh bounded delivery window after teardown.
        using var delivery = new CancellationTokenSource(TimeSpan.FromMinutes(2));
        await new RuntimeReceiptDelivery(java).DeliverAsync(stateRoot, backend.ResourceProject, delivery.Token);
        try { StudioActionJournal.FinalizeSession(stateRoot, backend.ResourceProject); }
        catch (Exception) { /* ACKED journals are retained for retry/finalization if cleanup fails */ }
        return outcome;
    }

    public static string SerializeReceipt(RuntimeRunDefinition definition, DockerComposeSession backend, RuntimeSessionOutcome outcome) =>
        JsonSerializer.Serialize(new { definition.SessionId, definition.ModelVersionId, definition.SourceSnapshotId,
            definition.ProfileVersionId, definition.RunConfigurationVersionId, definition.ScenarioVersionId,
            backend.ResourceProject, isolationRuntime = backend.IsolationRuntime, actualImageIds = backend.ActualImageIds,
            backend.DeclaredInstrumentationVersions, backend.SandboxEnforcementConfirmed,
            infrastructureActions = outcome.InfrastructureActions ?? [], outcome,
            imageSourceCorrespondence = backend.ImageSourceCorrespondenceVerified ? "Verified" : "Unverified",
            profileAcceptance = definition.Profile.ApprovedForLocalPoc && backend.SandboxEnforcementConfirmed ? "Verified" : "Unverified" }, RuntimeLifecycleJournal.Json);

    /// <summary>
    /// Renews the session lease while it is idle or running non-Studio work. Transient network failures are
    /// retried and never classified as ownership loss; only an explicit backend 409 stable code is.
    /// </summary>
    private static async Task RunLeaseRenewalLoopAsync(JavaRuntimeClient java, string sessionId, DockerComposeSession backend,
        CancellationToken stopping)
    {
        if (!java.HasOwnership) return;
        var interval = TimeSpan.FromSeconds(20);
        while (!stopping.IsCancellationRequested)
        {
            try { await Task.Delay(interval, stopping); }
            catch (OperationCanceledException) { return; }
            try
            {
                var result = await java.TryRenewRunnerLeaseAsync(sessionId, backend.ResourceProject, stopping);
                if (result.Unsupported) return; // older backend: no lease expiry enforcement, keep legacy behavior
                if (!result.Renewed) continue; // transient failure: next tick tries again before TTL expiry
            }
            catch (RunnerOwnershipLostException)
            {
                backend.NotifyOwnershipLost();
                return;
            }
            catch (OperationCanceledException) { return; }
            catch (Exception) { /* keep retrying; ownership verification before destructive actions is authoritative */ }
        }
    }

    private static async Task WatchAsync(string marker, CancellationTokenSource cancellation, CancellationToken stopping)
    {
        using var timer = new PeriodicTimer(TimeSpan.FromMilliseconds(200));
        while (await timer.WaitForNextTickAsync(stopping))
            if (File.Exists(marker)) { cancellation.Cancel(); return; }
    }
}
