using System.Text.Json;

namespace MAVIS.Runner;

public sealed record RuntimeRecoveryResult(string SessionId, string ModelVersionId, string SourceSnapshotId,
    string ProfileVersionId, string RunConfigurationVersionId, string ScenarioVersionId, string ResourceProject,
    string RecoveryId, string CleanupStatus, string RecoveredAt);

public static class ManagedRecovery
{
    public static async Task<string> RecoverAsync(JavaRuntimeClient java, IDockerCommands docker, string root, string project, CancellationToken ct)
    {
        _ = RuntimeAllocation.ProjectName(project);
        if (!Path.IsPathFullyQualified(root)) throw new ArgumentException("Absolute state root required.");
        var manifest = Path.Combine(root, ".allocation-" + project + ".json");
        var resultPath = Path.Combine(root, ".recovery-" + project + ".json");
        var ackPath = Path.Combine(root, ".recovery-" + project + ".ack.json");
        foreach (var path in new[] { manifest, resultPath, ackPath }) RuntimeAllocation.RejectLinks(path);

        // Managed recovery never falls back to legacy standalone cleanup. Manifest/journal/marker scope must
        // be valid, and the per-project lease is taken BEFORE reconcile and held through teardown (no nested lock).
        var scope = RuntimeAllocation.ReadAllocationManifest(root, project);
        if (!scope.Exists) throw new ArgumentException("Recovery allocation manifest is missing.");
        if (scope.Error != null) throw new InvalidOperationException("Recovery deferred: " + scope.Error);
        if (!SessionRecovery.TryAcquireProjectLease(root, project, out var projectLease))
            throw new InvalidOperationException("Recovery deferred: project lock is held by an active Runner or another recovery.");
        try
        {
            var directory = Path.Combine(root, project);
            RuntimeRecoveryResult result;
            if (File.Exists(resultPath))
            {
                result = JsonSerializer.Deserialize<RuntimeRecoveryResult>(await Read(resultPath, ct), RuntimeLifecycleJournal.Json)
                    ?? throw new ArgumentException("Invalid recovery result.");
                if (result.SessionId != scope.SessionId) throw new InvalidOperationException("Recovery manifest/session conflict.");
                if (Directory.Exists(directory))
                {
                    // A previous attempt persisted the confirmed result but died before directory deletion.
                    // Never resend recovery confirmation until cleanup actually completes now.
                    var pendingScope = StudioActionRecovery.ResolveRecoveryScope(root, project);
                    if (pendingScope.Error != null || pendingScope.Legacy || pendingScope.SessionId != scope.SessionId)
                        throw new InvalidOperationException("Recovery deferred: journal/marker scope conflict.");
                    var auth = await StudioActionRecovery.AuthorizeRecoveryScopeAsync(java, pendingScope, project, ct);
                    if (!auth.Known || !auth.Authorized)
                        throw new InvalidOperationException("Recovery cleanup ownership not authorized: " + auth.Reason);
                    await StudioActionRecovery.ReconcileProjectAsync(docker, root, project, ct);
                    await StudioActionRecovery.DeliverPendingAcknowledgementsAsync(java, root, project, ct);
                    var cleanScope = StudioActionRecovery.ResolveRecoveryScope(root, project);
                    if (cleanScope.Error != null || cleanScope.Legacy || cleanScope.SessionId != scope.SessionId)
                        throw new InvalidOperationException("Recovery deferred: journal/marker scope conflict.");
                    if (!await SessionRecovery.RecoverAsync(root, project, docker, ct, null, projectLease,
                            token => ReauthorizeAsync(java, cleanScope, project, token), managedAuthorizationVerified: true))
                        throw new InvalidOperationException("Cleanup incomplete; recovery not acknowledged.");
                    StudioActionRecovery.CompleteOrphanCleanup(root, project);
                }
                else
                {
                    // Cleanup was already confirmed (result file + no project directory). Clear any leftover local
                    // marker/journal so a crash after delete cannot block future maintenance forever.
                    StudioActionRecovery.CompleteOrphanCleanup(root, project);
                }
            }
            else
            {
                using var manifestDocument = JsonDocument.Parse(await Read(manifest, ct));
                var node = manifestDocument.RootElement;
                string Required(string name) => node.GetProperty(name).GetString() is { Length: > 0 } value ? value : throw new ArgumentException("Recovery manifest scope missing.");
                if (Required("resourceProject") != project || Required("SessionId") != scope.SessionId)
                    throw new ArgumentException("Recovery allocation mismatch.");
                result = new(Required("SessionId"), Required("ModelVersionId"), Required("SourceSnapshotId"), Required("ProfileVersionId"),
                    Required("RunConfigurationVersionId"), Required("ScenarioVersionId"), project, Guid.NewGuid().ToString("N"),
                    "Confirmed", DateTimeOffset.UtcNow.ToString("yyyy-MM-dd'T'HH:mm:ss.fff'Z'"));
                if (File.Exists(Path.Combine(root, "receipts", project + ".json")))
                    throw new InvalidOperationException("Execution receipt exists; deliver it instead of recovery.");
                var currentScope = StudioActionRecovery.ResolveRecoveryScope(root, project);
                if (currentScope.Error != null || currentScope.Legacy || currentScope.SessionId != scope.SessionId)
                    throw new InvalidOperationException("Recovery deferred: journal/marker scope conflict.");
                var auth = await StudioActionRecovery.AuthorizeRecoveryScopeAsync(java, currentScope, project, ct);
                if (!auth.Known || !auth.Authorized)
                    throw new InvalidOperationException("Recovery cleanup ownership not authorized: " + auth.Reason);
                // Inspect any EXECUTING action journals before teardown; ambiguous actions are retained as RECOVERY_REQUIRED.
                await StudioActionRecovery.ReconcileProjectAsync(docker, root, project, ct);
                await StudioActionRecovery.DeliverPendingAcknowledgementsAsync(java, root, project, ct);
                var afterScope = StudioActionRecovery.ResolveRecoveryScope(root, project);
                if (afterScope.Error != null || afterScope.Legacy || afterScope.SessionId != scope.SessionId)
                    throw new InvalidOperationException("Recovery deferred: journal/marker scope conflict.");
                var recheck = await StudioActionRecovery.AuthorizeRecoveryScopeAsync(java, afterScope, project, ct);
                if (!recheck.Known || !recheck.Authorized)
                    throw new InvalidOperationException("Recovery cleanup ownership changed before teardown: " + recheck.Reason);
                if (!await SessionRecovery.RecoverAsync(root, project, docker, ct,
                        () => Save(resultPath, JsonSerializer.Serialize(result, RuntimeLifecycleJournal.Json)), projectLease,
                        token => ReauthorizeAsync(java, afterScope, project, token), managedAuthorizationVerified: true))
                    throw new InvalidOperationException("Cleanup incomplete; recovery not acknowledged.");
                StudioActionRecovery.CompleteOrphanCleanup(root, project);
            }

            // Never send recovery confirmation unless the project directory was really removed by cleanup (or had
            // already been removed before resending an idempotent result).
            if (Directory.Exists(directory)) throw new InvalidOperationException("Cleanup incomplete; recovery not acknowledged.");
            if (result.ResourceProject != project) throw new ArgumentException("Recovery allocation mismatch.");
            var body = JsonSerializer.Serialize(result, RuntimeLifecycleJournal.Json);
            var digest = ReceiptCanonicalJson.Digest(body);
            var response = File.Exists(ackPath) ? await Read(ackPath, ct) : await java.PostRecoveryAsync(result.SessionId, body, ct);
            using var document = JsonDocument.Parse(response);
            var ack = JavaRuntimeClient.Data(document.RootElement);
            JavaRuntimeClient.RequireIdentity(ack, result.SessionId, project);
            if (ack.GetProperty("recoveryId").GetString() != result.RecoveryId || ack.GetProperty("recoveryDigest").GetString() != digest ||
                ack.GetProperty("persistenceStatus").GetString() is not ("COMMITTED" or "ALREADY_COMMITTED"))
                throw new InvalidOperationException("Invalid recovery acknowledgement.");
            if (!File.Exists(ackPath)) Save(ackPath, response);
            return ackPath;
        }
        finally { projectLease?.Dispose(); }
    }

    private static async Task<bool> ReauthorizeAsync(JavaRuntimeClient java, StudioRecoveryScope scope, string project,
        CancellationToken ct)
    {
        var authorization = await StudioActionRecovery.AuthorizeRecoveryScopeAsync(java, scope, project, ct);
        return authorization.Known && authorization.Authorized;
    }

    private static async Task<string> Read(string path, CancellationToken ct)
    {
        if (new FileInfo(path).Length > 1_048_576) throw new ArgumentException("Recovery metadata exceeds budget.");
        return await File.ReadAllTextAsync(path, ct);
    }

    private static void Save(string target, string text)
    {
        var temp = target + "." + Guid.NewGuid().ToString("N") + ".tmp";
        try
        {
            using (var file = new FileStream(temp, FileMode.CreateNew, FileAccess.Write, FileShare.None))
            { file.Write(System.Text.Encoding.UTF8.GetBytes(text)); file.Flush(true); }
            File.Move(temp, target, false);
        }
        finally { if (File.Exists(temp)) File.Delete(temp); }
    }
}
